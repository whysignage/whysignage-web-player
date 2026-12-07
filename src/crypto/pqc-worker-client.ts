import {
  parseAndVerifyEnvelopeV2Json,
  verifyEnvelopeV2,
  PqcVerifyException,
  type PublicBundleV2,
  type PqcVerifyOptions,
  type SignedEnvelopeV2,
} from './pqc-envelope';
import type { PqcWorkerRequest, PqcWorkerResponse } from './pqc-worker';

/**
 * Offloads PQC v2 hybrid verification (Ed25519 + ML-DSA-65) onto a Web Worker
 * on Smart TVs/browsers so playback frame loops remain jank-free, falling back
 * transparently to main-thread verification when Worker is unavailable (SSR/Node).
 */
export class PqcVerifierClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (bytes: Uint8Array) => void; reject: (err: unknown) => void }
  >();

  constructor(private readonly enableWorker = typeof Worker !== 'undefined') {
    if (this.enableWorker) {
      try {
        this.worker = new Worker(new URL('./pqc-worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (ev: MessageEvent<PqcWorkerResponse>) => {
          const entry = this.pending.get(ev.data.id);
          if (!entry) return;
          this.pending.delete(ev.data.id);
          if (ev.data.ok && ev.data.payloadBytes) {
            entry.resolve(ev.data.payloadBytes);
          } else {
            entry.reject(
              new PqcVerifyException(
                ev.data.errorCode ?? 'verify_failed',
                ev.data.errorMessage ?? 'Worker PQC verification failed',
              ),
            );
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  get isWorkerActive(): boolean {
    return this.worker !== null;
  }

  async verifyEnvelopeJson(
    rawEnvelopeJson: string,
    pinnedBundle: PublicBundleV2,
    opts: PqcVerifyOptions,
  ): Promise<Uint8Array> {
    if (!this.worker) {
      return parseAndVerifyEnvelopeV2Json(rawEnvelopeJson, pinnedBundle, opts);
    }
    return this.dispatch({
      id: this.nextId++,
      kind: 'verify_json',
      payload: rawEnvelopeJson,
      pinnedBundle,
      opts,
    });
  }

  async verifyEnvelope(
    env: SignedEnvelopeV2,
    pinnedBundle: PublicBundleV2,
    opts: PqcVerifyOptions,
  ): Promise<Uint8Array> {
    if (!this.worker) {
      return verifyEnvelopeV2(env, pinnedBundle, opts);
    }
    return this.dispatch({
      id: this.nextId++,
      kind: 'verify_envelope',
      payload: env,
      pinnedBundle,
      opts,
    });
  }

  private dispatch(req: PqcWorkerRequest): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new PqcVerifyException('worker_unavailable', 'Worker closed'));
        return;
      }
      this.pending.set(req.id, { resolve, reject });
      this.worker.postMessage(req);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const [, p] of this.pending) {
      p.reject(new PqcVerifyException('worker_disposed', 'Worker disposed'));
    }
    this.pending.clear();
  }
}
