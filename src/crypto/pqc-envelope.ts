import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256, sha384 } from '@noble/hashes/sha2.js';

export const PQC_ENVELOPE_VERSION_V2 = 2;
export const PQC_DEFAULT_MAX_ENVELOPE_BYTES = 512 * 1024;
export const PQC_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export const PQC_ED25519_PK_LEN = 32;
export const PQC_ED25519_SEED_LEN = 32;
export const PQC_ED25519_SIG_LEN = 64;
export const PQC_MLDSA65_PK_LEN = 1952;
export const PQC_MLDSA65_SEED_LEN = 32;
export const PQC_MLDSA65_SIG_LEN = 3309;

export const PROFILE_ED25519_V1 = 'ed25519-v1';
export const PROFILE_HYBRID_V2 = 'hybrid-ed25519-mldsa65-v2';

export const DOMAIN_MANIFEST_V2 = 'whysignage-manifest-v2';
export const DOMAIN_PAIRING_V2 = 'whysignage-pairing-v2';
export const DOMAIN_PLUGIN_V2 = 'whysignage-plugin-v2';
export const DOMAIN_OTA_V2 = 'whysignage-ota-v2';
export const DOMAIN_KEY_ROTATION_V2 = 'whysignage-key-rotation-v2';

export const ALLOWED_DOMAIN_CTX: ReadonlySet<string> = new Set([
  DOMAIN_MANIFEST_V2,
  DOMAIN_PAIRING_V2,
  DOMAIN_PLUGIN_V2,
  DOMAIN_OTA_V2,
  DOMAIN_KEY_ROTATION_V2,
]);

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const STRICT_B64U_RE = /^[A-Za-z0-9_-]+$/;
const HEADER_DISALLOWED_RE = /[|\s]/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

let mldsaModulePromise: Promise<typeof import('@noble/post-quantum/ml-dsa.js')> | null = null;

/**
 * Lazy dynamic import keeps `@noble/post-quantum/ml-dsa.js` out of the critical
 * startup bundle for Smart TV / Web Player fast first paint.
 */
export async function loadMldsaModule(): Promise<typeof import('@noble/post-quantum/ml-dsa.js')> {
  if (!mldsaModulePromise) {
    mldsaModulePromise = import('@noble/post-quantum/ml-dsa.js');
  }
  return mldsaModulePromise;
}

export function cryptoProfileRank(profile: string): number {
  switch (profile) {
    case PROFILE_ED25519_V1:
      return 1;
    case PROFILE_HYBRID_V2:
      return 2;
    default:
      return 0;
  }
}

export class PqcVerifyException extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PqcVerifyException';
  }
}

export interface PublicBundleV2 {
  key_id: string;
  ed25519_pub_b64u: string;
  mldsa65_pub_b64u: string;
}

export interface SignaturesV2 {
  ed25519_b64u: string;
  mldsa65_b64u: string;
}

export interface SignedEnvelopeV2 {
  version: number;
  crypto_profile: string;
  domain_ctx: string;
  key_id: string;
  sequence_number: number;
  issued_at_utc: string;
  expires_at_utc: string;
  payload_b64u: string;
  signatures: SignaturesV2;
}

export interface KeyRotationPayload {
  old_key_id: string;
  new_key_id: string;
  new_ed25519_pub_b64u: string;
  new_mldsa65_pub_b64u: string;
  effective_at_utc: string;
  grace_period_end_utc: string;
}

export interface SequenceStore {
  getLastAccepted(keyId: string, domainCtx: string): number;
  commit(keyId: string, domainCtx: string, seq: number): void;
}

export class MemorySequenceStore implements SequenceStore {
  private readonly seqs = new Map<string, number>();

  getLastAccepted(keyId: string, domainCtx: string): number {
    return this.seqs.get(`${keyId}:${domainCtx}`) ?? 0;
  }

