import { ed25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingOverlay } from '../src/ui/onboarding';
import {
  DOMAIN_MANIFEST_V2,
  DOMAIN_PAIRING_V2,
  AudioLayerController,
  IframeZoneRenderer,
  MemoryCacheBackend,
  MemorySequenceStore,
  MultizoneCompositor,
  OfflineMediaCache,
  PqcVerifyException,
  SntpClock,
  VideoPool,
  WayfinderZoneRenderer,
  WebPlayerRuntime,
  buildSignedDeviceUrl,
  compileManifestToZones,
  decodeBase64UrlStrict,
  detectDeviceCapabilities,
  dispatchTransportMessage,
  encodeBase64UrlNoPad,
  generateWebDeviceIdentity,
  keygenHybridFromSeeds,
  sha256HexLower,
  signDeviceRequest,
  signEnvelopeV2,
  verifySignedManifestEnvelope,
  type ServerManifest,
  type SignedManifestEnvelope,
} from '../src/index';
import { EcoBlackoutController } from '../src/ui/eco-blackout';

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function makeFakeDOM() {
  const makeEl = (tag: string): Record<string, unknown> => {
    const el: Record<string, unknown> = {
      tagName: tag.toLowerCase(),
      contentWindow: tag === 'iframe' ? { postMessage: vi.fn() } : undefined,
      children: [] as Record<string, unknown>[],
      parentNode: null as Record<string, unknown> | null,
      dataset: {} as Record<string, string>,
      style: {} as Record<string, string>,
      attributes: {} as Record<string, string>,
      onclick: null as (() => void) | null,
      textContent: '',
      src: '',
      alt: '',
      dir: '',
      set innerHTML(v: string) {
        if (v === '') (el.children as Record<string, unknown>[]).length = 0;
      },
      append: (...nodes: Record<string, unknown>[]) => {
        for (const n of nodes) (el.appendChild as (c: Record<string, unknown>) => void)(n);
      },
      appendChild: (node: Record<string, unknown>) => {
        node.parentNode = el;
        (el.children as Record<string, unknown>[]).push(node);
        return node;
      },
      removeChild: (node: Record<string, unknown>) => {
        el.children = (el.children as Record<string, unknown>[]).filter((c) => c !== node);
        node.parentNode = null;
        return node;
      },
      setAttribute: (k: string, v: string) => {
        (el.attributes as Record<string, string>)[k] = v;
      },
      getAttribute: (k: string) => (el.attributes as Record<string, string>)[k],
      addEventListener: vi.fn(),
    };
    return el;
  };
  return {
    makeEl,
    doc: {
      createElement: (tag: string) => makeEl(tag),
      createElementNS: (_ns: string, tag: string) => makeEl(tag),
    },
  };
}

async function createServerKeypair() {
  const edSeed = new Uint8Array(32).fill(7);
  const mlSeed = new Uint8Array(32).fill(9);
  return keygenHybridFromSeeds('srv-key-1', edSeed, mlSeed);
}

async function signManifestWithHybrid(
  manifest: ServerManifest,
  srvKp: Awaited<ReturnType<typeof createServerKeypair>>,
  seq = 1,
): Promise<SignedManifestEnvelope> {
  const rawBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const v2 = await signEnvelopeV2({
    ed25519Seed: srvKp.ed25519Seed,
    mldsa65Seed: srvKp.mldsa65Seed,
    keyId: srvKp.keyId,
    domainCtx: DOMAIN_MANIFEST_V2,
    sequenceNumber: seq,
    rawPayload: rawBytes,
  });
  const sigV1 = ed25519.sign(rawBytes, srvKp.ed25519Seed);
  return {
    manifest_bytes_b64: bytesToBase64(rawBytes),
    signature_b64: bytesToBase64(sigV1),
    server_public_key_b64: bytesToBase64(srvKp.ed25519PublicKey),
    envelope_v2: v2,
  };
}

