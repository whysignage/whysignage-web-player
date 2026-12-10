import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  DOMAIN_OTA_V2,
  encodeBase64UrlNoPad,
  keygenHybridFromSeeds,
  signEnvelopeV2,
} from '../src/core/crypto-pqc';
import {
  WebDeviceClient,
  type OtaApplyPolicy,
  type OtaReleaseManifest,
  type SignedOtaEnvelope,
} from '../src/core/device-client';
import {
  WEB_PENDING_OTA_ACK_KEY,
  WebPlayerOtaController,
  compareSemver,
  type WebOtaStorageLike,
} from '../src/core/ota-updater';
import { generateWebDeviceIdentity, type WebDeviceIdentity } from '../src/core/pairing';
import { dispatchTransportMessage } from '../src/main';
import { AudioLayerController } from '../src/renderer/audio-layer';
import { detectDeviceCapabilities } from '../src/core/capabilities';
import { EcoBlackoutController } from '../src/ui/eco-blackout';

class MemoryStorage implements WebOtaStorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

async function makeSignedOtaEnvelope(
  serverSeedEd: Uint8Array,
  serverSeedMl: Uint8Array,
  manifest: OtaReleaseManifest,
): Promise<SignedOtaEnvelope> {
  const kp = await keygenHybridFromSeeds('srv-ota-key-1', serverSeedEd, serverSeedMl);
  const raw = new TextEncoder().encode(JSON.stringify(manifest));
  const sigV1 = ed25519.sign(raw, kp.ed25519Seed);
  const envV2 = await signEnvelopeV2({
    ed25519Seed: kp.ed25519Seed,
    mldsa65Seed: kp.mldsa65Seed,
    keyId: kp.keyId,
    domainCtx: DOMAIN_OTA_V2,
    sequenceNumber: 1,
    rawPayload: raw,
    issuedAtMs: Date.now() - 1000,
    expiresAtMs: Date.now() + 86_400_000,
  });
  return {
    manifest_bytes_b64: Buffer.from(raw).toString('base64'),
    signature_b64: Buffer.from(sigV1).toString('base64'),
    server_public_key_b64: Buffer.from(kp.ed25519PublicKey).toString('base64'),
    envelope_v2: envV2,
    apply_policy: manifest.apply_policy,
  };
}

async function createPairedIdentity(serverSeedEd: Uint8Array, serverSeedMl: Uint8Array): Promise<WebDeviceIdentity> {
  const kp = await keygenHybridFromSeeds('srv-ota-key-1', serverSeedEd, serverSeedMl);
  const id = await generateWebDeviceIdentity();
  return {
    ...id,
    deviceId: 'dev-web-1',
    serverId: 'srv-1',
    serverUrl: 'https://signage.local',
    pairingState: 'approved',
    pinnedServerKeyId: kp.keyId,
    pinnedServerEd25519B64u: encodeBase64UrlNoPad(kp.ed25519PublicKey),
    pinnedServerMldsa65B64u: encodeBase64UrlNoPad(kp.mldsa65PublicKey),
  };
}

