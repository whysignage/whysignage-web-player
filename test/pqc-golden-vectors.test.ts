import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  DOMAIN_KEY_ROTATION_V2,
  DOMAIN_MANIFEST_V2,
  MemorySequenceStore,
  PqcVerifierClient,
  PqcVerifyException,
  PROFILE_ED25519_V1,
  PROFILE_HYBRID_V2,
  buildCompactPairingQrV2,
  buildSigningInputV2,
  computeSasV2,
  decodeBase64UrlStrict,
  keygenHybridFromSeeds,
  parseAndVerifyEnvelopeV2Json,
  signEnvelopeV2,
  verifyEnvelopeV2,
  verifyKeyRotationCert,
  type PublicBundleV2,
  type SignedEnvelopeV2,
} from '../src/index';

interface GoldenVectorsDoc {
  fixed_now_utc: string;
  server_public_bundle: PublicBundleV2;
  server_ed25519_seed_b64u: string;
  server_mldsa65_seed_b64u: string;
  player_pairing_vector: {
    player_id: string;
    player_ed25519_pub_b64u: string;
    player_mldsa65_pub_b64u: string;
    nonce_b64u: string;
    expected_compact_qr: string;
    expected_sas_v2: string;
  };
  valid_envelopes: Array<{
    domain_ctx: string;
    payload_utf8: string;
    signing_input_utf8: string;
    envelope: SignedEnvelopeV2;
  }>;
  negative_cases: Array<{
    name: string;
    expected_domain_ctx: string;
    min_crypto_profile: string;
    last_accepted_seq: number;
    max_envelope_bytes?: number;
    raw_envelope_json?: string;
    envelope?: SignedEnvelopeV2;
  }>;
}

const vectorsPath = path.resolve(__dirname, 'fixtures/crypto-test-vectors-v2.json');
const vectors = JSON.parse(fs.readFileSync(vectorsPath, 'utf8')) as GoldenVectorsDoc;
const fixedNowMs = Date.parse(vectors.fixed_now_utc);

