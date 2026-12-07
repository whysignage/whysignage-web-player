import {
  parseAndVerifyEnvelopeV2Json,
  verifyEnvelopeV2,
  type PublicBundleV2,
  type PqcVerifyOptions,
  type SignedEnvelopeV2,
} from './pqc-envelope';

export interface PqcWorkerRequest {
  id: number;
  kind: 'verify_json' | 'verify_envelope';
  payload: string | SignedEnvelopeV2;
  pinnedBundle: PublicBundleV2;
  opts: PqcVerifyOptions;
}

export interface PqcWorkerResponse {
  id: number;
  ok: boolean;
  payloadBytes?: Uint8Array;
  errorCode?: string;
  errorMessage?: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<PqcWorkerRequest>) => void) | null;
  postMessage: (msg: PqcWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = async (ev: MessageEvent<PqcWorkerRequest>) => {
  const { id, kind, payload, pinnedBundle, opts } = ev.data;
  try {
    const out =
      kind === 'verify_json'
        ? await parseAndVerifyEnvelopeV2Json(payload as string, pinnedBundle, opts)
        : await verifyEnvelopeV2(payload as SignedEnvelopeV2, pinnedBundle, opts);
    workerScope.postMessage({ id, ok: true, payloadBytes: out }, [out.buffer]);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    workerScope.postMessage({
      id,
      ok: false,
      errorCode: e.code ?? 'verify_failed',
      errorMessage: e.message ?? String(err),
    });
  }
};
