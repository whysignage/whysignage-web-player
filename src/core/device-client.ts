import { ed25519 } from '@noble/curves/ed25519.js';
import {
  DOMAIN_MANIFEST_V2,
  DOMAIN_OTA_V2,
  PROFILE_HYBRID_V2,
  PqcVerifyException,
  MemorySequenceStore,
  WebStorageSequenceStore,
  decodeBase64UrlStrict,
  verifyEnvelopeV2,
  verifyKeyRotationCert,
  type PublicBundleV2,
  type SequenceStore,
  type SignedEnvelopeV2,
} from './crypto-pqc';
import { TamperDetectedError, sha256HexLower, type OfflineMediaCache } from './cache';
import { applyApprovedPairStatus, type WebDeviceIdentity } from './pairing';
import { WEB_PLAYER_MIN_CORE_VERSION } from './transport';
import type { ZoneLayoutSpec, ZonePlaylistItem } from '../renderer/multizone';
import type { WayfinderBuilding } from '../renderer/wayfinder';
import {boundedMatchdayBody, matchdayIDFromPlaylistURL, matchdayIDPattern, type MatchdayFrame} from '../renderer/matchday';

export interface ServerManifestAsset {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  duration_ms: number;
  sha256_hash: string;
  sha384_hash?: string;
  download_path: string;
  tags?: string[];
}

export interface ServerPlaylistItem {
  id: string;
  media_id?: string;
  type: string;
  duration_ms: number;
  infinite?: boolean;
  order: number;
  url?: string;
  wayfinder_building_id?: string;
}

export interface ServerPlaylist {
  id: string;
  name: string;
  sync_enabled?: boolean;
  epoch_anchor_ms?: number;
  items: ServerPlaylistItem[];
}

export interface ServerZoneSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z_index: number;
  rotation?: number;
  audio_enabled?: boolean;
  volume?: number;
  interactive?: boolean;
  playlist_id: string;
  allowed_actions?: string[];
  fixed_item?: ServerPlaylistItem;
}

export interface ServerTemplateSpec {
  id: string;
  name: string;
  width: number;
  height: number;
  zones: ServerZoneSpec[];
}

export interface ServerZoneOverride {
  id: string;
  zone_id: string;
  media_id?: string;
  type: string;
  url?: string;
  start_time_utc: string;
  end_time_utc: string;
  priority: number;
  enabled: boolean;
}

export interface ServerAudioLayer {
  enabled: boolean;
  master_volume: number;
  dayparting_schedules?: Array<{
    id: string;
    volume_percent?: number;
    source?: {
      type: string;
      stream_url?: string;
    };
  }>;
  offline_fallback?: {
    trigger_after_offline_sec: number;
    recovery_stable_sec: number;
  };
}

export interface ServerFallbackSpec {
  mode?: string;
  label?: string;
  subtitle?: string;
  logo_url?: string;
  primary_color?: string;
}

export interface ServerManifest {
  version: number;
  manifest_id: string;
  workspace_id: string;
  device_id: string;
  issued_at_utc: string;
  locale?: string;
  template: ServerTemplateSpec;
  playlists: ServerPlaylist[];
  assets: ServerManifestAsset[];
  zone_overrides?: ServerZoneOverride[];
  fallback?: ServerFallbackSpec;
  wayfinder_buildings?: WayfinderBuilding[];
  allowed_actions?: string[];
  purged_asset_hashes?: string[];
  audio_layer?: ServerAudioLayer;
}

export interface SignedManifestEnvelope {
  manifest_bytes_b64: string;
  signature_b64: string;
  server_public_key_b64: string;
  envelope_v2?: SignedEnvelopeV2;
  key_rotation_cert?: SignedEnvelopeV2;
}

export interface OtaApplyPolicy {
  mode: string;
  allow_download: boolean;
  allow_apply_now: boolean;
  reason?: string;
  schedule_source?: string;
  next_window_utc?: string;
  rollout_id?: string;
  wave_index?: number;
}

export interface OtaReleaseManifest {
  release_id: string;
  channel: string;
  version: string;
  os_type: string;
  arch: string;
  binary_sha256: string;
  size_bytes: number;
  download_path: string;
  min_core_version?: string;
  urgent?: boolean;
  release_notes?: string;
  issued_at_utc?: string;
  apply_policy?: OtaApplyPolicy;
}

