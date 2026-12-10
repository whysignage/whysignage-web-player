import {
  verifySignedOtaEnvelope,
  type OtaApplyPolicy,
  type OtaReleaseManifest,
  type OtaStatusReportPayload,
  type SignedOtaEnvelope,
  type WebDeviceClient,
} from './device-client';
import { WEB_PLAYER_APP_VERSION } from './transport';

export const WEB_PENDING_OTA_ACK_KEY = 'whysignage_web_pending_ota_ack';

export interface PendingWebOtaAck {
  release_id: string;
  rollout_id?: string;
  target_version: string;
}

export interface WaitingServiceWorkerLike {
  postMessage(message: unknown): void;
}

export interface ServiceWorkerRegistrationLike {
  waiting?: WaitingServiceWorkerLike | null;
  update?: () => Promise<unknown>;
}

export interface WebOtaStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WebPlayerOtaControllerOptions {
  platform: string;
  currentVersion?: string;
  storage?: WebOtaStorageLike | null;
  getServiceWorkerRegistration?: () => Promise<ServiceWorkerRegistrationLike | null>;
  isInEcoStandby?: () => boolean;
  onReload?: () => void;
}

export interface WebOtaCheckResult {
  action: 'none' | 'acked' | 'staged' | 'applied' | 'error';
  releaseId?: string;
  targetVersion?: string;
  reason?: string;
}