describe('@whysignage/web-player PQC v2 cross-language verification', () => {
  it('derives identical Ed25519 + ML-DSA-65 public keys from deterministic Go seeds', async () => {
    const edSeed = decodeBase64UrlStrict(vectors.server_ed25519_seed_b64u);
    const mlSeed = decodeBase64UrlStrict(vectors.server_mldsa65_seed_b64u);
    const kp = await keygenHybridFromSeeds(vectors.server_public_bundle.key_id, edSeed, mlSeed);
    expect(kp.publicBundle).toEqual(vectors.server_public_bundle);
  });

  it('verifies all 5 domain_ctx golden envelopes and canonical SHA-384 signing_input', async () => {
    expect(vectors.valid_envelopes).toHaveLength(5);
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    for (const vec of vectors.valid_envelopes) {
      const actualSigningInput = await buildSigningInputV2({
        cryptoProfile: vec.envelope.crypto_profile,
        domainCtx: vec.envelope.domain_ctx,
        keyId: vec.envelope.key_id,
        sequenceNumber: vec.envelope.sequence_number,
        issuedAtUtc: vec.envelope.issued_at_utc,
        expiresAtUtc: vec.envelope.expires_at_utc,
        rawPayload: encoder.encode(vec.payload_utf8),
      });
      expect(actualSigningInput).toBe(vec.signing_input_utf8);

      const verified = await parseAndVerifyEnvelopeV2Json(
        JSON.stringify(vec.envelope),
        vectors.server_public_bundle,
        {
          expectedDomainCtx: vec.domain_ctx,
          minCryptoProfile: PROFILE_HYBRID_V2,
          nowUtcMs: fixedNowMs,
          lastAcceptedSeq: vec.envelope.sequence_number - 1,
        },
      );
      expect(decoder.decode(verified)).toBe(vec.payload_utf8);
    }
  });

  it('strictly rejects all 7 mandatory negative test vectors', async () => {
    expect(vectors.negative_cases.length).toBeGreaterThanOrEqual(7);
    for (const neg of vectors.negative_cases) {
      const rawJson = neg.raw_envelope_json ?? JSON.stringify(neg.envelope);
      await expect(
        parseAndVerifyEnvelopeV2Json(rawJson, vectors.server_public_bundle, {
          expectedDomainCtx: neg.expected_domain_ctx,
          minCryptoProfile: neg.min_crypto_profile,
          maxEnvelopeBytes: neg.max_envelope_bytes,
          nowUtcMs: fixedNowMs,
          lastAcceptedSeq: neg.last_accepted_seq,
        }),
      ).rejects.toThrow(PqcVerifyException);
    }
  });

  it('produces identical compact QR v2 (<180 chars) and 40-bit SAS v2', async () => {
    const pv = vectors.player_pairing_vector;
    const pEd = decodeBase64UrlStrict(pv.player_ed25519_pub_b64u);
    const pMl = decodeBase64UrlStrict(pv.player_mldsa65_pub_b64u);
    const nonce = decodeBase64UrlStrict(pv.nonce_b64u);
    const sEd = decodeBase64UrlStrict(vectors.server_public_bundle.ed25519_pub_b64u);
    const sMl = decodeBase64UrlStrict(vectors.server_public_bundle.mldsa65_pub_b64u);

    const qr = await buildCompactPairingQrV2({
      playerId: pv.player_id,
      playerEd25519Pub: pEd,
      playerMldsa65Pub: pMl,
      nonce,
    });
    expect(qr).toBe(pv.expected_compact_qr);
    expect(qr.length).toBeLessThan(180);

    const sas = await computeSasV2({
      serverEd25519Pub: sEd,
      serverMldsa65Pub: sMl,
      playerEd25519Pub: pEd,
      playerMldsa65Pub: pMl,
      nonce,
    });
    expect(sas).toBe(pv.expected_sas_v2);
    expect(sas).toBe('FXPS-CWDP');
  });

  it('enforces replay sequence store, anti-downgrade, key rotation, and verifier client fallback', async () => {
    const edSeed = decodeBase64UrlStrict(vectors.server_ed25519_seed_b64u);
    const mlSeed = decodeBase64UrlStrict(vectors.server_mldsa65_seed_b64u);
    const store = new MemorySequenceStore();
    const client = new PqcVerifierClient(false);

    const env1 = await signEnvelopeV2({
      ed25519Seed: edSeed,
      mldsa65Seed: mlSeed,
      keyId: vectors.server_public_bundle.key_id,
      domainCtx: DOMAIN_MANIFEST_V2,
      sequenceNumber: 200,
      rawPayload: new TextEncoder().encode('{"manifest_id":"web-200"}'),
      issuedAtUtc: '2026-12-07T11:55:00Z',
      expiresAtUtc: '2026-12-14T11:55:00Z',
    });

    const decoded = await client.verifyEnvelopeJson(
      JSON.stringify(env1),
      vectors.server_public_bundle,
      {
        expectedDomainCtx: DOMAIN_MANIFEST_V2,
        minCryptoProfile: PROFILE_HYBRID_V2,
        nowUtcMs: fixedNowMs,
        sequenceStore: store,
      },
    );
    expect(new TextDecoder().decode(decoded)).toBe('{"manifest_id":"web-200"}');

    // Replay rejected
    await expect(
      verifyEnvelopeV2(env1, vectors.server_public_bundle, {
        expectedDomainCtx: DOMAIN_MANIFEST_V2,
        minCryptoProfile: PROFILE_HYBRID_V2,
        nowUtcMs: fixedNowMs,
        sequenceStore: store,
      }),
    ).rejects.toMatchObject({ code: 'replay_rejected' });

    // Downgrade rejected
    const downgraded: SignedEnvelopeV2 = {
      ...env1,
      crypto_profile: PROFILE_ED25519_V1,
      sequence_number: 201,
    };
    await expect(
      verifyEnvelopeV2(downgraded, vectors.server_public_bundle, {
        expectedDomainCtx: DOMAIN_MANIFEST_V2,
        minCryptoProfile: PROFILE_HYBRID_V2,
        nowUtcMs: fixedNowMs,
        sequenceStore: store,
      }),
    ).rejects.toMatchObject({ code: 'downgrade_rejected' });

    // Key rotation cert check
    const newEdSeed = new Uint8Array(32).fill(0x33);
    const newMlSeed = new Uint8Array(32).fill(0x44);
    const rotatedKp = await keygenHybridFromSeeds('srv_key_2027_02', newEdSeed, newMlSeed);
    const rotCert = await signEnvelopeV2({
      ed25519Seed: edSeed,
      mldsa65Seed: mlSeed,
      keyId: vectors.server_public_bundle.key_id,
      domainCtx: DOMAIN_KEY_ROTATION_V2,
      sequenceNumber: 1,
      rawPayload: new TextEncoder().encode(
        JSON.stringify({
          old_key_id: vectors.server_public_bundle.key_id,
          new_key_id: rotatedKp.keyId,
          new_ed25519_pub_b64u: rotatedKp.publicBundle.ed25519_pub_b64u,
          new_mldsa65_pub_b64u: rotatedKp.publicBundle.mldsa65_pub_b64u,
          effective_at_utc: '2026-12-07T11:55:00Z',
          grace_period_end_utc: '2026-12-14T11:55:00Z',
        }),
      ),
      issuedAtUtc: '2026-12-07T11:55:00Z',
      expiresAtUtc: '2026-12-14T11:55:00Z',
    });
    const nextPinned = await verifyKeyRotationCert(
      rotCert,
      vectors.server_public_bundle,
      fixedNowMs,
    );
    expect(nextPinned).toEqual(rotatedKp.publicBundle);
    client.dispose();
  });
});