export interface SignedOtaEnvelope {
  manifest_bytes_b64: string;
  signature_b64: string;
  server_public_key_b64: string;
  server_core_version?: string;
  envelope_v2?: SignedEnvelopeV2;
  key_rotation_cert?: SignedEnvelopeV2;
  apply_policy?: OtaApplyPolicy;
}

export type OtaReportState = 'staged' | 'applying' | 'applied' | 'rolled_back' | 'failed' | 'deferred';

export interface OtaStatusReportPayload {
  release_id: string;
  rollout_id?: string;
  state: OtaReportState;
  reported_version?: string;
  error_message?: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Computes canonical Ed25519 device request signature (`METHOD\nPATH\nTIMESTAMP\nSHA256(BODY)`).
 */
export function signDeviceRequest(
  ed25519SeedB64u: string,
  method: string,
  path: string,
  timestampSec: number,
  body?: Uint8Array,
): string {
  const cleanMethod = method.trim().toUpperCase();
  const bodyHex = sha256HexLower(body ?? new Uint8Array(0));
  const canonical = `${cleanMethod}\n${path}\n${timestampSec}\n${bodyHex}`;
  const seed = decodeBase64UrlStrict(ed25519SeedB64u);
  const sig = ed25519.sign(textEncoder.encode(canonical), seed);
  return bytesToBase64(sig);
}

export function buildDeviceAuthHeaders(
  identity: WebDeviceIdentity,
  method: string,
  path: string,
  body?: Uint8Array,
  nowSec = Math.floor(Date.now() / 1000),
): Record<string, string> {
  if (!identity.deviceId) {
    throw new Error('Cannot sign device request without deviceId');
  }
  const sig = signDeviceRequest(identity.ed25519SeedB64u, method, path, nowSec, body);
  return {
    'X-Device-ID': identity.deviceId,
    'X-Device-Timestamp': String(nowSec),
    'X-Device-Signature': sig,
  };
}

export function buildSignedDeviceUrl(
  baseUrl: string,
  pathAndQuery: string,
  identity: WebDeviceIdentity,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const u = new URL(
    pathAndQuery.startsWith('http://') || pathAndQuery.startsWith('https://')
      ? pathAndQuery
      : `${cleanBase}${pathAndQuery.startsWith('/') ? '' : '/'}${pathAndQuery}`,
  );
  if (identity.deviceId) {
    const sig = signDeviceRequest(
      identity.ed25519SeedB64u,
      'GET',
      u.pathname,
      nowSec,
    );
    u.searchParams.set('device_id', identity.deviceId);
    u.searchParams.set('ts', String(nowSec));
    u.searchParams.set('sig', sig);
  }
  return u.toString();
}

export async function verifySignedManifestEnvelope(
  envelope: SignedManifestEnvelope,
  identity: WebDeviceIdentity,
  opts: {
    sequenceStore?: SequenceStore;
    nowUtcMs?: number;
    skipReplayCheck?: boolean;
  } = {},
): Promise<ServerManifest> {
  if (!envelope || typeof envelope !== 'object') {
    throw new PqcVerifyException('invalid_envelope', 'Manifest envelope missing');
  }
  if (identity.pinnedServerMldsa65B64u && !envelope.envelope_v2) {
    throw new PqcVerifyException(
      'downgrade_rejected',
      'Server pinned to PQC Hybrid v2 cannot downgrade to v1 manifest',
    );
  }

  if (envelope.envelope_v2) {
    if (!identity.pinnedServerEd25519B64u || !identity.pinnedServerMldsa65B64u) {
      throw new PqcVerifyException(
        'missing_pinned_keys',
        'Device identity missing pinned PQC server keys',
      );
    }
    let activeBundle: PublicBundleV2 = {
      key_id: identity.pinnedServerKeyId ?? envelope.envelope_v2.key_id,
      ed25519_pub_b64u: identity.pinnedServerEd25519B64u,
      mldsa65_pub_b64u: identity.pinnedServerMldsa65B64u,
    };
    if (
      envelope.key_rotation_cert &&
      activeBundle.key_id &&
      envelope.envelope_v2.key_id !== activeBundle.key_id
    ) {
      activeBundle = await verifyKeyRotationCert(
        envelope.key_rotation_cert,
        activeBundle,
        opts.nowUtcMs,
      );
    }
    const raw = await verifyEnvelopeV2(envelope.envelope_v2, activeBundle, {
      expectedDomainCtx: DOMAIN_MANIFEST_V2,
      minCryptoProfile: PROFILE_HYBRID_V2,
      nowUtcMs: opts.nowUtcMs,
      sequenceStore: opts.sequenceStore,
      skipReplayCheck: opts.skipReplayCheck,
    });
    return JSON.parse(textDecoder.decode(raw)) as ServerManifest;
  }

  if (!identity.pinnedServerEd25519B64u) {
    throw new PqcVerifyException(
      'missing_pinned_keys',
      'Device identity missing pinned Ed25519 server key',
    );
  }
  const rawBytes = base64ToBytes(envelope.manifest_bytes_b64);
  const sigBytes = base64ToBytes(envelope.signature_b64);
  const edPub = decodeBase64UrlStrict(identity.pinnedServerEd25519B64u);
  if (!ed25519.verify(sigBytes, rawBytes, edPub)) {
    throw new PqcVerifyException('bad_sig', 'Manifest Ed25519 signature invalid');
  }
  return JSON.parse(textDecoder.decode(rawBytes)) as ServerManifest;
}

export async function verifySignedOtaEnvelope(
  envelope: SignedOtaEnvelope,
  identity: WebDeviceIdentity,
  opts: {
    nowUtcMs?: number;
  } = {},
): Promise<OtaReleaseManifest> {
  if (!envelope || typeof envelope !== 'object') {
    throw new PqcVerifyException('invalid_envelope', 'OTA envelope missing');
  }
  if (identity.pinnedServerMldsa65B64u && !envelope.envelope_v2) {
    throw new PqcVerifyException(
      'downgrade_rejected',
      'Server pinned to PQC Hybrid v2 cannot downgrade to v1 OTA manifest',
    );
  }

  if (envelope.envelope_v2) {
    if (!identity.pinnedServerEd25519B64u || !identity.pinnedServerMldsa65B64u) {
      throw new PqcVerifyException(
        'missing_pinned_keys',
        'Device identity missing pinned PQC server keys',
      );
    }
    let activeBundle: PublicBundleV2 = {
      key_id: identity.pinnedServerKeyId ?? envelope.envelope_v2.key_id,
      ed25519_pub_b64u: identity.pinnedServerEd25519B64u,
      mldsa65_pub_b64u: identity.pinnedServerMldsa65B64u,
    };
    if (
      envelope.key_rotation_cert &&
      activeBundle.key_id &&
      envelope.envelope_v2.key_id !== activeBundle.key_id
    ) {
      activeBundle = await verifyKeyRotationCert(
        envelope.key_rotation_cert,
        activeBundle,
        opts.nowUtcMs,
      );
    }
    const raw = await verifyEnvelopeV2(envelope.envelope_v2, activeBundle, {
      expectedDomainCtx: DOMAIN_OTA_V2,
      minCryptoProfile: PROFILE_HYBRID_V2,
      nowUtcMs: opts.nowUtcMs,
      skipReplayCheck: true,
    });
    return JSON.parse(textDecoder.decode(raw)) as OtaReleaseManifest;
  }

  if (!identity.pinnedServerEd25519B64u) {
    throw new PqcVerifyException(
      'missing_pinned_keys',
      'Device identity missing pinned Ed25519 server key',
    );
  }
  const rawBytes = base64ToBytes(envelope.manifest_bytes_b64);
  const sigBytes = base64ToBytes(envelope.signature_b64);
  const edPub = decodeBase64UrlStrict(identity.pinnedServerEd25519B64u);
  if (!ed25519.verify(sigBytes, rawBytes, edPub)) {
    throw new PqcVerifyException('bad_sig', 'OTA Ed25519 signature invalid');
  }
  return JSON.parse(textDecoder.decode(rawBytes)) as OtaReleaseManifest;
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

const LEGACY_OFFLINE_MAX_AGE_MS = 24 * 60 * 60_000;
const LEGACY_OFFLINE_CLOCK_SKEW_MS = 5 * 60_000;

export function manifestValidUntil(manifest: ServerManifest, envelope: SignedManifestEnvelope): number {
  return envelope.envelope_v2
    ? Date.parse(envelope.envelope_v2.expires_at_utc)
    : Date.parse(manifest.issued_at_utc) + LEGACY_OFFLINE_MAX_AGE_MS;
}

export class DeviceManifestHttpError extends Error {
  constructor(readonly status: number) {
    super(`Device manifest HTTP ${status}`);
  }
}

export class WebDeviceClient {
  readonly baseUrl: string;
  private identity: WebDeviceIdentity;
  private readonly fetchImpl: FetchLike;
  private readonly sequenceStoreOverride?: SequenceStore;
  private readonly memorySequenceStore = new MemorySequenceStore();

  private get sequenceStore(): SequenceStore {
    if (this.sequenceStoreOverride) return this.sequenceStoreOverride;
    try {
      if (typeof localStorage !== 'undefined') {
        return new WebStorageSequenceStore(localStorage, `whysignage_manifest_seq_v3:${this.manifestCacheScope}`);
      }
    } catch { /* No persistent storage available. */ }
    return this.memorySequenceStore;
  }

  get manifestCacheScope(): string {
    return sha256HexLower(textEncoder.encode(JSON.stringify([
      this.baseUrl, this.identity.serverId, this.identity.deviceId,
      this.identity.ed25519PubB64u, this.identity.pinnedServerKeyId,
      this.identity.pinnedServerEd25519B64u, this.identity.pinnedServerMldsa65B64u,
    ])));
  }

  private assertManifestDevice(manifest: ServerManifest): void {
    if (this.identity.pairingState !== 'approved' || !this.identity.deviceId ||
        manifest?.device_id !== this.identity.deviceId) {
      throw new PqcVerifyException('invalid_envelope', 'Manifest is not assigned to this player');
    }
  }

  async verifyCachedManifest(envelope: SignedManifestEnvelope, nowUtcMs = Date.now()): Promise<ServerManifest> {
    // Re-verification of the last accepted envelope is not a new network message.
    // The usual signature, pinned key, domain, minimum profile and expiry checks still apply.
    const manifest = await verifySignedManifestEnvelope(envelope, this.identity, {
      nowUtcMs,
      skipReplayCheck: true,
    });
    this.assertManifestDevice(manifest);
    const hybrid = envelope.envelope_v2;
    if (hybrid) {
      if (!Number.isSafeInteger(hybrid.sequence_number) || hybrid.sequence_number <= 0 ||
          hybrid.sequence_number !== this.sequenceStore.getLastAccepted(hybrid.key_id, DOMAIN_MANIFEST_V2) ||
          Date.parse(hybrid.issued_at_utc) !== this.sequenceStore.getLastAccepted('last-hybrid-issue-time', DOMAIN_MANIFEST_V2)) {
        throw new PqcVerifyException('replay_rejected', 'Cached manifest is not the latest accepted sequence');
      }
    } else {
      const issuedAt = Date.parse(manifest.issued_at_utc);
      if (!Number.isFinite(issuedAt) || issuedAt > nowUtcMs + LEGACY_OFFLINE_CLOCK_SKEW_MS ||
          nowUtcMs - issuedAt > LEGACY_OFFLINE_MAX_AGE_MS ||
          issuedAt !== this.sequenceStore.getLastAccepted('legacy-ed25519', DOMAIN_MANIFEST_V2)) {
        throw new PqcVerifyException('replay_rejected', 'Cached legacy manifest is stale or no longer current');
      }
    }
    return manifest;
  }
  private readonly onIdentityUpdated?: (next: WebDeviceIdentity) => void;

  constructor(opts: {
    baseUrl: string;
    identity: WebDeviceIdentity;
    fetchImpl?: FetchLike;
    sequenceStore?: SequenceStore;
    onIdentityUpdated?: (next: WebDeviceIdentity) => void;
  }) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.identity = opts.identity;
    this.fetchImpl =
      opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.sequenceStoreOverride = opts.sequenceStore;
    this.onIdentityUpdated = opts.onIdentityUpdated;
  }

  get currentIdentity(): WebDeviceIdentity {
    return this.identity;
  }

  updateIdentity(next: WebDeviceIdentity): void {
    this.identity = next;
  }

  async pollPairStatus(): Promise<WebDeviceIdentity> {
    if (!this.identity.deviceId) {
      return this.identity;
    }
    const path = `/api/v1/pair/status/${encodeURIComponent(this.identity.deviceId)}`;
    const resp = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: buildDeviceAuthHeaders(this.identity, 'GET', path),
    });
    if (!resp.ok) {
      throw new Error(`Pair status HTTP ${resp.status}`);
    }
    const statusJson = (await resp.json()) as Parameters<
      typeof applyApprovedPairStatus
    >[1];
    const next = await applyApprovedPairStatus(this.identity, statusJson);
    const merged: WebDeviceIdentity = {
      ...next,
      serverUrl: this.baseUrl,
      sas: next.sas ?? (statusJson as { sas?: string }).sas ?? this.identity.sas,
    };
    if (
      merged.pairingState !== this.identity.pairingState ||
      merged.sas !== this.identity.sas ||
      merged.pinnedServerEd25519B64u !== this.identity.pinnedServerEd25519B64u
    ) {
      this.identity = merged;
      this.onIdentityUpdated?.(merged);
    }
    return this.identity;
  }

  async fetchVerifiedManifest(
    opts: { skipReplayCheck?: boolean; nowUtcMs?: number } = {},
  ): Promise<{ manifest: ServerManifest; envelope: SignedManifestEnvelope }> {
    const path = '/api/v1/device/manifest';
    const resp = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: buildDeviceAuthHeaders(this.identity, 'GET', path),
    });
    if (!resp.ok) {
      throw new DeviceManifestHttpError(resp.status);
    }
    const envelope = (await resp.json()) as SignedManifestEnvelope;
    const sequenceStore = this.sequenceStore;
    const manifest = await verifySignedManifestEnvelope(envelope, this.identity, {
      sequenceStore: {
        getLastAccepted: (key, domain) => sequenceStore.getLastAccepted(key, domain),
        commit: () => { /* Commit only after device binding is verified. */ },
      },
      skipReplayCheck: opts.skipReplayCheck,
      nowUtcMs: opts.nowUtcMs,
    });
    this.assertManifestDevice(manifest);
    if (!opts.skipReplayCheck) {
      const hybrid = envelope.envelope_v2;
      if (hybrid) {
        sequenceStore.commit(hybrid.key_id, DOMAIN_MANIFEST_V2, hybrid.sequence_number);
        sequenceStore.commit('last-hybrid-issue-time', DOMAIN_MANIFEST_V2, Date.parse(hybrid.issued_at_utc));
      } else {
        const issuedAt = Date.parse(manifest.issued_at_utc);
        if (Number.isFinite(issuedAt)) sequenceStore.commit('legacy-ed25519', DOMAIN_MANIFEST_V2, issuedAt);
      }
    }
    return { manifest, envelope };
  }

  async syncManifestAssets(
    manifest: ServerManifest,
    cache: OfflineMediaCache,
    onTamper?: () => void,
  ): Promise<void> {
    for (const purgedSha of manifest.purged_asset_hashes ?? []) {
      await cache.deleteBlob(purgedSha);
    }
    for (const asset of manifest.assets ?? []) {
      const sha = (asset.sha256_hash ?? '').trim().toLowerCase();
      if (!sha || !asset.download_path) continue;
      if (asset.tags?.includes('plugin_asset')) continue;
      try {
        if (await cache.has(sha)) continue;
        const dlUrl = new URL(asset.download_path, `${this.baseUrl}/`);
        if (dlUrl.protocol !== 'https:' && dlUrl.protocol !== 'http:') continue;
        const sameOrigin = dlUrl.origin === new URL(this.baseUrl).origin;
        const resp = await this.fetchImpl(dlUrl.toString(), {
          method: 'GET',
          headers: sameOrigin ? buildDeviceAuthHeaders(this.identity, 'GET', dlUrl.pathname) : undefined,
        });
        if (!resp.ok) continue;
        const bytes = new Uint8Array(await resp.arrayBuffer());
        await cache.putVerifiedBlob(sha, bytes);
      } catch (error) {
        if (error instanceof TamperDetectedError) onTamper?.();
        // One unavailable/corrupt asset must not block other verified zones.
      }
    }
  }

  private async getMatchday(id: string, suffix: string, signal: AbortSignal): Promise<Response> {
    if(!matchdayIDPattern.test(id))throw new Error('Invalid match identifier');
    const path = '/api/v1/device/plugins/matchday/games/'+id+suffix;
    return this.fetchImpl(this.baseUrl+path, {method:'GET',headers:buildDeviceAuthHeaders(this.identity,'GET',path),
      signal,redirect:'error',cache:'no-store',credentials:'omit'});
  }

  async matchdayWidget(id: string, signal: AbortSignal): Promise<string> {
    const res=await this.getMatchday(id,'/widget',signal);
    const raw=await boundedMatchdayBody(res,96<<10);
    if(!res.headers.get('Content-Type')?.startsWith('text/html'))throw new Error('Invalid Matchday widget type');
    return new TextDecoder().decode(raw);
  }

  async matchdayFrame(id: string, signal: AbortSignal): Promise<MatchdayFrame> {
    const res=await this.getMatchday(id,'',signal);
    const raw=await boundedMatchdayBody(res,64<<10);
    if(!res.headers.get('Content-Type')?.startsWith('application/json'))throw new Error('Invalid Matchday frame type');
    return JSON.parse(new TextDecoder().decode(raw)) as MatchdayFrame;
  }

  async matchdayLogo(id: string, logo: string, signal: AbortSignal): Promise<Blob> {
    if(!/^\d{1,15}-[0-9a-f]{32}\.png$/.test(logo))throw new Error('Invalid Matchday image');
    const res=await this.getMatchday(id,'/logos/'+logo,signal);
    const raw=await boundedMatchdayBody(res,250000);
    if(res.headers.get('Content-Type')!=='image/png')throw new Error('Invalid Matchday image type');
    return new Blob([raw],{type:'image/png'});
  }

  async fetchWayfinderBuilding(
    buildingId: string,
  ): Promise<WayfinderBuilding | null> {
    const devPath = `/api/v1/device/wayfinder/${encodeURIComponent(buildingId)}`;
    try {
      const resp = await this.fetchImpl(`${this.baseUrl}${devPath}`, {
        method: 'GET',
        headers: buildDeviceAuthHeaders(this.identity, 'GET', devPath),
      });
      if (resp.ok) {
        return (await resp.json()) as WayfinderBuilding;
      }
    } catch {
      // Fallback to public endpoint below
    }
    try {
      const pubResp = await this.fetchImpl(
        `${this.baseUrl}/api/v1/public/wayfinder/${encodeURIComponent(buildingId)}`,
        { method: 'GET' },
      );
      if (pubResp.ok) {
        return (await pubResp.json()) as WayfinderBuilding;
      }
    } catch {
      // Ignore network errors cleanly
    }
    return null;
  }

  buildAuthenticatedUrl(rawUrl: string): string {
    const trimmed = (rawUrl ?? '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('/api/v1/device/')) {
      return buildSignedDeviceUrl(this.baseUrl, trimmed, this.identity);
    }
    if (trimmed.startsWith('/')) {
      return `${this.baseUrl}${trimmed}`;
    }
    return trimmed;
  }

  buildAuthenticatedWsUrl(): string {
    const wsBase = this.baseUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return buildSignedDeviceUrl(wsBase, '/api/v1/ws/device', this.identity);
  }

  async fetchLatestOta(opts: {
    osType: string;
    arch?: string;
    currentVersion?: string;
    supportsStaging?: boolean;
  }): Promise<SignedOtaEnvelope | null> {
    const path = '/api/v1/device/ota/latest';
    const params = new URLSearchParams();
    if (opts.osType) params.set('os', opts.osType);
    if (opts.arch) params.set('arch', opts.arch);
    if (opts.supportsStaging !== false) params.set('supports_staging', '1');
    if (opts.currentVersion) params.set('current_version', opts.currentVersion);
    const qs = params.toString();
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
    const resp = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        ...buildDeviceAuthHeaders(this.identity, 'GET', path),
        'X-Device-Min-Core-Version': WEB_PLAYER_MIN_CORE_VERSION,
      },
    });
    if (resp.status === 204 || resp.status === 404) {
      return null;
    }
    if (!resp.ok) {
      throw new Error(`Device OTA fetch HTTP ${resp.status}`);
    }
    const env = (await resp.json()) as SignedOtaEnvelope;
    const hdrCoreVer = resp.headers?.get('X-WhySignage-Core-Version')?.trim();
    if (!env.server_core_version && hdrCoreVer) {
      env.server_core_version = hdrCoreVer;
    }
    return env;
  }

  async reportOtaStatus(payload: OtaStatusReportPayload): Promise<boolean> {
    const path = '/api/v1/device/ota/report';
    const bodyBytes = textEncoder.encode(JSON.stringify(payload));
    const resp = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildDeviceAuthHeaders(this.identity, 'POST', path, bodyBytes),
      },
      body: bodyBytes,
    });
    return resp.ok;
  }
}