describe('v2.46 Web Player Device Auth, Manifest Verification & Multizone Playback', () => {
  it('computes canonical Ed25519 device signatures and signs device subresource URLs', async () => {
    const id = await generateWebDeviceIdentity();
    id.deviceId = 'dev-web-1';
    const ts = 1_760_000_000;
    const body = new TextEncoder().encode('{"ok":true}');
    const sigB64 = signDeviceRequest(id.ed25519SeedB64u, 'post', '/api/v1/device/telemetry', ts, body);

    const expectedCanonical = `POST\n/api/v1/device/telemetry\n${ts}\n${sha256HexLower(body)}`;
    const verified = ed25519.verify(
      base64ToBytes(sigB64),
      new TextEncoder().encode(expectedCanonical),
      decodeBase64UrlStrict(id.ed25519PubB64u),
    );
    expect(verified).toBe(true);

    const signedUrl = new URL(
      buildSignedDeviceUrl(
        'https://cms.example.com/',
        '/api/v1/device/plugins/com.whysignage.voice/assets/widget/index.html?lang=ja',
        id,
        ts,
      ),
    );
    expect(signedUrl.searchParams.get('lang')).toBe('ja');
    expect(signedUrl.searchParams.get('device_id')).toBe('dev-web-1');
    expect(signedUrl.searchParams.get('ts')).toBe(String(ts));
    const urlSig = signedUrl.searchParams.get('sig') ?? '';
    const urlVerified = ed25519.verify(
      base64ToBytes(urlSig),
      new TextEncoder().encode(`GET\n${signedUrl.pathname}\n${ts}\n${sha256HexLower(new Uint8Array(0))}`),
      decodeBase64UrlStrict(id.ed25519PubB64u),
    );
    expect(urlVerified).toBe(true);
  });

  it('verifies PQC hybrid v2 manifests and blocks tampering, v1 downgrade, and replay', async () => {
    const srvKp = await createServerKeypair();
    const id = await generateWebDeviceIdentity();
    id.deviceId = 'dev-web-2';
    id.pinnedServerKeyId = srvKp.keyId;
    id.pinnedServerEd25519B64u = srvKp.publicBundle.ed25519_pub_b64u;
    id.pinnedServerMldsa65B64u = srvKp.publicBundle.mldsa65_pub_b64u;

    const manifest: ServerManifest = {
      version: 1,
      manifest_id: 'man-1',
      workspace_id: 'ws-1',
      device_id: 'dev-web-2',
      issued_at_utc: new Date().toISOString(),
      locale: 'it',
      template: { id: 'tpl-1', name: 'Main', width: 1920, height: 1080, zones: [] },
      playlists: [],
      assets: [],
    };
    const env = await signManifestWithHybrid(manifest, srvKp, 1);
    const seqStore = new MemorySequenceStore();

    const parsed = await verifySignedManifestEnvelope(env, id, { sequenceStore: seqStore });
    expect(parsed.manifest_id).toBe('man-1');

    // Replay with same sequence_number fails
    await expect(
      verifySignedManifestEnvelope(env, id, { sequenceStore: seqStore }),
    ).rejects.toThrow(PqcVerifyException);

    // Stripping envelope_v2 triggers anti-downgrade rejection
    const downgraded: SignedManifestEnvelope = {
      manifest_bytes_b64: env.manifest_bytes_b64,
      signature_b64: env.signature_b64,
      server_public_key_b64: env.server_public_key_b64,
    };
    await expect(
      verifySignedManifestEnvelope(downgraded, id, { sequenceStore: seqStore }),
    ).rejects.toMatchObject({ code: 'downgrade_rejected' });
  });

  it('compiles server manifests to normalized multizone layouts with signed plugin URLs, permissions, and overrides', async () => {
    const id = await generateWebDeviceIdentity();
    id.deviceId = 'dev-web-3';

    const manifest: ServerManifest = {
      version: 1,
      manifest_id: 'man-compile',
      workspace_id: 'ws-1',
      device_id: 'dev-web-3',
      issued_at_utc: new Date().toISOString(),
      template: {
        id: 'tpl-multi',
        name: '3-Zone Lobby',
        width: 1920,
        height: 1080,
        zones: [
          { id: 'z-media', name: 'Hero', x: 0, y: 0, w: 960, h: 1080, z_index: 1, playlist_id: 'pl-default' },
          {
            id: 'z-voice',
            name: 'Voice AI',
            x: 960,
            y: 0,
            w: 960,
            h: 540,
            z_index: 2,
            playlist_id: 'pl-voice',
            allowed_actions: ['ai.voice.local', 'wayfinder.open'],
          },
          { id: 'z-wf', name: 'Map', x: 960, y: 540, w: 960, h: 540, z_index: 3, playlist_id: 'pl-wf' },
        ],
      },
      playlists: [
        {
          id: 'pl-default',
          name: 'Default',
          items: [{ id: 'i1', media_id: 'm1', type: 'image', duration_ms: 8000, order: 0 }],
        },
        {
          id: 'pl-alt',
          name: 'Switch',
          items: [{ id: 'i2', media_id: 'm2', type: 'video', duration_ms: 12000, order: 0 }],
        },
        {
          id: 'pl-voice',
          name: 'Voice',
          items: [
            {
              id: 'i3',
              type: 'plugin',
              url: '/api/v1/device/plugins/com.whysignage.ai-voice-kiosk/assets/widget/index.html',
              duration_ms: 60000,
              order: 0,
            },
          ],
        },
        {
          id: 'pl-wf',
          name: 'Wayfinder',
          items: [
            {
              id: 'i4',
              type: 'wayfinder',
              wayfinder_building_id: 'bldg-hq',
              duration_ms: 60000,
              order: 0,
            },
          ],
        },
      ],
      assets: [
        { id: 'm1', filename: 'a.jpg', mime_type: 'image/jpeg', size_bytes: 10, duration_ms: 8000, sha256_hash: 'aa'.repeat(32), download_path: '/api/v1/device/blobs/' + 'aa'.repeat(32) },
        { id: 'm2', filename: 'b.mp4', mime_type: 'video/mp4', size_bytes: 20, duration_ms: 12000, sha256_hash: 'bb'.repeat(32), download_path: '/api/v1/device/blobs/' + 'bb'.repeat(32) },
      ],
      wayfinder_buildings: [
        {
          id: 'bldg-hq',
          name: 'HQ',
          floors: [{ id: 'f0', level: 0, label: 'PT', width_m: 60, height_m: 40 }],
          nodes: [{ id: 'kiosk', floor_id: 'f0', x: 5, y: 5, kind: 'kiosk', accessible: true }],
          edges: [],
          pois: [{ id: 'p1', node_id: 'kiosk', floor_id: 'f0', name: 'Reception' }],
        },
      ],
    };

    const compiled = compileManifestToZones(manifest, {
      baseUrl: 'https://cms.example.com',
      identity: id,
      playlistOverrides: { 'z-media': 'pl-alt' },
    });

    expect(compiled).toHaveLength(3);
    expect(compiled[0].w).toBeCloseTo(0.5);
    expect(compiled[0].items[0].type).toBe('video');
    expect(compiled[0].items[0].sha256).toBe('bb'.repeat(32));

    expect(compiled[1].items[0].type).toBe('plugin');
    expect(compiled[1].items[0].allowPermissions).toBe('microphone');
    expect(compiled[1].items[0].url).toContain('sig=');

    expect(compiled[2].items[0].type).toBe('wayfinder');
    expect(compiled[2].items[0].wayfinderBuilding?.id).toBe('bldg-hq');
  });

  it('WebPlayerRuntime pairs, verifies PQC manifest, caches SHA-256 blobs, renders Wayfinder + Plugin + Media, and refreshes on WS event', async () => {
    const fake = makeFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = fake.doc;
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });

    try {
      const srvKp = await createServerKeypair();
      const id = await generateWebDeviceIdentity();
      const assetBytes = new TextEncoder().encode('PNG_FAKE_MEDIA_BYTES');
      const assetSha = sha256HexLower(assetBytes);

      let manifestSeq = 1;
      const makeManifest = (heroDur: number): ServerManifest => ({
        version: 1,
        manifest_id: `man-${manifestSeq}`,
        workspace_id: 'ws-default',
        device_id: 'dev-paired-99',
        issued_at_utc: new Date().toISOString(),
        locale: 'it',
        template: {
          id: 'tpl-live',
          name: 'Live Lobby',
          width: 1,
          height: 1,
          zones: [
            { id: 'z-img', name: 'Banner', x: 0, y: 0, w: 0.5, h: 1, z_index: 1, playlist_id: 'pl-img' },
            {
              id: 'z-plg',
              name: 'Voice',
              x: 0.5,
              y: 0,
              w: 0.5,
              h: 0.5,
              z_index: 2,
              playlist_id: 'pl-plg',
              allowed_actions: ['ai.voice.local', 'ai.vision.anonymous'],
            },
            { id: 'z-wf', name: 'Map', x: 0.5, y: 0.5, w: 0.5, h: 0.5, z_index: 3, playlist_id: 'pl-wf' },
          ],
        },
        playlists: [
          { id: 'pl-img', name: 'Img', items: [{ id: 'it-img', media_id: 'a1', type: 'image', duration_ms: heroDur, order: 0 }] },
          {
            id: 'pl-plg',
            name: 'Plg',
            items: [{ id: 'it-plg', type: 'plugin', url: '/api/v1/device/plugins/com.whysignage.wordpress/assets/widget/index.html', duration_ms: 30000, order: 0 }],
          },
          { id: 'pl-wf', name: 'WF', items: [{ id: 'it-wf', type: 'wayfinder', wayfinder_building_id: 'bldg-main', duration_ms: 30000, order: 0 }] },
        ],
        assets: [
          {
            id: 'a1',
            filename: 'banner.png',
            mime_type: 'image/png',
            size_bytes: assetBytes.length,
            duration_ms: heroDur,
            sha256_hash: assetSha,
            download_path: `/api/v1/device/blobs/${assetSha}`,
          },
        ],
        wayfinder_buildings: [
          {
            id: 'bldg-main',
            name: 'Sede Centrale',
            floors: [{ id: 'f0', level: 0, label: 'PT', width_m: 60, height_m: 40 }],
            nodes: [{ id: 'k1', floor_id: 'f0', x: 10, y: 10, kind: 'kiosk', accessible: true }],
            edges: [],
            pois: [{ id: 'poi-1', node_id: 'k1', floor_id: 'f0', name: 'Hall' }],
          },
        ],
      });

      const fakeFetch = vi.fn(async (input: string) => {
        const u = new URL(input);
        if (u.pathname === '/api/v1/pair/request') {
          return new Response(
            JSON.stringify({ status: 'queued', device_id: 'dev-paired-99', poll_after_seconds: 5 }),
            { status: 202, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.pathname === '/api/v1/pair/status/dev-paired-99') {
          const pairingCertV2 = await signEnvelopeV2({
            ed25519Seed: srvKp.ed25519Seed,
            mldsa65Seed: srvKp.mldsa65Seed,
            keyId: srvKp.keyId,
            domainCtx: DOMAIN_PAIRING_V2,
            sequenceNumber: 1,
            rawPayload: new TextEncoder().encode(JSON.stringify({ device_id: 'dev-paired-99', status: 'approved' })),
          });
          return new Response(
            JSON.stringify({
              status: 'approved',
              device_id: 'dev-paired-99',
              server_public_key_b64: bytesToBase64(srvKp.ed25519PublicKey),
              server_pub_mldsa65_b64u: encodeBase64UrlNoPad(srvKp.mldsa65PublicKey),
              server_key_id: srvKp.keyId,
              pairing_cert_v2: pairingCertV2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.pathname === '/api/v1/device/manifest') {
          const env = await signManifestWithHybrid(makeManifest(manifestSeq === 1 ? 10_000 : 25_000), srvKp, manifestSeq++);
          return new Response(JSON.stringify(env), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.pathname === `/api/v1/device/blobs/${assetSha}`) {
          return new Response(assetBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response('not found', { status: 404 });
      });

      const caps = detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/126' });
      const cache = new OfflineMediaCache({ backend: new MemoryCacheBackend() });
      const clock = new SntpClock(5);
      const videoPool = new VideoPool({ maxConcurrentVideos: 1 });
      const audioLayer = new AudioLayerController(caps);
      const wayfinderRenderer = new WayfinderZoneRenderer();
      const iframeRenderer = new IframeZoneRenderer();
      const compositor = new MultizoneCompositor({
        capabilities: caps,
        cache,
        clock,
        videoPool,
        wayfinderRenderer,
        iframeRenderer,
      });
      const wfSpy = vi.spyOn(wayfinderRenderer, 'mount');
      const iframeSpy = vi.spyOn(iframeRenderer, 'mount');

      const root = fake.makeEl('div') as unknown as HTMLElement;
      const runtime = new WebPlayerRuntime({
        root,
        identity: id,
        capabilities: caps,
        cache,
        clock,
        videoPool,
        audioLayer,
        ecoBlackout: new EcoBlackoutController(),
        wayfinderRenderer,
        compositor,
        fetchImpl: fakeFetch,
      });

      await runtime.submitPairing('https://cms.example.com', '1234-5678', 'ws-srv');

      expect(runtime.identity.pairingState).toBe('approved');
      expect(runtime.currentManifest?.manifest_id).toBe('man-1');
      expect(await cache.has(assetSha)).toBe(true);
      expect(wfSpy).toHaveBeenCalledTimes(1);
      expect(iframeSpy).toHaveBeenCalledTimes(1);
      expect(iframeSpy.mock.calls[0][2].allowPermissions).toBe('microphone; camera');
      expect(iframeSpy.mock.calls[0][2].src).toContain('/api/v1/device/plugins/com.whysignage.wordpress/assets/widget/index.html');
      expect(iframeSpy.mock.calls[0][2].src).toContain('sig=');

      // WS manifest_update triggers a live re-fetch and render
      let refreshCalled = 0;
      const dispatched = dispatchTransportMessage({
        type: 'manifest_update',
        msgPayload: { reason: 'admin_publish' },
        audioLayer,
        ecoBlackout: new EcoBlackoutController(),
        onManifestRefresh: () => {
          refreshCalled++;
        },
      });
      expect(dispatched).toBe(true);
      expect(refreshCalled).toBe(1);

      await runtime.syncAndRenderManifest();
      expect(runtime.currentManifest?.manifest_id).toBe('man-2');

      runtime.dispose();
      const cold = new WebPlayerRuntime({
        root,
        identity: runtime.identity,
        capabilities: caps,
        cache,
        clock,
        videoPool,
        audioLayer,
        ecoBlackout: new EcoBlackoutController(),
        fetchImpl: async () => { throw new Error('offline'); },
        otaController: { checkForUpdates: async () => null } as never,
      });
      try {
        await cold.startApprovedSession();
        expect(cold.currentManifest?.manifest_id).toBe('man-2');
        expect(await cache.has(assetSha)).toBe(true);
      } finally {
        cold.dispose();
      }
    } finally {
      vi.unstubAllGlobals();
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('requires Server ID in both OnboardingOverlay and WebPlayerRuntime.submitPairing', async () => {
    const fake = makeFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      ...fake.doc,
      createElement: (tag: string) => ({
        ...fake.makeEl(tag),
        value: '',
        required: false,
        focus: vi.fn(),
        click: vi.fn(),
      }),
    };

    try {
      const caps = detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/126' });
      const submitMock = vi.fn(async () => {});
      const overlay = new OnboardingOverlay(caps, { onSubmitPairing: submitMock });
      const root = fake.makeEl('div') as unknown as HTMLElement;
      overlay.mount(root, {
        serverUrl: 'https://cms.example.com',
        serverId: '',
        confirmationCode: 'ABCD-1234',
        statusMessage: 'Ready',
        locale: 'it',
      });

      const walk = (n: Record<string, unknown>): Record<string, unknown>[] => [
        n,
        ...((n.children as Record<string, unknown>[]) ?? []).flatMap(walk),
      ];
      const nodes = walk(root as unknown as Record<string, unknown>);
      const pairBtn = nodes.find((n) => n.tagName === 'button');
      expect(pairBtn).toBeDefined();
      (pairBtn!.onclick as () => void)();
      expect(submitMock).not.toHaveBeenCalled();
      expect(nodes.some((n) => String(n.textContent).includes('ID Server'))).toBe(true);

      const id = await generateWebDeviceIdentity();
      const fetchMock = vi.fn();
      const runtime = new WebPlayerRuntime({
        root: null,
        identity: id,
        capabilities: caps,
        cache: new OfflineMediaCache({ backend: new MemoryCacheBackend() }),
        clock: new SntpClock(5),
        videoPool: new VideoPool({ maxConcurrentVideos: 1 }),
        audioLayer: new AudioLayerController(caps),
        ecoBlackout: new EcoBlackoutController(),
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      await expect(
        runtime.submitPairing('https://cms.example.com', 'ABCD-1234', '   '),
      ).rejects.toThrow('Server ID required');
      expect(fetchMock).not.toHaveBeenCalled();
      runtime.dispose();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('delegates default AI plugin iframe permissions without weakening explicit zone restrictions', async () => {
    const id = await generateWebDeviceIdentity();
    id.deviceId = 'dev-web-perms';

    const manifest: ServerManifest = {
      version: 1,
      manifest_id: 'man-perms',
      workspace_id: 'ws-1',
      device_id: 'dev-web-perms',
      issued_at_utc: new Date().toISOString(),
      template: {
        id: 'tpl-perms',
        name: 'Permissions Template',
        width: 1920,
        height: 1080,
        zones: [
          { id: 'z-voice-def', name: 'Voice Default', x: 0, y: 0, w: 0.5, h: 0.5, z_index: 1, playlist_id: 'pl-voice' },
          { id: 'z-aud-def', name: 'Audience Default', x: 0.5, y: 0, w: 0.5, h: 0.5, z_index: 2, playlist_id: 'pl-aud' },
          {
            id: 'z-voice-locked',
            name: 'Voice Locked',
            x: 0,
            y: 0.5,
            w: 0.5,
            h: 0.5,
            z_index: 3,
            playlist_id: 'pl-voice',
            allowed_actions: ['locale.set'],
          },
          { id: 'z-clock', name: 'Clock', x: 0.5, y: 0.5, w: 0.5, h: 0.5, z_index: 4, playlist_id: 'pl-clock' },
        ],
      },
      playlists: [
        {
          id: 'pl-voice',
          name: 'Voice',
          items: [{ id: 'i1', type: 'plugin', url: '/api/v1/device/plugins/com.whysignage.ai-voice-kiosk/assets/widget/index.html', duration_ms: 60_000, order: 0 }],
        },
        {
          id: 'pl-aud',
          name: 'Audience',
          items: [{ id: 'i2', type: 'plugin', url: '/api/v1/device/plugins/com.whysignage.ai-audience-counter/assets/widget/index.html', duration_ms: 60_000, order: 0 }],
        },
        {
          id: 'pl-clock',
          name: 'Clock',
          items: [
            { id: 'i3', type: 'plugin', url: '/api/v1/device/plugins/com.whysignage.clock/assets/widget/clock.html', duration_ms: 30_000, order: 0 },
            { id: 'i4', type: 'html5', url: 'https://external.example.com/embed.html', duration_ms: 30_000, order: 1 },
          ],
        },
      ],
      assets: [],
    };

    const compiled = compileManifestToZones(manifest, {
      baseUrl: 'https://cms.example.com',
      identity: id,
    });
    const byId = Object.fromEntries(compiled.map((z) => [z.zoneId, z]));
    expect(byId['z-voice-def'].items[0].allowPermissions).toBe('microphone');
    expect(byId['z-aud-def'].items[0].allowPermissions).toBe('camera');
    expect(byId['z-voice-locked'].items[0].allowPermissions).toBeUndefined();
    expect(byId['z-clock'].items[0].allowPermissions).toBeUndefined();
    expect(byId['z-clock'].items[1].allowPermissions).toBeUndefined();
  });

  it('requires a secure random provider for new pairing', async () => {
    vi.stubGlobal('crypto', undefined);
    try {
      await expect(generateWebDeviceIdentity()).rejects.toThrow('Secure random number generation is required');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves a placeholder while verified managed media is unavailable, then shows the cached copy', async () => {
    const fake = makeFakeDOM();
    vi.stubGlobal('document', fake.doc);
    const caps = detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/126' });
    const cache = new OfflineMediaCache({ backend: new MemoryCacheBackend() });
    const compositor = new MultizoneCompositor({
      capabilities: caps, cache, clock: new SntpClock(5), videoPool: new VideoPool({ maxConcurrentVideos: 1 }),
    });
    try {
      const fixture = new Uint8Array([1, 2, 3]);
      const digest = sha256HexLower(fixture);
      const root = fake.makeEl('div') as unknown as HTMLElement;
      const zone = {
        zoneId: 'image', x: 0, y: 0, w: 1, h: 1, zIndex: 1,
        items: [{ type: 'image' as const, assetId: 'fixture', url: 'https://cms.example.com/image.png',
          sha256: digest, mimeType: 'image/png', durationMs: 2000 }],
      };
      await compositor.renderZones(root, [zone]);
      expect(root.children[0].textContent).toBe('Verified media unavailable');
      expect(root.children[0].children).toHaveLength(0);
      await cache.putVerifiedBlob(digest, fixture);
      await compositor.renderZones(root, [zone]);
      expect(root.children[0].children[0]).toHaveProperty('src', expect.stringMatching(/^blob:/));
    } finally {
      compositor.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('IframeZoneRenderer sets sandbox/allow attributes and filters untrusted postMessage origins and types', () => {
    const fake = makeFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    const origWin = (globalThis as { window?: unknown }).window;
    let messageHandler: ((ev: MessageEvent) => void) | null = null;
    (globalThis as { document?: unknown }).document = fake.doc;
    (globalThis as { window?: unknown }).window = {
      location: { origin: 'https://player.example.com' },
      addEventListener: (_type: string, fn: (ev: MessageEvent) => void) => {
        messageHandler = fn;
      },
      removeEventListener: vi.fn(),
    };

    try {
      const received: Array<{ type: string; payload: unknown }> = [];
      const renderer = new IframeZoneRenderer();
      const container = fake.makeEl('div') as unknown as HTMLElement;
      const iframe = renderer.mount(container, 'z-ai', {
        src: 'https://cms.example.com/api/v1/device/plugins/com.whysignage.ai-voice-kiosk/assets/widget/index.html',
        allowedOrigin: 'https://cms.example.com',
        allowPermissions: 'microphone',
        onSdkMessage: (type, payload) => received.push({ type, payload }),
      });

      expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(iframe.getAttribute('allow')).toBe('microphone');
      expect(messageHandler).not.toBeNull();

      // Untrusted origin -> ignored
      messageHandler!({ origin: 'https://other.example.com', source: iframe.contentWindow, data: { type: 'whysignage:ready', payload: {} } } as MessageEvent);
      // Disallowed message type -> ignored
      messageHandler!({ origin: 'https://cms.example.com', source: iframe.contentWindow, data: { type: 'arbitrary:exec', payload: {} } } as MessageEvent);
      // Trusted origin + allowlisted SDK message -> accepted
      messageHandler!({ origin: 'https://cms.example.com', source: iframe.contentWindow, data: { type: 'whysignage:deeplink', payload: { url: 'whysignage://locale/set?lang=it' } } } as MessageEvent);

      expect(received).toEqual([
        { type: 'whysignage:deeplink', payload: { url: 'whysignage://locale/set?lang=it' } },
      ]);
      const isolated = renderer.mount(null, 'z-local', {
        src: 'https://player.example.com/widget.html',
        allowedOrigin: 'https://player.example.com',
        allowPermissions: 'microphone',
      });
      expect(isolated.getAttribute('sandbox')).toBe('allow-scripts');
      expect(isolated.getAttribute('allow')).toBeUndefined();
      renderer.disposeAll();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
      (globalThis as { window?: unknown }).window = origWin;
    }
  });
});
