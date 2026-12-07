import { describe, expect, it, vi } from 'vitest';
import {
  AudioLayerController,
  detectDeviceCapabilities,
  MemoryCacheBackend,
  MultizoneCompositor,
  OfflineMediaCache,
  sha256HexLower,
  SntpClock,
  computeDeterministicPosition,
  TamperDetectedError,
  TizenAdapter,
  VideoPool,
  WebOSAdapter,
  buildPairRequestPayload,
  buildWebPairingQrUri,
  generateWebDeviceIdentity,
  type TelemetryWarningCode,
} from '../src/index';

describe('Smart TV & Universal Web Player', () => {
  it('detects Samsung Tizen SSSP, LG webOS Signage, and Desktop Browser capabilities accurately', () => {
    const tizen = detectDeviceCapabilities({
      userAgent: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5)',
      hasTizenGlobal: true,
      hasTizenSssp: true,
    });
    expect(tizen.platform).toBe('tizen');
    expect(tizen.runtime_engine).toBe('chromium_69');
    expect(tizen.capabilities.max_concurrent_videos).toBe(1);
    expect(tizen.capabilities.rtsp_native).toBe(false);
    expect(tizen.capabilities.hdmi_cec).toBe(true);
    expect(tizen.capabilities.pqc_hybrid_v2).toBe(true);
    expect(tizen.capabilities.audio_icy_timeshift).toBe(false);
    expect(tizen.capabilities.remote_dpad).toBe(true);

    const webosConsumer = detectDeviceCapabilities({
      userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)',
      hasWebOSGlobal: true,
      hasWebOSSignage: false,
    });
    expect(webosConsumer.platform).toBe('webos');
    expect(webosConsumer.runtime_engine).toBe('webkit_webos');
    expect(webosConsumer.capabilities.max_concurrent_videos).toBe(1);
    expect(webosConsumer.capabilities.hdmi_cec).toBe(false);
    expect(webosConsumer.capabilities.auto_boot_supported).toBe(false);

    const browser = detectDeviceCapabilities({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      hasTizenGlobal: false,
      hasWebOSGlobal: false,
      touchPoints: 0,
    });
    expect(browser.platform).toBe('web_browser');
    expect(browser.runtime_engine).toBe('modern_browser');
    expect(browser.capabilities.max_concurrent_videos).toBe(2);
    expect(browser.capabilities.hdmi_cec).toBe(false);
    expect(browser.capabilities.audio_autoplay_requires_gesture).toBe(true);
  });

  it('generates PQC hybrid web device identity and pair request with device_capabilities (no Node Buffer)', async () => {
    const caps = detectDeviceCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/126',
      hasTizenGlobal: false,
      hasWebOSGlobal: false,
    });
    const identity = await generateWebDeviceIdentity();
    const qrUri = await buildWebPairingQrUri(identity);
    expect(qrUri.startsWith('whysignage://pair/v2?')).toBe(true);

    const payload = await buildPairRequestPayload({
      identity,
      serverId: 'srv-1',
      confirmationCode: 'ABCD-1234',
      capabilities: caps,
    });
    expect(payload.crypto_profile).toBe('hybrid-ed25519-mldsa65-v2');
    expect(payload.device_capabilities).toEqual(caps);
  });

  it('enforces Pre-Playback SHA-256 Gate, deletes tampered blob, and fires TAMPER_DETECTED', async () => {
    const backend = new MemoryCacheBackend();
    const tamperEvents: string[] = [];
    const cache = new OfflineMediaCache({
      backend,
      quotaBytes: 4096,
      onTamperDetected: (ev) => {
        tamperEvents.push(ev.assetId);
      },
    });

    const original = new Uint8Array([10, 20, 30, 40, 50]);
    const expectedHash = sha256HexLower(original);
    await cache.putVerifiedBlob(expectedHash, original);

    const okBytes = await cache.verifyForPlayback('asset-1', expectedHash);
    expect(okBytes).toEqual(original);

    // Mutate stored blob to simulate storage corruption/tampering
    await backend.put(expectedHash, new Uint8Array([99, 20, 30, 40, 50]));

    await expect(cache.verifyForPlayback('asset-1', expectedHash)).rejects.toThrow(
      TamperDetectedError,
    );
    expect(tamperEvents).toEqual(['asset-1']);
    expect(await backend.get(expectedHash)).toBeNull();
  });

  it('computes 5-sample median SNTP offset and deterministic playlist alignment', () => {
    const clock = new SntpClock(5);
    // Record 5 samples where server is consistently +100ms ahead (with 1 outlier +900ms)
    for (const delta of [100, 102, 98, 900, 100]) {
      clock.recordSample({
        t1ClientSendMs: 1000,
        t2ServerRecvMs: 1000 + delta + 10,
        t3ServerSendMs: 1000 + delta + 10,
        t4ClientRecvMs: 1020,
      });
    }
    expect(clock.offsetMs).toBe(100);

    const pos = computeDeterministicPosition(25_000, 0, [10_000, 10_000, 10_000]);
    expect(pos).toEqual({ itemIndex: 2, offsetMs: 5000, cycleDurationMs: 30_000 });
  });

  it('bounds VideoPool to max_concurrent_videos, cleans up elements cleanly, and falls back to poster', () => {
    const warnings: TelemetryWarningCode[] = [];
    const pausedCalls: number[] = [];
    const loadCalls: number[] = [];
    const removedAttrs: string[] = [];

    const makeMockVideo = () =>
      ({
        autoplay: false,
        playsInline: false,
        muted: false,
        loop: false,
        src: '',
        currentTime: 0,
        style: {},
        error: null,
        parentNode: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        play: vi.fn().mockResolvedValue(undefined),
        pause: () => pausedCalls.push(1),
        load: () => loadCalls.push(1),
        removeAttribute: (name: string) => removedAttrs.push(name),
      }) as unknown as HTMLVideoElement;

    const makeMockImg = () =>
      ({
        src: '',
        alt: '',
        style: {},
        parentNode: null,
      }) as unknown as HTMLImageElement;

    const pool = new VideoPool({
      maxConcurrentVideos: 1,
      onWarning: (code) => warnings.push(code),
      createVideoElement: makeMockVideo,
      createImageElement: makeMockImg,
    });

    const first = pool.mount(null, { zoneId: 'z1', src: 'https://cdn/v1.mp4' });
    const second = pool.mount(null, {
      zoneId: 'z2',
      src: 'https://cdn/v2.mp4',
      fallbackPosterUrl: 'https://cdn/poster.jpg',
    });

    expect(first.mode).toBe('video');
    expect(second.mode).toBe('poster_fallback');
    expect(pool.activeDecoderCount).toBe(1);
    expect(warnings).toContain('DECODER_LIMIT_FALLBACK');

    pool.disposeAll();
    expect(pool.activeDecoderCount).toBe(0);
    expect(pausedCalls.length).toBe(1);
    expect(loadCalls.length).toBe(1);
    expect(removedAttrs).toEqual(['src']);
  });

  it('downgrades AudioLayer icy_boundary_timeshift to ducking and exposes autoplay gesture recovery', async () => {
    const caps = detectDeviceCapabilities({
      userAgent: 'Chrome/126',
      autoplayRequiresGesture: true,
    });
    let allowPlay = false;
    const mockAudio = {
      src: '',
      volume: 1,
      paused: true,
      play: vi.fn(async () => {
        if (!allowPlay) throw new Error('NotAllowedError');
        mockAudio.paused = false;
      }),
      pause: vi.fn(() => {
        mockAudio.paused = true;
      }),
    };

    const audio = new AudioLayerController(caps, () => mockAudio);
    await audio.start({
      streamUrl: 'https://radio.example.com/stream',
      baseVolume: 0.8,
      duckVolume: 0.2,
      spotPolicy: 'icy_boundary_timeshift',
    });

    expect(audio.effectivePolicy).toBe('ducking');
    expect(audio.needsGesture).toBe(true);

    allowPlay = true;
    expect(await audio.retryAfterGesture()).toBe(true);
    expect(audio.needsGesture).toBe(false);

    audio.beginSpotBreak();
    expect(audio.currentVolume).toBe(0.2);
    audio.endSpotBreak();
    expect(audio.currentVolume).toBe(0.8);
  });

  it('handles RTSP zones with UNSUPPORTED_RTSP warning in MultizoneCompositor', async () => {
    const caps = detectDeviceCapabilities({ hasTizenGlobal: true });
    const warnings: TelemetryWarningCode[] = [];
    const compositor = new MultizoneCompositor({
      capabilities: caps,
      cache: new OfflineMediaCache({ backend: new MemoryCacheBackend() }),
      clock: new SntpClock(5),
      videoPool: new VideoPool({ maxConcurrentVideos: 1 }),
      onWarning: (code) => warnings.push(code),
    });

    // Shim minimal Image creation since Vitest runs in Node by default
    const origDoc = globalThis.document;
    (globalThis as Record<string, unknown>).document = {
      createElement: () => ({ style: {}, dataset: {}, appendChild: vi.fn() }),
    };
    try {
      await compositor.renderZones(null, [
        {
          zoneId: 'cam-zone',
          x: 0,
          y: 0,
          w: 0.5,
          h: 0.5,
          zIndex: 1,
          items: [
            {
              assetId: 'rtsp-cam',
              type: 'rtsp',
              url: 'rtsp://192.168.1.50:554/stream1',
              durationMs: 10_000,
              fallbackPosterUrl: 'https://cdn/cam-offline.png',
            },
          ],
        },
      ]);
      expect(warnings).toContain('UNSUPPORTED_RTSP');
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  it('maps Tizen 10009 and webOS 461 remote Back keys accurately', async () => {
    const tizen = new TizenAdapter({
      webapis: { productinfo: { getRealModel: () => 'QM55R', isSsspSignage: () => true } },
    });
    expect(tizen.mapKeyEvent({ keyCode: 10009 })).toBe('back');
    expect(tizen.mapKeyEvent({ keyCode: 457 })).toBe('info');
    expect((await tizen.getDeviceInfo()).isProSignage).toBe(true);

    const webos = new WebOSAdapter({
      PalmSystem: {},
      webOS: {
        deviceInfo: (cb) => cb({ modelName: '55UH5J', version: '6.0', sdkVersion: '6.0' }),
      },
    });
    expect(webos.mapKeyEvent({ keyCode: 461 })).toBe('back');
    expect((await webos.getDeviceInfo()).model).toBe('55UH5J');
  });
});
