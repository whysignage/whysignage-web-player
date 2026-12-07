import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  DOMAIN_PAIRING_V2,
  PROFILE_HYBRID_V2,
  buildCompactPairingQrV2,
  computeSasV2,
  decodeBase64UrlStrict,
  encodeBase64UrlNoPad,
  loadMldsaModule,
  signEnvelopeV2,
  verifyEnvelopeV2,
  type PublicBundleV2,
  type SignedEnvelopeV2,
} from './crypto-pqc';
import type { DeviceCapabilitiesEnvelope } from './capabilities';

export type WebPairingState = 'unpaired' | 'pending_approval' | 'approved' | 'revoked';

export interface WebDeviceIdentity {
  deviceId?: string;
  serverId?: string;
  serverUrl?: string;
  ed25519SeedB64u: string;
  ed25519PubB64u: string;
  mldsa65SeedB64u: string;
  mldsa65PubB64u: string;
  pairingNonceB64u: string;
  pinnedServerKeyId?: string;
  pinnedServerEd25519B64u?: string;
  pinnedServerMldsa65B64u?: string;
  sas?: string;
  pairingState: WebPairingState;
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

function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
    return buf;
  }
  for (let i = 0; i < length; i++) {
    buf[i] = Math.floor(Math.random() * 256);
  }
  return buf;
}

export async function generateWebDeviceIdentity(): Promise<WebDeviceIdentity> {
  const edSeed = randomBytes(32);
  const mlSeed = randomBytes(32);
  const nonce = randomBytes(16);
  const edPub = ed25519.getPublicKey(edSeed);
  const { ml_dsa65 } = await loadMldsaModule();
  const mlKp = ml_dsa65.keygen(mlSeed);

  return {
    ed25519SeedB64u: encodeBase64UrlNoPad(edSeed),
    ed25519PubB64u: encodeBase64UrlNoPad(edPub),
    mldsa65SeedB64u: encodeBase64UrlNoPad(mlSeed),
    mldsa65PubB64u: encodeBase64UrlNoPad(mlKp.publicKey),
    pairingNonceB64u: encodeBase64UrlNoPad(nonce),
    pairingState: 'unpaired',
  };
}

export async function buildWebPairingQrUri(identity: WebDeviceIdentity): Promise<string> {
  return buildCompactPairingQrV2({
    playerId: identity.deviceId || identity.ed25519PubB64u.slice(0, 12),
    playerEd25519Pub: decodeBase64UrlStrict(identity.ed25519PubB64u),
    playerMldsa65Pub: decodeBase64UrlStrict(identity.mldsa65PubB64u),
    nonce: decodeBase64UrlStrict(identity.pairingNonceB64u),
  });
}

export async function buildPairRequestPayload(params: {
  identity: WebDeviceIdentity;
  serverId: string;
  confirmationCode: string;
  capabilities: DeviceCapabilitiesEnvelope;
  hostname?: string;
}): Promise<Record<string, unknown>> {
  const edPubBytes = decodeBase64UrlStrict(params.identity.ed25519PubB64u);
  const edPubB64 = bytesToBase64(edPubBytes);
  const normCode = params.confirmationCode.trim().toUpperCase().replace(/[-\s]/g, '');
  const commitmentDigest = sha256(
    new TextEncoder().encode(`whysignage-pair-v1:${normCode}:${edPubB64}`),
  );
  let commitmentHex = '';
  for (let i = 0; i < commitmentDigest.length; i++) {
    commitmentHex += commitmentDigest[i].toString(16).padStart(2, '0');
  }

  const popEnv = await signEnvelopeV2({
    ed25519Seed: decodeBase64UrlStrict(params.identity.ed25519SeedB64u),
    mldsa65Seed: decodeBase64UrlStrict(params.identity.mldsa65SeedB64u),
    keyId: 'player-pop',
    domainCtx: DOMAIN_PAIRING_V2,
    sequenceNumber: 1,
    rawPayload: new TextEncoder().encode(
      JSON.stringify({
        server_id: params.serverId.trim().toLowerCase(),
        pairing_nonce: params.identity.pairingNonceB64u,
        crypto_profile: PROFILE_HYBRID_V2,
      }),
    ),
  });

  return {
    server_id: params.serverId.trim().toLowerCase(),
    device_pub_ed25519: edPubB64,
    device_pub_x25519: edPubB64,
    device_pub_mldsa65: params.identity.mldsa65PubB64u,
    pairing_nonce: params.identity.pairingNonceB64u,
    crypto_profile: PROFILE_HYBRID_V2,
    capabilities: { pqc_hybrid_v2: true },
    device_capabilities: params.capabilities,
    pop_envelope_v2: popEnv,
    code_commitment: commitmentHex,
    hostname: params.hostname || `WebPlayer-${params.capabilities.platform}`,
    os_type: params.capabilities.platform,
    resolution:
      typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '1920x1080',
    app_version: '2.30.0',
  };
}

export async function applyApprovedPairStatus(
  identity: WebDeviceIdentity,
  statusResponse: {
    status: string;
    device_id?: string;
    server_public_key_b64?: string;
    server_pub_mldsa65_b64u?: string;
    server_key_id?: string;
    pairing_nonce?: string;
    pairing_cert_v2?: SignedEnvelopeV2;
  },
): Promise<WebDeviceIdentity> {
  if (statusResponse.status === 'revoked') {
    return { ...identity, pairingState: 'revoked' };
  }
  if (statusResponse.status !== 'approved' || !statusResponse.server_public_key_b64) {
    return identity;
  }

  const serverEdRaw = base64ToBytes(statusResponse.server_public_key_b64);
  const serverEdB64u = encodeBase64UrlNoPad(serverEdRaw);
  const serverMldsaB64u = statusResponse.server_pub_mldsa65_b64u ?? '';
  let sas = identity.sas;

  if (serverMldsaB64u && statusResponse.pairing_cert_v2) {
    const bundle: PublicBundleV2 = {
      key_id: statusResponse.server_key_id ?? '',
      ed25519_pub_b64u: serverEdB64u,
      mldsa65_pub_b64u: serverMldsaB64u,
    };
    await verifyEnvelopeV2(statusResponse.pairing_cert_v2, bundle, {
      expectedDomainCtx: DOMAIN_PAIRING_V2,
      minCryptoProfile: PROFILE_HYBRID_V2,
      skipReplayCheck: true,
    });
    const nonce = statusResponse.pairing_nonce || identity.pairingNonceB64u;
    sas = await computeSasV2({
      serverEd25519Pub: serverEdRaw,
      serverMldsa65Pub: decodeBase64UrlStrict(serverMldsaB64u),
      playerEd25519Pub: decodeBase64UrlStrict(identity.ed25519PubB64u),
      playerMldsa65Pub: decodeBase64UrlStrict(identity.mldsa65PubB64u),
      nonce: decodeBase64UrlStrict(nonce),
    });
  }

  return {
    ...identity,
    deviceId: statusResponse.device_id ?? identity.deviceId,
    pairingState: 'approved',
    pinnedServerKeyId: statusResponse.server_key_id,
    pinnedServerEd25519B64u: serverEdB64u,
    pinnedServerMldsa65B64u: serverMldsaB64u,
    sas,
  };
}
