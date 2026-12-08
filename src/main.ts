import { detectDeviceCapabilities } from './core/capabilities';
import { OfflineMediaCache } from './core/cache';
import {
  buildPairRequestPayload,
  buildWebPairingQrUri,
  generateWebDeviceIdentity,
  type WebDeviceIdentity,
} from './core/pairing';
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
import { EcoBlackoutController } from './ui/eco-blackout';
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
          const p = (msgPayload && typeof msgPayload === 'object' ? msgPayload : {}) as Record<string, unknown>;
          if (type === 'emergency_alert' && p.mute_radio !== false) {
            audioLayer.muteForEmergency();
          } else if (type === 'emergency_cleared') {
            audioLayer.restoreAfterEmergency();
          } else if (type === 'power_control' || type === 'dim_level') {
            ecoBlackout.applyPowerControl({
              action: typeof p.action === 'string' ? p.action : type === 'dim_level' ? 'dim' : 'dim',
              brightness_pct: typeof p.brightness_pct === 'number' ? p.brightness_pct : undefined,
              protocol: typeof p.protocol === 'string' ? p.protocol : undefined,
            });
          }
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
