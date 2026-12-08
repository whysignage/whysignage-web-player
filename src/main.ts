import { detectDeviceCapabilities } from './core/capabilities';
import { OfflineMediaCache } from './core/cache';
import {
  buildPairRequestPayload,
  buildWebPairingQrUri,
  generateWebDeviceIdentity,
  type WebDeviceIdentity,
} from './core/pairing';
import { WebScanAndCheckEngine } from './core/scan-and-check';
import { SntpClock } from './core/sync';
import { SignageTransport, type TelemetryWarningCode } from './core/transport';
import type { PlatformAdapter } from './platform/adapter';
import { TizenAdapter } from './platform/tizen';
import { WebBrowserAdapter } from './platform/web-browser';
import { WebOSAdapter } from './platform/webos';
import { AudioLayerController } from './renderer/audio-layer';
import { MultizoneCompositor } from './renderer/multizone';
import { VideoPool } from './renderer/video-pool';
import { DiagnosticsOverlay } from './ui/diagnostics';
import {
  EcoBlackoutController,
  shouldApplyPowerControlForDevice,
} from './ui/eco-blackout';
import { OnboardingOverlay } from './ui/onboarding';

const IDENTITY_STORAGE_KEY = 'whysignage_web_identity_v2';

function selectAdapter(platform: string): PlatformAdapter {
  if (platform === 'tizen') return new TizenAdapter();
  if (platform === 'webos') return new WebOSAdapter();
  return new WebBrowserAdapter();
}

function loadStoredIdentity(): WebDeviceIdentity | null {
  try {
    const raw = localStorage.getItem(IDENTITY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as WebDeviceIdentity) : null;
  } catch {
    return null;
  }
}

function saveIdentity(identity: WebDeviceIdentity): void {
  try {
    localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore quota failures
  }
}

export function dispatchTransportMessage(opts: {
  type: string;
  msgPayload: unknown;
  ownDeviceId?: string;
  audioLayer: AudioLayerController;
  ecoBlackout: EcoBlackoutController;
  compositor?: MultizoneCompositor;
  onPlaylistSwitch?: (payload: Record<string, unknown>) => void;
}): boolean {
  const p = (
    opts.msgPayload && typeof opts.msgPayload === 'object'
      ? opts.msgPayload
      : {}
  ) as Record<string, unknown>;
  if (opts.type === 'emergency_alert' && p.mute_radio !== false) {
    opts.audioLayer.muteForEmergency();
    return true;
  }
  if (opts.type === 'emergency_cleared') {
    opts.audioLayer.restoreAfterEmergency();
    return true;
  }
  if (opts.type === 'power_control' || opts.type === 'dim_level') {
    if (!shouldApplyPowerControlForDevice(p.device_id, opts.ownDeviceId)) {
      return false;
    }
    const state = opts.ecoBlackout.applyPowerControl({
      device_id: typeof p.device_id === 'string' ? p.device_id : undefined,
      action: typeof p.action === 'string' ? p.action : 'dim',
      brightness_pct:
        typeof p.brightness_pct === 'number' ? p.brightness_pct : undefined,
      protocol: typeof p.protocol === 'string' ? p.protocol : undefined,
    });
    opts.compositor?.broadcastToIframes('whysignage:eco_power_state', state);
    return true;
  }
  if (opts.type === 'playlist_switch') {
    opts.onPlaylistSwitch?.(p);
    opts.compositor?.broadcastToIframes('whysignage:playlist_switch', p);
    return true;
  }
  return false;
}