describe('v2.31 smart web player OTA staging & maintenance windows', () => {
  it('stages silently without reloading when allow_apply_now is false, then applies on maintenance window and reports applied after reboot', async () => {
    const serverSeedEd = new Uint8Array(32).fill(7);
    const serverSeedMl = new Uint8Array(32).fill(9);
    const identity = await createPairedIdentity(serverSeedEd, serverSeedMl);
    const reports: Array<Record<string, unknown>> = [];
    let currentPolicy: OtaApplyPolicy = {
      mode: 'smart_off_hours',
      allow_download: true,
      allow_apply_now: false,
      reason: 'store_open_hours',
      schedule_source: 'store_open_hours',
      rollout_id: 'roll-1',
      wave_index: 0,
    };

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/api/v1/device/ota/latest')) {
        expect(input).toContain('supports_staging=1');
        expect(input).toContain('os=web');
        const env = await makeSignedOtaEnvelope(serverSeedEd, serverSeedMl, {
          release_id: 'ota-web-232',
          channel: 'stable',
          version: '2.32.0',
          os_type: 'web',
          arch: 'noarch',
          binary_sha256: 'a'.repeat(64),
          size_bytes: 1024,
          download_path: '/api/v1/device/blobs/' + 'a'.repeat(64),
          apply_policy: currentPolicy,
        });
        return new Response(JSON.stringify(env), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (input.includes('/api/v1/device/ota/report')) {
        const body = init?.body ? new TextDecoder().decode(init.body as Uint8Array) : '{}';
        reports.push(JSON.parse(body) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const storage = new MemoryStorage();
    const postMessage = vi.fn();
    const swUpdate = vi.fn(async () => undefined);
    const onReload = vi.fn();

    const client = new WebDeviceClient({
      baseUrl: 'https://signage.local',
      identity,
      fetchImpl: fetchMock,
    });

    const controller = new WebPlayerOtaController({
      platform: 'web',
      currentVersion: '2.31.0',
      storage,
      getServiceWorkerRegistration: async () => ({
        waiting: { postMessage },
        update: swUpdate,
      }),
      onReload,
    });

    // 1. During store open hours: stage only, NEVER reload or skipWaiting
    const r1 = await controller.checkForUpdates(client);
    expect(r1.action).toBe('staged');
    expect(swUpdate).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();
    expect(onReload).not.toHaveBeenCalled();
    expect(reports).toHaveLength(1);
    expect(reports[0].state).toBe('staged');
    expect(reports[0].rollout_id).toBe('roll-1');

    // 2. Maintenance window opens: server authorizes allow_apply_now = true
    currentPolicy = {
      ...currentPolicy,
      allow_apply_now: true,
      reason: 'eco_power_standby',
      schedule_source: 'eco_power_standby',
    };
    const r2 = await controller.checkForUpdates(client);
    expect(r2.action).toBe('applied');
    expect(postMessage).toHaveBeenCalledWith({ type: 'WHYSIGNAGE_SKIP_WAITING' });
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(WEB_PENDING_OTA_ACK_KEY)).toContain('ota-web-232');
    expect(reports.some((r) => r.state === 'applying')).toBe(true);

    // 3. After reload onto v2.32.0: controller automatically sends 'applied' telemetry and clears pending ack
    const rebootedController = new WebPlayerOtaController({
      platform: 'web',
      currentVersion: '2.32.0',
      storage,
      getServiceWorkerRegistration: async () => null,
      onReload,
    });
    const r3 = await rebootedController.checkForUpdates(client);
    expect(r3.action).toBe('acked');
    expect(storage.getItem(WEB_PENDING_OTA_ACK_KEY)).toBeNull();
    expect(reports[reports.length - 1]).toMatchObject({
      release_id: 'ota-web-232',
      rollout_id: 'roll-1',
      state: 'applied',
      reported_version: '2.32.0',
    });
  });

  it('dispatches check_ota and apply_web_update WebSocket commands and enforces controlled SW skipWaiting', () => {
    const caps = detectDeviceCapabilities();
    const audioLayer = new AudioLayerController(caps);
    const ecoBlackout = new EcoBlackoutController(undefined);
    const onOtaCheck = vi.fn();

    expect(
      dispatchTransportMessage({
        type: 'command',
        msgPayload: { action: 'check_ota' },
        audioLayer,
        ecoBlackout,
        onOtaCheck,
      }),
    ).toBe(true);
    expect(onOtaCheck).toHaveBeenLastCalledWith(false);

    expect(
      dispatchTransportMessage({
        type: 'command',
        msgPayload: { action: 'apply_web_update', force: true },
        audioLayer,
        ecoBlackout,
        onOtaCheck,
      }),
    ).toBe(true);
    expect(onOtaCheck).toHaveBeenLastCalledWith(true);

    const swSrc = fs.readFileSync(
      path.resolve(__dirname, '../platforms/pwa/sw.js'),
      'utf8',
    );
    expect(swSrc).toContain('WHYSIGNAGE_SKIP_WAITING');
    expect(swSrc).toContain('!self.registration.active');
    expect(compareSemver('2.31.0', '2.32.0')).toBe(-1);
    expect(compareSemver('v2.31.0', '2.31.0')).toBe(0);
    expect(compareSemver('2.31.1', '2.31.0')).toBe(1);
    expect(encodeBase64UrlNoPad(new Uint8Array([1, 2, 3])).length).toBeGreaterThan(0);
  });

  it('refuses to stage or apply OTA when manifest min_core_version is newer than portal server_core_version', async () => {
    const serverSeedEd = new Uint8Array(32).fill(11);
    const serverSeedMl = new Uint8Array(32).fill(13);
    const identity = await createPairedIdentity(serverSeedEd, serverSeedMl);
    const reports: Array<Record<string, unknown>> = [];
    let serverCoreVer = '2.53.0';

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/api/v1/device/ota/latest')) {
        const env = await makeSignedOtaEnvelope(serverSeedEd, serverSeedMl, {
          release_id: 'ota-web-240',
          channel: 'stable',
          version: '2.40.0',
          os_type: 'web',
          arch: 'noarch',
          binary_sha256: 'b'.repeat(64),
          size_bytes: 1024,
          download_path: '/api/v1/device/blobs/' + 'b'.repeat(64),
          min_core_version: '2.60.0',
          apply_policy: {
            mode: 'immediate',
            allow_download: true,
            allow_apply_now: true,
          },
        });
        return new Response(JSON.stringify(env), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-WhySignage-Core-Version': serverCoreVer,
          },
        });
      }
      if (input.includes('/api/v1/device/ota/report')) {
        const body = init?.body ? new TextDecoder().decode(init.body as Uint8Array) : '{}';
        reports.push(JSON.parse(body) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const onReload = vi.fn();
    const swUpdate = vi.fn(async () => undefined);
    const client = new WebDeviceClient({
      baseUrl: 'https://signage.local',
      identity,
      fetchImpl: fetchMock,
    });
    const controller = new WebPlayerOtaController({
      platform: 'web',
      currentVersion: '2.32.0',
      storage: new MemoryStorage(),
      getServiceWorkerRegistration: async () => ({
        waiting: { postMessage: vi.fn() },
        update: swUpdate,
      }),
      onReload,
    });

    // Portal is 2.53.0 < required 2.60.0 -> refuse update
    const blocked = await controller.checkForUpdates(client, { forceApply: true });
    expect(blocked.action).toBe('none');
    expect(blocked.reason).toBe('core_version_too_old');
    expect(swUpdate).not.toHaveBeenCalled();
    expect(onReload).not.toHaveBeenCalled();
    expect(reports[0]).toMatchObject({
      release_id: 'ota-web-240',
      state: 'deferred',
      error_message: 'core_version_too_old:requires_2.60.0',
    });

    // Portal upgrades to 2.60.0 -> update proceeds
    serverCoreVer = '2.60.0';
    const allowed = await controller.checkForUpdates(client, { forceApply: true });
    expect(allowed.action).toBe('applied');
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});