/**
 * Compares two semantic version strings (e.g. "2.31.0" vs "2.32.0").
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): number[] => {
    const cleaned = raw.trim().replace(/^v/i, '').split(/[+-]/)[0] ?? '';
    return cleaned.split('.').map((p) => {
      const n = Number.parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

function defaultStorage(): WebOtaStorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Ignore restricted environments
  }
  return null;
}

function defaultSwRegistration(): Promise<ServiceWorkerRegistrationLike | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistration) {
      return navigator.serviceWorker.getRegistration().then((r) => r ?? null);
    }
  } catch {
    // Ignore non-browser environments
  }
  return Promise.resolve(null);
}

function defaultReload(): void {
  try {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  } catch {
    // Ignore in tests
  }
}

export function resolveWebOtaOsType(platform: string): 'tizen' | 'webos' | 'web' {
  const norm = platform.trim().toLowerCase();
  if (norm === 'tizen') return 'tizen';
  if (norm === 'webos') return 'webos';
  return 'web';
}

export class WebPlayerOtaController {
  private readonly osType: 'tizen' | 'webos' | 'web';
  private readonly currentVersion: string;
  private readonly storage: WebOtaStorageLike | null;
  private readonly getSwReg: () => Promise<ServiceWorkerRegistrationLike | null>;
  private readonly isInEcoStandby: () => boolean;
  private readonly onReload: () => void;
  private stagedReleaseId: string | null = null;
  private stagedManifest: OtaReleaseManifest | null = null;

  constructor(opts: WebPlayerOtaControllerOptions) {
    this.osType = resolveWebOtaOsType(opts.platform);
    this.currentVersion = opts.currentVersion ?? WEB_PLAYER_APP_VERSION;
    this.storage = opts.storage !== undefined ? opts.storage : defaultStorage();
    this.getSwReg = opts.getServiceWorkerRegistration ?? defaultSwRegistration;
    this.isInEcoStandby = opts.isInEcoStandby ?? (() => false);
    this.onReload = opts.onReload ?? defaultReload;
  }

  get lastStagedReleaseId(): string | null {
    return this.stagedReleaseId;
  }

  private readPendingAck(): PendingWebOtaAck | null {
    try {
      const raw = this.storage?.getItem(WEB_PENDING_OTA_ACK_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as PendingWebOtaAck;
    } catch {
      return null;
    }
  }

  private writePendingAck(ack: PendingWebOtaAck): void {
    try {
      this.storage?.setItem(WEB_PENDING_OTA_ACK_KEY, JSON.stringify(ack));
    } catch {
      // Ignore quota failures
    }
  }

  private clearPendingAck(): void {
    try {
      this.storage?.removeItem(WEB_PENDING_OTA_ACK_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  async flushPendingAckIfApplied(client: WebDeviceClient): Promise<boolean> {
    const pending = this.readPendingAck();
    if (!pending || !pending.release_id) return false;
    if (compareSemver(this.currentVersion, pending.target_version) >= 0) {
      const report: OtaStatusReportPayload = {
        release_id: pending.release_id,
        rollout_id: pending.rollout_id,
        state: 'applied',
        reported_version: this.currentVersion,
      };
      await client.reportOtaStatus(report);
      this.clearPendingAck();
      return true;
    }
    return false;
  }

  async checkForUpdates(
    client: WebDeviceClient,
    opts: { forceApply?: boolean; nowUtcMs?: number } = {},
  ): Promise<WebOtaCheckResult> {
    const acked = await this.flushPendingAckIfApplied(client);
    if (acked && !opts.forceApply) {
      return { action: 'acked', targetVersion: this.currentVersion };
    }

    let envelope: SignedOtaEnvelope | null = null;
    try {
      envelope = await client.fetchLatestOta({
        osType: this.osType,
        arch: 'noarch',
        currentVersion: this.currentVersion,
        supportsStaging: true,
      });
    } catch (err) {
      return {
        action: 'error',
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    if (!envelope) {
      return { action: 'none', reason: 'no_release_or_deferred' };
    }

    let manifest: OtaReleaseManifest;
    try {
      manifest = await verifySignedOtaEnvelope(envelope, client.currentIdentity, {
        nowUtcMs: opts.nowUtcMs,
      });
    } catch (err) {
      return {
        action: 'error',
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    const releaseId = (manifest.release_id || '').trim();
    const targetVersion = (manifest.version || '').trim();
    if (!releaseId || !targetVersion) {
      return { action: 'none', reason: 'incomplete_manifest' };
    }

    if (compareSemver(targetVersion, this.currentVersion) <= 0) {
      const pending = this.readPendingAck();
      if (pending && pending.release_id === releaseId) {
        await client.reportOtaStatus({
          release_id: releaseId,
          rollout_id: pending.rollout_id,
          state: 'applied',
          reported_version: this.currentVersion,
        });
        this.clearPendingAck();
        return { action: 'acked', releaseId, targetVersion: this.currentVersion };
      }
      return { action: 'none', releaseId, targetVersion, reason: 'up_to_date' };
    }

    const policy: OtaApplyPolicy = manifest.apply_policy ??
      envelope.apply_policy ?? {
        mode: 'immediate',
        allow_download: true,
        allow_apply_now: true,
      };

    const minCoreVersion = (manifest.min_core_version || '').trim();
    if (minCoreVersion) {
      const portalVersion = (envelope.server_core_version || '').trim();
      if (!portalVersion || compareSemver(portalVersion, minCoreVersion) < 0) {
        try {
          await client.reportOtaStatus({
            release_id: releaseId,
            rollout_id: policy.rollout_id,
            state: 'deferred',
            reported_version: this.currentVersion,
            error_message: `core_version_too_old:requires_${minCoreVersion}`,
          });
        } catch {
          // Non-fatal if older portal does not accept deferred report
        }
        return {
          action: 'none',
          releaseId,
          targetVersion,
          reason: 'core_version_too_old',
        };
      }
    }

    if (!policy.allow_download && !opts.forceApply) {
      return {
        action: 'none',
        releaseId,
        targetVersion,
        reason: policy.reason || 'download_deferred',
      };
    }

    // Trigger background Service Worker check so new assets pre-cache silently
    const reg = await this.getSwReg().catch(() => null);
    if (reg?.update) {
      await reg.update().catch(() => undefined);
    }

    if (this.stagedReleaseId !== releaseId) {
      this.stagedReleaseId = releaseId;
      this.stagedManifest = manifest;
      await client.reportOtaStatus({
        release_id: releaseId,
        rollout_id: policy.rollout_id,
        state: 'staged',
        reported_version: this.currentVersion,
      });
    }

    const canApplyNow = Boolean(opts.forceApply || policy.allow_apply_now);
    if (!canApplyNow) {
      return {
        action: 'staged',
        releaseId,
        targetVersion,
        reason: policy.reason || (this.isInEcoStandby() ? 'awaiting_rollout_window' : 'outside_maintenance_window'),
      };
    }

    await client.reportOtaStatus({
      release_id: releaseId,
      rollout_id: policy.rollout_id,
      state: 'applying',
      reported_version: this.currentVersion,
    });
    this.writePendingAck({
      release_id: releaseId,
      rollout_id: policy.rollout_id,
      target_version: targetVersion,
    });

    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'WHYSIGNAGE_SKIP_WAITING' });
    }
    this.onReload();
    return {
      action: 'applied',
      releaseId,
      targetVersion,
      reason: opts.forceApply ? 'forced_by_admin' : policy.schedule_source || policy.mode,
    };
  }

  get stagedRelease(): OtaReleaseManifest | null {
    return this.stagedManifest;
  }
}