export async function bootstrapWebPlayer(root: HTMLElement): Promise<void> {
  const capabilities = detectDeviceCapabilities();
  const adapter = selectAdapter(capabilities.platform);
  await adapter.init();

  const clock = new SntpClock(5);
  const warnings = new Set<TelemetryWarningCode>();
  let transport: SignageTransport | null = null;

  const cache = new OfflineMediaCache({
    onQuotaWarning: (code) => {
      warnings.add(code);
      transport?.reportWarning(code);
    },
    onTamperDetected: () => {
      warnings.add('TAMPER_DETECTED');
      transport?.reportWarning('TAMPER_DETECTED');
    },
  });
  await cache.initStorageQuota();

  const videoPool = new VideoPool({
    maxConcurrentVideos: capabilities.capabilities.max_concurrent_videos,
    onWarning: (code) => {
      warnings.add(code);
      transport?.reportWarning(code);
    },
  });

  const audioLayer = new AudioLayerController(capabilities);
  const compositor = new MultizoneCompositor({
    capabilities,
    cache,
    clock,
    videoPool,
    onWarning: (code) => {
      warnings.add(code);
      transport?.reportWarning(code);
    },
  });

  const diagnostics = new DiagnosticsOverlay();
  const ecoBlackout = new EcoBlackoutController();
  const scanEngine = new WebScanAndCheckEngine({
    onLookup: (res) => {
      compositor.broadcastToIframes('whysignage:barcode_scanned', {
        barcode: res.barcode,
        found: res.found,
        product: res.product,
        latency_ms: res.latencyMs,
      });
    },
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev && typeof ev.key === 'string') {
        scanEngine.handleKeyEvent(ev.key);
      }
    });
  }

  let identity = loadStoredIdentity();
  if (!identity) {
    identity = await generateWebDeviceIdentity();
    saveIdentity(identity);
  }
  const qrUri = await buildWebPairingQrUri(identity);

  const onboarding = new OnboardingOverlay(capabilities, {
    onSubmitPairing: async (serverUrl, code) => {
      if (!serverUrl || !identity) return;
      const baseUrl = serverUrl.replace(/\/+$/, '');
      const payload = await buildPairRequestPayload({
        identity,
        serverId: 'default',
        confirmationCode: code,
        capabilities,
      });
      await fetch(`${baseUrl}/api/v1/pair/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const wsProto = baseUrl.startsWith('https') ? 'wss' : 'ws';
      const wsHost = baseUrl.replace(/^https?:\/\//, '');
      transport = new SignageTransport({
        wsUrl: `${wsProto}://${wsHost}/api/v1/ws/device`,
        capabilities,
        clock,
        onMessage: (type, msgPayload) => {
          dispatchTransportMessage({
            type,
            msgPayload,
            ownDeviceId: identity?.deviceId,
            audioLayer,
            ecoBlackout,
            compositor,
          });
        },
      });
      transport.connect();
    },
    onRetryAudioGesture: async () => {
      await audioLayer.retryAfterGesture();
    },
    onStartDemo: () => {
      onboarding.unmount();
      void compositor.renderZones(root, [
        {
          zoneId: 'demo-main',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          zIndex: 1,
          items: [
            {
              assetId: 'demo-card',
              type: 'image',
              url: 'data:image/svg+xml;utf8,' +
                encodeURIComponent(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#0B0F19"/><text x="960" y="520" text-anchor="middle" fill="#F8FAFC" font-family="sans-serif" font-size="64">WhySignage Smart TV &amp; Web Player</text><text x="960" y="600" text-anchor="middle" fill="#60A5FA" font-family="sans-serif" font-size="32">Offline Demo Mode · PQC Hybrid v2 Ready</text></svg>',
                ),
              durationMs: 15000,
            },
          ],
        },
      ]);
    },
  });

  onboarding.mount(root, {
    serverUrl: identity.serverUrl ?? '',
    confirmationCode: '',
    statusMessage: `Ready (${capabilities.platform})`,
    identity,
    qrUri,
    needsAudioGesture: capabilities.capabilities.audio_autoplay_requires_gesture,
  });

  adapter.registerRemoteKeys((key) => {
    if (key === 'up' || key === 'left') onboarding.moveFocus(-1);
    else if (key === 'down' || key === 'right') onboarding.moveFocus(1);
    else if (key === 'enter') onboarding.activateFocused();
    else if (key === 'info') {
      diagnostics.toggle(
        root,
        {
          capabilities,
          clockOffsetMs: clock.offsetMs,
          cachedBytes: cache.totalCachedBytes,
          activeDecoders: videoPool.activeDecoderCount,
          warnings: [...warnings],
          pairingState: identity?.pairingState ?? 'unpaired',
        },
        clock,
      );
    } else if (key === 'back' && diagnostics.isVisible) {
      diagnostics.hide();
    }
  });
}

if (typeof document !== 'undefined') {
  const rootEl = document.getElementById('app');
  if (rootEl) {
    void bootstrapWebPlayer(rootEl);
  }
}