  commit(keyId: string, domainCtx: string, seq: number): void {
    const scope = `${keyId}:${domainCtx}`;
    const prev = this.seqs.get(scope) ?? 0;
    if (seq > prev) {
      this.seqs.set(scope, seq);
    }
  }
}

export class WebStorageSequenceStore implements SequenceStore {
  constructor(
    private readonly storage: Storage | undefined = typeof localStorage !== 'undefined'
      ? localStorage
      : undefined,
    private readonly storageKey = 'whysignage_pqc_seq_v2',
  ) {}

  private readMap(): Record<string, number> {
    if (!this.storage) return {};
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  getLastAccepted(keyId: string, domainCtx: string): number {
    const m = this.readMap();
    const val = m[`${keyId}:${domainCtx}`];
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  }

  commit(keyId: string, domainCtx: string, seq: number): void {
    if (!this.storage) return;
    const m = this.readMap();
    const scope = `${keyId}:${domainCtx}`;
    if (seq <= (m[scope] ?? 0)) return;
    m[scope] = seq;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(m));
    } catch { /* A full or disabled store must not authorize offline replay. */ }
  }
}

export interface PqcVerifyOptions {
  expectedDomainCtx: string;
  minCryptoProfile?: string;
  maxEnvelopeBytes?: number;
  nowUtcMs?: number;
  lastAcceptedSeq?: number;
  skipReplayCheck?: boolean;
  sequenceStore?: SequenceStore;
}