export function allowedActionsToIframeAllow(actions?: string[]): string | undefined {
  if (!actions || actions.length === 0) return undefined;
  const set = new Set(actions.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const perms: string[] = [];
  if (
    set.has('*') ||
    set.has('ai') ||
    set.has('ai.*') ||
    set.has('ai.voice.local')
  ) {
    perms.push('microphone');
  }
  if (
    set.has('*') ||
    set.has('ai') ||
    set.has('ai.*') ||
    set.has('ai.vision.anonymous')
  ) {
    perms.push('camera');
  }
  return perms.length > 0 ? perms.join('; ') : undefined;
}

export function resolveZoneItemIframeAllow(
  zoneAllowedActions: string[] | undefined,
  manifestAllowedActions: string[] | undefined,
  rawUrl: string,
): string | undefined {
  if (zoneAllowedActions && zoneAllowedActions.length > 0) {
    return allowedActionsToIframeAllow(zoneAllowedActions);
  }
  if (manifestAllowedActions && manifestAllowedActions.length > 0) {
    return allowedActionsToIframeAllow(manifestAllowedActions);
  }
  const u = (rawUrl ?? '').trim();
  if (u.includes('/api/v1/device/plugins/com.whysignage.ai-voice-kiosk/')) {
    return 'microphone';
  }
  if (u.includes('/api/v1/device/plugins/com.whysignage.ai-audience-counter/')) {
    return 'camera';
  }
  return undefined;
}

export function extractWayfinderBuildingId(url?: string): string | undefined {
  const raw = (url ?? '').trim();
  if (!raw) return undefined;
  const m = /\/wayfinder\/pwa\/([^/?#]+)/i.exec(raw);
  if (m) return decodeURIComponent(m[1]);
  return undefined;
}

function mapItem(
  src: ServerPlaylistItem,
  zone: ServerZoneSpec,
  manifestAllowedActions: string[] | undefined,
  assetsById: Map<string, ServerManifestAsset>,
  buildingsById: Map<string, WayfinderBuilding>,
  signUrl: (raw: string) => string,
): ZonePlaylistItem {
  const asset = src.media_id ? assetsById.get(src.media_id) : undefined;
  const rawUrl =
    src.url && src.url.trim().length > 0
      ? src.url
      : (asset?.download_path ?? '');
  const rawType = (src.type ?? '').trim().toLowerCase();
  const matchdayID = !src.media_id && ['web', 'plugin'].includes(rawType) ? matchdayIDFromPlaylistURL(rawUrl) : undefined;
  const resolvedUrl = matchdayID ? '' : signUrl(rawUrl);
  const inferredBuildingId =
    src.wayfinder_building_id?.trim() || extractWayfinderBuildingId(rawUrl);
  const allowPermissions = resolveZoneItemIframeAllow(
    zone.allowed_actions,
    manifestAllowedActions,
    rawUrl,
  );

  let zoneType: ZonePlaylistItem['type'] = 'image';
  if (
    rawType === 'wayfinder' ||
    Boolean(inferredBuildingId) ||
    rawUrl.includes('com.whysignage.wayfinder')
  ) {
    zoneType = 'wayfinder';
  } else if (rawType === 'video' || (asset?.mime_type ?? '').startsWith('video/')) {
    zoneType = 'video';
  } else if (rawType === 'hls') {
    zoneType = 'hls';
  } else if (rawType === 'rtsp') {
    zoneType = 'rtsp';
  } else if (
    rawType === 'plugin' ||
    rawUrl.includes('/plugins/')
  ) {
    zoneType = 'plugin';
  } else if (
    rawType === 'html5' ||
    rawType === 'web' ||
    rawType === 'url' ||
    rawType === 'widget'
  ) {
    zoneType = 'html5';
  }

  return {
    assetId: src.media_id || src.id || `item-${src.order}`,
    type: zoneType,
    url: resolvedUrl,
    sha256: src.media_id ? (asset?.sha256_hash ?? '') : undefined,
    mimeType: asset?.mime_type,
    durationMs: src.duration_ms > 0 ? src.duration_ms : 10_000,
    infinite: Boolean(src.infinite),
    wayfinderBuildingId: inferredBuildingId,
    wayfinderBuilding: inferredBuildingId
      ? buildingsById.get(inferredBuildingId)
      : undefined,
    allowPermissions,
    matchdayID,
  };
}

export function compileManifestToZones(
  manifest: ServerManifest,
  opts: {
    baseUrl: string;
    identity: WebDeviceIdentity;
    playlistOverrides?: Record<string, string>;
    extraWayfinderBuildings?: Record<string, WayfinderBuilding>;
    nowUtcMs?: number;
  },
): ZoneLayoutSpec[] {
  const playlistsById = new Map<string, ServerPlaylist>(
    (manifest.playlists ?? []).map((p) => [p.id, p]),
  );
  const assetsById = new Map<string, ServerManifestAsset>(
    (manifest.assets ?? []).map((a) => [a.id, a]),
  );
  const buildingsById = new Map<string, WayfinderBuilding>();
  for (const b of manifest.wayfinder_buildings ?? []) {
    buildingsById.set(b.id, b);
  }
  for (const [k, b] of Object.entries(opts.extraWayfinderBuildings ?? {})) {
    buildingsById.set(k, b);
  }

  const signUrl = (raw: string): string => {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('/api/v1/device/')) {
      return buildSignedDeviceUrl(opts.baseUrl, trimmed, opts.identity);
    }
    if (trimmed.startsWith('/')) {
      return `${opts.baseUrl.replace(/\/+$/, '')}${trimmed}`;
    }
    return trimmed;
  };

  const nowMs = opts.nowUtcMs ?? Date.now();
  const activeOverrideByZone = new Map<string, ServerZoneOverride>();
  const sortedOverrides = [...(manifest.zone_overrides ?? [])].sort(
    (a, b) => (a.priority ?? 99) - (b.priority ?? 99),
  );
  for (const ov of sortedOverrides) {
    if (!ov.enabled || activeOverrideByZone.has(ov.zone_id)) continue;
    const st = Date.parse(ov.start_time_utc);
    const en = Date.parse(ov.end_time_utc);
    if (Number.isFinite(st) && Number.isFinite(en) && nowMs >= st && nowMs < en) {
      activeOverrideByZone.set(ov.zone_id, ov);
    }
  }

  const tpl = manifest.template;
  const tplW = tpl?.width > 0 ? tpl.width : 1920;
  const tplH = tpl?.height > 0 ? tpl.height : 1080;

  const zones: ZoneLayoutSpec[] = [];
  for (const z of tpl?.zones ?? []) {
    const isNormalized = z.w <= 1.0 && z.h <= 1.0 && z.x <= 1.0 && z.y <= 1.0;
    const x = isNormalized ? z.x : z.x / tplW;
    const y = isNormalized ? z.y : z.y / tplH;
    const w = isNormalized ? z.w : z.w / tplW;
    const h = isNormalized ? z.h : z.h / tplH;
    const rotRaw = Math.round(z.rotation ?? 0) % 360;
    const rotation =
      rotRaw === 90 || rotRaw === 180 || rotRaw === 270
        ? rotRaw
        : undefined;

    const ov = activeOverrideByZone.get(z.id);
    if (ov) {
      zones.push({
        zoneId: z.id,
        x,
        y,
        w,
        h,
        zIndex: z.z_index ?? 1,
        rotation,
        items: [
          mapItem(
            {
              id: ov.id,
              media_id: ov.media_id,
              type: ov.type,
              url: ov.url,
              duration_ms: 15_000,
              infinite: true,
              order: 0,
            },
            z,
            manifest.allowed_actions,
            assetsById,
            buildingsById,
            signUrl,
          ),
        ],
      });
      continue;
    }

    const activePlaylistId =
      opts.playlistOverrides?.[z.id] ?? z.playlist_id ?? '';
    const pl = playlistsById.get(activePlaylistId);
    let rawItems: ServerPlaylistItem[] = pl?.items ? [...pl.items] : [];
    if (rawItems.length === 0 && z.fixed_item) {
      rawItems = [z.fixed_item];
    }
    if (rawItems.length === 0) continue;

    rawItems.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    zones.push({
      zoneId: z.id,
      x,
      y,
      w,
      h,
      zIndex: z.z_index ?? 1,
      rotation,
      epochAnchorMs: pl?.sync_enabled ? (pl.epoch_anchor_ms ?? 0) : undefined,
      items: rawItems.map((it) =>
        mapItem(it, z, manifest.allowed_actions, assetsById, buildingsById, signUrl),
      ),
    });
  }

  if (zones.length === 0) {
    const label = manifest.fallback?.label || 'WhySignage';
    const sub =
      manifest.fallback?.subtitle || 'Connected · Waiting for scheduled content';
    const accent = manifest.fallback?.primary_color || '#60A5FA';
    zones.push({
      zoneId: 'fallback-standby',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      zIndex: 0,
      items: [
        {
          assetId: 'fallback-brand',
          type: 'image',
          url:
            'data:image/svg+xml;utf8,' +
            encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#0B0F19"/><text x="960" y="510" text-anchor="middle" fill="#F8FAFC" font-family="sans-serif" font-size="60">${label.replace(/[<>&"]/g, '')}</text><text x="960" y="590" text-anchor="middle" fill="${accent.replace(/[<>&"]/g, '')}" font-family="sans-serif" font-size="28">${sub.replace(/[<>&"]/g, '')}</text></svg>`,
            ),
          durationMs: 30_000,
        },
      ],
    });
  }

  return zones;
}