export function encodeBase64UrlNoPad(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64UrlStrict(input: string): Uint8Array {
  if (!input || !STRICT_B64U_RE.test(input)) {
    throw new PqcVerifyException(
      'malformed_b64u',
      'Empty, whitespace, or non-base64url characters present',
    );
  }
  const mod = input.length % 4;
  if (mod === 1) {
    throw new PqcVerifyException('malformed_b64u', 'Invalid unpadded base64url length');
  }
  const b64 =
    input.replace(/-/g, '+').replace(/_/g, '/') + (mod === 0 ? '' : '='.repeat(4 - mod));
  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    throw new PqcVerifyException('malformed_b64u', 'Invalid base64url encoding');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  if (encodeBase64UrlNoPad(out) !== input) {
    throw new PqcVerifyException('malformed_b64u', 'Non-canonical unpadded base64url encoding');
  }
  return out;
}

async function digestBytes(alg: 'SHA-256' | 'SHA-384', data: Uint8Array): Promise<Uint8Array> {
  return alg === 'SHA-256' ? sha256(data) : sha384(data);
}

export async function sha384HexLower(bytes: Uint8Array): Promise<string> {
  const digest = sha384(bytes);
  let hex = '';
  for (let i = 0; i < digest.length; i++) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function buildEd25519DomainMsg(domainCtx: string, signingInput: Uint8Array): Uint8Array {
  const ctx = textEncoder.encode(domainCtx);
  const out = new Uint8Array(ctx.length + 1 + signingInput.length);
  out.set(ctx, 0);
  out[ctx.length] = 0x00;
  out.set(signingInput, ctx.length + 1);
  return out;
}

export async function buildSigningInputV2(params: {
  cryptoProfile: string;
  domainCtx: string;
  keyId: string;
  sequenceNumber: number;
  issuedAtUtc: string;
  expiresAtUtc: string;
  rawPayload: Uint8Array;
}): Promise<string> {
  const hashHex = await sha384HexLower(params.rawPayload);
  return `v2|${params.cryptoProfile}|${params.domainCtx}|${params.keyId}|${params.sequenceNumber}|${params.issuedAtUtc}|${params.expiresAtUtc}|${hashHex}`;
}

export interface HybridKeyPairSeeds {
  keyId: string;
  ed25519Seed: Uint8Array;
  mldsa65Seed: Uint8Array;
  ed25519PublicKey: Uint8Array;
  mldsa65PublicKey: Uint8Array;
  publicBundle: PublicBundleV2;
}

export async function keygenHybridFromSeeds(
  keyId: string,
  edSeed: Uint8Array,
  mlSeed: Uint8Array,
): Promise<HybridKeyPairSeeds> {
  if (edSeed.length !== PQC_ED25519_SEED_LEN || mlSeed.length !== PQC_MLDSA65_SEED_LEN) {
    throw new PqcVerifyException('invalid_seed', 'Expected 32-byte Ed25519 + 32-byte ML-DSA-65 seeds');
  }
  const { ml_dsa65 } = await loadMldsaModule();
  const edPub = ed25519.getPublicKey(edSeed);
  const mlKp = ml_dsa65.keygen(mlSeed);
  return {
    keyId,
    ed25519Seed: Uint8Array.from(edSeed),
    mldsa65Seed: Uint8Array.from(mlSeed),
    ed25519PublicKey: edPub,
    mldsa65PublicKey: mlKp.publicKey,
    publicBundle: {
      key_id: keyId,
      ed25519_pub_b64u: encodeBase64UrlNoPad(edPub),
      mldsa65_pub_b64u: encodeBase64UrlNoPad(mlKp.publicKey),
    },
  };
}

export async function parseAndVerifyEnvelopeV2Json(
  rawEnvelopeJson: string,
  pinnedBundle: PublicBundleV2,
  opts: PqcVerifyOptions,
): Promise<Uint8Array> {
  const byteLen = textEncoder.encode(rawEnvelopeJson).length;
  const limit =
    opts.maxEnvelopeBytes && opts.maxEnvelopeBytes > 0
      ? opts.maxEnvelopeBytes
      : PQC_DEFAULT_MAX_ENVELOPE_BYTES;
  if (byteLen > limit) {
    throw new PqcVerifyException(
      'envelope_too_large',
      `Envelope size ${byteLen} exceeds maximum ${limit} bytes`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawEnvelopeJson);
  } catch (err) {
    throw new PqcVerifyException('invalid_json', `Invalid JSON: ${String(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PqcVerifyException('invalid_json', 'Envelope must be a JSON object');
  }
  return verifyEnvelopeV2(parsed as SignedEnvelopeV2, pinnedBundle, opts);
}

/**
 * Verifies a SignedEnvelopeV2 in strict 6-step order requiring BOTH
 * Ed25519 AND FIPS 204 ML-DSA-65 (logical AND).
 */
export async function verifyEnvelopeV2(
  env: SignedEnvelopeV2,
  pinnedBundle: PublicBundleV2,
  opts: PqcVerifyOptions,
): Promise<Uint8Array> {
  if (env.version !== PQC_ENVELOPE_VERSION_V2) {
    throw new PqcVerifyException('bad_version', `Unsupported version ${env.version}`);
  }
  for (const field of [
    env.crypto_profile,
    env.domain_ctx,
    env.key_id,
    env.issued_at_utc,
    env.expires_at_utc,
  ]) {
    if (!field || HEADER_DISALLOWED_RE.test(field)) {
      throw new PqcVerifyException(
        'malformed_header',
        'Header field missing or contains delimiter/whitespace',
      );
    }
  }
  if (!ALLOWED_DOMAIN_CTX.has(env.domain_ctx)) {
    throw new PqcVerifyException('unknown_domain', `Unsupported domain_ctx: ${env.domain_ctx}`);
  }
  if (opts.expectedDomainCtx && env.domain_ctx !== opts.expectedDomainCtx) {
    throw new PqcVerifyException(
      'domain_mismatch',
      `Expected domain_ctx=${opts.expectedDomainCtx}, got ${env.domain_ctx}`,
    );
  }
  const minProfile = opts.minCryptoProfile || PROFILE_HYBRID_V2;
  if (cryptoProfileRank(env.crypto_profile) === 0) {
    throw new PqcVerifyException('unknown_profile', `Unknown crypto_profile: ${env.crypto_profile}`);
  }
  if (cryptoProfileRank(env.crypto_profile) < cryptoProfileRank(minProfile)) {
    throw new PqcVerifyException(
      'downgrade_rejected',
      `Crypto profile ${env.crypto_profile} rejected below minimum ${minProfile}`,
    );
  }
  if (env.crypto_profile !== PROFILE_HYBRID_V2) {
    throw new PqcVerifyException(
      'unsupported_v2_profile',
      `SignedEnvelopeV2 requires ${PROFILE_HYBRID_V2}`,
    );
  }
  if (pinnedBundle.key_id && env.key_id !== pinnedBundle.key_id) {
    throw new PqcVerifyException(
      'key_id_mismatch',
      `Envelope key_id=${env.key_id} does not match pinned=${pinnedBundle.key_id}`,
    );
  }

  const issuedMs = Date.parse(env.issued_at_utc);
  const expiresMs = Date.parse(env.expires_at_utc);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) {
    throw new PqcVerifyException('bad_timestamp', 'Invalid RFC3339 timestamp');
  }
  const nowMs = opts.nowUtcMs ?? Date.now();
  if (issuedMs > nowMs + PQC_MAX_CLOCK_SKEW_MS) {
    throw new PqcVerifyException('not_yet_valid', 'Envelope issued_at_utc is in the future');
  }
  if (nowMs > expiresMs) {
    throw new PqcVerifyException('expired', 'Envelope has expired');
  }

  if (!opts.skipReplayCheck) {
    if (!Number.isInteger(env.sequence_number) || env.sequence_number <= 0) {
      throw new PqcVerifyException('replay_rejected', 'sequence_number must be > 0');
    }
    const storeLast = opts.sequenceStore?.getLastAccepted(env.key_id, env.domain_ctx) ?? 0;
    const optLast = opts.lastAcceptedSeq ?? 0;
    const highWater = Math.max(storeLast, optLast);
    if (env.sequence_number <= highWater) {
      throw new PqcVerifyException(
        'replay_rejected',
        `sequence_number ${env.sequence_number} <= last accepted ${highWater}`,
      );
    }
  }

  if (!env.signatures || typeof env.signatures !== 'object') {
    throw new PqcVerifyException('missing_signatures', 'Missing signatures object');
  }

  const rawPayload = decodeBase64UrlStrict(env.payload_b64u);
  const edSig = decodeBase64UrlStrict(env.signatures.ed25519_b64u);
  if (edSig.length !== PQC_ED25519_SIG_LEN) {
    throw new PqcVerifyException(
      'bad_sig_len',
      `Ed25519 signature must be ${PQC_ED25519_SIG_LEN} bytes, got ${edSig.length}`,
    );
  }
  const mlSig = decodeBase64UrlStrict(env.signatures.mldsa65_b64u);
  if (mlSig.length !== PQC_MLDSA65_SIG_LEN) {
    throw new PqcVerifyException(
      'bad_sig_len',
      `ML-DSA-65 signature must be ${PQC_MLDSA65_SIG_LEN} bytes, got ${mlSig.length}`,
    );
  }
  const edPk = decodeBase64UrlStrict(pinnedBundle.ed25519_pub_b64u);
  if (edPk.length !== PQC_ED25519_PK_LEN) {
    throw new PqcVerifyException(
      'invalid_pk',
      `Ed25519 public key must be ${PQC_ED25519_PK_LEN} bytes`,
    );
  }
  const mlPk = decodeBase64UrlStrict(pinnedBundle.mldsa65_pub_b64u);
  if (mlPk.length !== PQC_MLDSA65_PK_LEN) {
    throw new PqcVerifyException(
      'invalid_pk',
      `ML-DSA-65 public key must be ${PQC_MLDSA65_PK_LEN} bytes`,
    );
  }

  const signingInputStr = await buildSigningInputV2({
    cryptoProfile: env.crypto_profile,
    domainCtx: env.domain_ctx,
    keyId: env.key_id,
    sequenceNumber: env.sequence_number,
    issuedAtUtc: env.issued_at_utc,
    expiresAtUtc: env.expires_at_utc,
    rawPayload,
  });
  const signingInput = textEncoder.encode(signingInputStr);
  const ctxBytes = textEncoder.encode(env.domain_ctx);

  const edMsg = buildEd25519DomainMsg(env.domain_ctx, signingInput);
  let edOk = false;
  try {
    edOk = ed25519.verify(edSig, edMsg, edPk);
  } catch {
    edOk = false;
  }

  const { ml_dsa65 } = await loadMldsaModule();
  let mlOk = false;
  try {
    mlOk = ml_dsa65.verify(mlSig, signingInput, mlPk, { context: ctxBytes });
  } catch {
    mlOk = false;
  }

  if (!edOk || !mlOk) {
    throw new PqcVerifyException(
      'signature_invalid',
      'Hybrid Ed25519 + ML-DSA-65 signature verification failed',
    );
  }

  if (!opts.skipReplayCheck) {
    opts.sequenceStore?.commit(env.key_id, env.domain_ctx, env.sequence_number);
  }

  return rawPayload;
}

export async function signEnvelopeV2(params: {
  ed25519Seed: Uint8Array;
  mldsa65Seed: Uint8Array;
  keyId: string;
  domainCtx: string;
  sequenceNumber: number;
  rawPayload: Uint8Array;
  issuedAtUtc?: string;
  expiresAtUtc?: string;
}): Promise<SignedEnvelopeV2> {
  if (!ALLOWED_DOMAIN_CTX.has(params.domainCtx)) {
    throw new PqcVerifyException('unknown_domain', `Unsupported domain_ctx: ${params.domainCtx}`);
  }
  const now = new Date();
  const issuedAtUtc =
    params.issuedAtUtc ?? now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const expiresAtUtc =
    params.expiresAtUtc ??
    new Date(Date.parse(issuedAtUtc) + 7 * 86400 * 1000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');

  const signingInputStr = await buildSigningInputV2({
    cryptoProfile: PROFILE_HYBRID_V2,
    domainCtx: params.domainCtx,
    keyId: params.keyId,
    sequenceNumber: params.sequenceNumber,
    issuedAtUtc,
    expiresAtUtc,
    rawPayload: params.rawPayload,
  });
  const signingInput = textEncoder.encode(signingInputStr);
  const ctxBytes = textEncoder.encode(params.domainCtx);

  const edMsg = buildEd25519DomainMsg(params.domainCtx, signingInput);
  const edSig = ed25519.sign(edMsg, params.ed25519Seed);

  const { ml_dsa65 } = await loadMldsaModule();
  const mlKp = ml_dsa65.keygen(params.mldsa65Seed);
  const mlSig = ml_dsa65.sign(signingInput, mlKp.secretKey, { context: ctxBytes });

  return {
    version: PQC_ENVELOPE_VERSION_V2,
    crypto_profile: PROFILE_HYBRID_V2,
    domain_ctx: params.domainCtx,
    key_id: params.keyId,
    sequence_number: params.sequenceNumber,
    issued_at_utc: issuedAtUtc,
    expires_at_utc: expiresAtUtc,
    payload_b64u: encodeBase64UrlNoPad(params.rawPayload),
    signatures: {
      ed25519_b64u: encodeBase64UrlNoPad(edSig),
      mldsa65_b64u: encodeBase64UrlNoPad(mlSig),
    },
  };
}

export async function buildCompactPairingQrV2(params: {
  playerId: string;
  playerEd25519Pub: Uint8Array;
  playerMldsa65Pub: Uint8Array;
  nonce: Uint8Array;
}): Promise<string> {
  if (params.playerEd25519Pub.length !== PQC_ED25519_PK_LEN) {
    throw new PqcVerifyException('invalid_pk', 'Invalid player Ed25519 public key length');
  }
  if (params.playerMldsa65Pub.length !== PQC_MLDSA65_PK_LEN) {
    throw new PqcVerifyException('invalid_pk', 'Invalid player ML-DSA-65 public key length');
  }
  const combined = new Uint8Array(PQC_ED25519_PK_LEN + PQC_MLDSA65_PK_LEN);
  combined.set(params.playerEd25519Pub, 0);
  combined.set(params.playerMldsa65Pub, PQC_ED25519_PK_LEN);
  const fp = encodeBase64UrlNoPad(await digestBytes('SHA-256', combined));
  const n = encodeBase64UrlNoPad(params.nonce);
  return `whysignage://pair/v2?pid=${params.playerId}&fp=${fp}&n=${n}&pqc=1`;
}

export async function computeSasV2(params: {
  serverEd25519Pub: Uint8Array;
  serverMldsa65Pub: Uint8Array;
  playerEd25519Pub: Uint8Array;
  playerMldsa65Pub: Uint8Array;
  nonce: Uint8Array;
}): Promise<string> {
  const prefix = textEncoder.encode('whysignage-sas-v2|');
  const totalLen =
    prefix.length +
    params.serverEd25519Pub.length +
    params.serverMldsa65Pub.length +
    params.playerEd25519Pub.length +
    params.playerMldsa65Pub.length +
    params.nonce.length;
  const buf = new Uint8Array(totalLen);
  let off = 0;
  for (const part of [
    prefix,
    params.serverEd25519Pub,
    params.serverMldsa65Pub,
    params.playerEd25519Pub,
    params.playerMldsa65Pub,
    params.nonce,
  ]) {
    buf.set(part, off);
    off += part.length;
  }
  const digest = await digestBytes('SHA-256', buf);
  // 40-bit big-endian integer using safe 53-bit arithmetic (ES2019 / Chromium 69 safe)
  let val = 0;
  for (let i = 0; i < 5; i++) {
    val = val * 256 + digest[i];
  }
  const chars = new Array<string>(8);
  for (let i = 7; i >= 0; i--) {
    chars[i] = CROCKFORD_ALPHABET[val % 32];
    val = Math.floor(val / 32);
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

export async function verifyKeyRotationCert(
  cert: SignedEnvelopeV2,
  currentPinned: PublicBundleV2,
  nowUtcMs?: number,
): Promise<PublicBundleV2> {
  const raw = await verifyEnvelopeV2(cert, currentPinned, {
    expectedDomainCtx: DOMAIN_KEY_ROTATION_V2,
    minCryptoProfile: PROFILE_HYBRID_V2,
    nowUtcMs,
    skipReplayCheck: true,
  });
  const payload = JSON.parse(textDecoder.decode(raw)) as KeyRotationPayload;
  if (payload.old_key_id !== currentPinned.key_id || !payload.new_key_id) {
    throw new PqcVerifyException('invalid_rotation_cert', 'Key rotation cert identity mismatch');
  }
  const nextBundle: PublicBundleV2 = {
    key_id: payload.new_key_id,
    ed25519_pub_b64u: payload.new_ed25519_pub_b64u,
    mldsa65_pub_b64u: payload.new_mldsa65_pub_b64u,
  };
  if (decodeBase64UrlStrict(nextBundle.ed25519_pub_b64u).length !== PQC_ED25519_PK_LEN) {
    throw new PqcVerifyException('invalid_rotation_cert', 'Invalid new Ed25519 key length');
  }
  if (decodeBase64UrlStrict(nextBundle.mldsa65_pub_b64u).length !== PQC_MLDSA65_PK_LEN) {
    throw new PqcVerifyException('invalid_rotation_cert', 'Invalid new ML-DSA-65 key length');
  }
  return nextBundle;
}
