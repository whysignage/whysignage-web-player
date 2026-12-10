import { detectDeviceCapabilities } from './core/capabilities';
import { OfflineMediaCache } from './core/cache';
import { MemorySequenceStore, type SequenceStore } from './core/crypto-pqc';
import {
  WebDeviceClient,
  compileManifestToZones,
  extractWayfinderBuildingId,
  type FetchLike,
  type ServerManifest,
} from './core/device-client';
import { WebPlayerOtaController } from './core/ota-updater';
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
import { WayfinderZoneRenderer, type WayfinderBuilding } from './renderer/wayfinder';
import { DiagnosticsOverlay } from './ui/diagnostics';
import {
  EcoBlackoutController,
  shouldApplyPowerControlForDevice,
} from './ui/eco-blackout';
import {
  detectWebPlayerLocale,
  normalizeWebPlayerLocale,
  type WebPlayerLocale,
} from './ui/i18n';
import { OnboardingOverlay } from './ui/onboarding';

const IDENTITY_STORAGE_KEY = 'whysignage_web_identity_v2';
const LAST_MANIFEST_STORAGE_KEY = 'whysignage_last_manifest_v2';

function selectAdapter(platform: string): PlatformAdapter {
  if (platform === 'tizen') return new TizenAdapter();
  if (platform === 'webos') return new WebOSAdapter();
  return new WebBrowserAdapter();
}

function loadStoredIdentity(): WebDeviceIdentity | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(IDENTITY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as WebDeviceIdentity) : null;
  } catch {
    return null;
  }
}

function saveIdentity(identity: WebDeviceIdentity): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(identity));
    }
  } catch {
    // Ignore quota failures
  }
}

function loadStoredManifest(): ServerManifest | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_MANIFEST_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ServerManifest) : null;
  } catch {
    return null;
  }
}

function saveManifest(manifest: ServerManifest): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_MANIFEST_STORAGE_KEY, JSON.stringify(manifest));
    }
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
  onManifestRefresh?: () => void;
  onOtaCheck?: (forceApply: boolean) => void;
}): boolean {
  const p = (
    opts.msgPayload && typeof opts.msgPayload === 'object'
      ? opts.msgPayload
      : {}
  ) as Record<string, unknown>;
  if (
    (opts.type === 'emergency_alert' || opts.type === 'emergency_override') &&
    p.mute_radio !== false
  ) {
    opts.audioLayer.muteForEmergency();
    opts.onManifestRefresh?.();
    return true;
  }
  if (opts.type === 'emergency_cleared') {
    opts.audioLayer.restoreAfterEmergency();
    opts.onManifestRefresh?.();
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
  if (
    opts.type === 'manifest_update' ||
    opts.type === 'manifest_updated' ||
    opts.type === 'wayfinder_updated' ||
    opts.type === 'ops_room_updated'
  ) {
    opts.onManifestRefresh?.();
    return true;
  }
  if (opts.type === 'command') {
    const action = typeof p.action === 'string' ? p.action.trim().toLowerCase() : '';
    if (action === 'check_ota') {
      opts.onOtaCheck?.(Boolean(p.force_immediate || p.force));
      return true;
    }
    if (action === 'apply_web_update') {
      opts.onOtaCheck?.(p.force !== false);
      return true;
    }
  }
  if (opts.type === 'ota_rollout_updated') {
    opts.onOtaCheck?.(false);
    return true;
  }
  return false;
}

export interface WebPlayerRuntimeOptions {
  root: HTMLElement | null;
  identity: WebDeviceIdentity;
  capabilities: ReturnType<typeof detectDeviceCapabilities>;
  cache: OfflineMediaCache;
  clock: SntpClock;
  videoPool: VideoPool;
  audioLayer: AudioLayerController;
  ecoBlackout: EcoBlackoutController;
  wayfinderRenderer?: WayfinderZoneRenderer;
  compositor?: MultizoneCompositor;
  fetchImpl?: FetchLike;
  sequenceStore?: SequenceStore;
  otaController?: WebPlayerOtaController;
  otaCheckIntervalMs?: number;
  refreshIntervalMs?: number;
  pollIntervalMs?: number;
  onStatus?: (message: string, identity: WebDeviceIdentity) => void;
  onWarning?: (code: TelemetryWarningCode) => void;
  onSessionStarted?: () => void;
}

export class WebPlayerRuntime {
  identity: WebDeviceIdentity;
  readonly compositor: MultizoneCompositor;
  readonly wayfinderRenderer: WayfinderZoneRenderer;
  private readonly opts: WebPlayerRuntimeOptions;
  private readonly fetchImpl: FetchLike;
  private readonly sequenceStore: SequenceStore;
  readonly otaController: WebPlayerOtaController;
  private deviceClient: WebDeviceClient | null = null;
  private transport: SignageTransport | null = null;
  private lastManifest: ServerManifest | null = null;
  private playlistOverrides: Record<string, string> = {};
  private extraWayfinderBuildings: Record<string, WayfinderBuilding> = {};
  private activeLocale: WebPlayerLocale;
  private syncInFlight = false;
  private syncQueued = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private otaTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: WebPlayerRuntimeOptions) {
    this.opts = opts;
    this.identity = opts.identity;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.sequenceStore = opts.sequenceStore ?? new MemorySequenceStore();
    this.otaController =
      opts.otaController ??
      new WebPlayerOtaController({
        platform: opts.capabilities.platform,
        isInEcoStandby: () => opts.ecoBlackout.getState().mode === 'blackout',
      });
    this.activeLocale = detectWebPlayerLocale();
    this.wayfinderRenderer = opts.wayfinderRenderer ?? new WayfinderZoneRenderer();
    this.compositor =
      opts.compositor ??
      new MultizoneCompositor({
        capabilities: opts.capabilities,
        cache: opts.cache,
        clock: opts.clock,
        videoPool: opts.videoPool,
        wayfinderRenderer: this.wayfinderRenderer,
        locale: this.activeLocale,
        onWarning: (code) => {
          opts.onWarning?.(code);
          this.transport?.reportWarning(code);
        },
        onSdkMessage: (zoneId, type, payload) => {
          void this.handleSdkMessage(zoneId, type, payload);
        },
      });
  }

  get currentManifest(): ServerManifest | null {
    return this.lastManifest;
  }

  get activeTransport(): SignageTransport | null {
    return this.transport;
  }

  private ensureDeviceClient(baseUrl: string): WebDeviceClient {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    if (!this.deviceClient || this.deviceClient.baseUrl !== cleanBase) {
      this.deviceClient = new WebDeviceClient({
        baseUrl: cleanBase,
        identity: this.identity,
        fetchImpl: this.fetchImpl,
        sequenceStore: this.sequenceStore,
        onIdentityUpdated: (next) => {
          this.identity = next;
          saveIdentity(next);
        },
      });
    } else {
      this.deviceClient.updateIdentity(this.identity);
    }
    return this.deviceClient;
  }

  async submitPairing(
    serverUrl: string,
    confirmationCode: string,
    serverId?: string,
  ): Promise<WebDeviceIdentity> {
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl) {
      throw new Error('Server URL required');
    }
    const resolvedServerId =
      serverId?.trim() || this.identity.serverId?.trim() || '';
    if (!resolvedServerId) {
      this.opts.onStatus?.('Server ID required', this.identity);
      throw new Error('Server ID required');
    }
    const payload = await buildPairRequestPayload({
      identity: this.identity,
      serverId: resolvedServerId,
      confirmationCode,
      capabilities: this.opts.capabilities,
    });
    const resp = await this.fetchImpl(`${cleanUrl}/api/v1/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const errMsg = `Pairing HTTP ${resp.status}`;
      this.opts.onStatus?.(errMsg, this.identity);
      throw new Error(errMsg);
    }
    const pairJson = (await resp.json()) as {
      device_id?: string;
      status?: string;
    };
    this.identity = {
      ...this.identity,
      deviceId: pairJson.device_id ?? this.identity.deviceId,
      serverId: resolvedServerId,
      serverUrl: cleanUrl,
      pairingState: 'pending_approval',
    };
    saveIdentity(this.identity);

    await this.pollPairingOnce();
    if (this.identity.pairingState === 'pending_approval' && !this.pollTimer) {
      const interval = this.opts.pollIntervalMs ?? 4000;
      this.pollTimer = setInterval(() => {
        void this.pollPairingOnce();
      }, interval);
    }
    return this.identity;
  }

  async pollPairingOnce(): Promise<WebDeviceIdentity> {
    if (!this.identity.serverUrl || !this.identity.deviceId) {
      return this.identity;
    }
    const client = this.ensureDeviceClient(this.identity.serverUrl);
    try {
      const updated = await client.pollPairStatus();
      this.identity = updated;
      saveIdentity(updated);
      if (updated.pairingState === 'approved') {
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        this.opts.onStatus?.('Approved · Syncing manifest...', updated);
        await this.startApprovedSession();
      } else if (updated.pairingState === 'revoked') {
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        this.opts.onStatus?.('Device revoked by administrator', updated);
      } else {
        this.opts.onStatus?.(
          updated.sas
            ? `Pending approval · SAS: ${updated.sas}`
            : 'Pending approval in Console...',
          updated,
        );
      }
    } catch (err) {
      this.opts.onStatus?.(
        `Waiting for approval (${err instanceof Error ? err.message : String(err)})`,
        this.identity,
      );
    }
    return this.identity;
  }

  async startApprovedSession(): Promise<void> {
    if (!this.identity.serverUrl || !this.identity.deviceId) {
      return;
    }
    const client = this.ensureDeviceClient(this.identity.serverUrl);
    this.opts.onSessionStarted?.();

    if (this.opts.root) {
      this.opts.root.style.position = 'relative';
      this.opts.root.style.width = '100%';
      this.opts.root.style.height = '100%';
      this.opts.root.style.overflow = 'hidden';
      this.opts.root.style.background = '#0B0F19';
    }

    const cached = loadStoredManifest();
    if (cached && !this.lastManifest) {
      this.lastManifest = cached;
      await this.renderManifest(cached);
    }

    if (!this.transport) {
      this.transport = new SignageTransport({
        wsUrl: () => client.buildAuthenticatedWsUrl(),
        capabilities: this.opts.capabilities,
        clock: this.opts.clock,
        onMessage: (type, msgPayload) => {
          dispatchTransportMessage({
            type,
            msgPayload,
            ownDeviceId: this.identity.deviceId,
            audioLayer: this.opts.audioLayer,
            ecoBlackout: this.opts.ecoBlackout,
            compositor: this.compositor,
            onManifestRefresh: () => {
              void this.syncAndRenderManifest();
            },
            onOtaCheck: (forceApply) => {
              void this.checkForOtaUpdates(forceApply);
            },
            onPlaylistSwitch: (p) => {
              const zid = typeof p.zone_id === 'string' ? p.zone_id : '';
              const pid = typeof p.playlist_id === 'string' ? p.playlist_id : '';
              if (zid && pid) {
                this.playlistOverrides[zid] = pid;
                if (this.lastManifest) {
                  void this.renderManifest(this.lastManifest);
                }
              }
            },
          });
        },
      });
      this.transport.connect();
    }

    await this.syncAndRenderManifest();
    void this.checkForOtaUpdates(false);

    if (!this.refreshTimer) {
      this.refreshTimer = setInterval(() => {
        void this.syncAndRenderManifest();
      }, this.opts.refreshIntervalMs ?? 60_000);
    }
    if (!this.otaTimer) {
      this.otaTimer = setInterval(() => {
        void this.checkForOtaUpdates(false);
      }, this.opts.otaCheckIntervalMs ?? 30 * 60_000);
    }
  }

  async checkForOtaUpdates(forceApply = false): Promise<void> {
    if (!this.identity.serverUrl || this.identity.pairingState !== 'approved') {
      return;
    }
    const client = this.ensureDeviceClient(this.identity.serverUrl);
    await this.otaController.checkForUpdates(client, { forceApply });
  }

  async syncAndRenderManifest(): Promise<ServerManifest | null> {
    if (!this.identity.serverUrl || this.identity.pairingState !== 'approved') {
      return null;
    }
    if (this.syncInFlight) {
      this.syncQueued = true;
      return this.lastManifest;
    }
    this.syncInFlight = true;
    try {
      const client = this.ensureDeviceClient(this.identity.serverUrl);
      const { manifest } = await client.fetchVerifiedManifest();
      this.lastManifest = manifest;
      saveManifest(manifest);

      if (manifest.locale) {
        this.activeLocale = normalizeWebPlayerLocale(manifest.locale);
      }

      await client.syncManifestAssets(manifest, this.opts.cache);
      await this.prefetchMissingWayfinderBuildings(client, manifest);
      await this.renderManifest(manifest);

      const firstStream =
        manifest.audio_layer?.enabled
          ? manifest.audio_layer.dayparting_schedules?.find((s) => s.source?.stream_url)?.source?.stream_url
          : undefined;
      if (firstStream) {
        await this.opts.audioLayer.start({
          streamUrl: firstStream,
          baseVolume: (manifest.audio_layer?.master_volume ?? 80) / 100,
          duckVolume: 0.2,
          spotPolicy: 'ducking',
        });
      }
      return manifest;
    } finally {
      this.syncInFlight = false;
      if (this.syncQueued) {
        this.syncQueued = false;
        void this.syncAndRenderManifest();
      }
    }
  }

  private async prefetchMissingWayfinderBuildings(
    client: WebDeviceClient,
    manifest: ServerManifest,
  ): Promise<void> {
    const known = new Set<string>([
      ...(manifest.wayfinder_buildings ?? []).map((b) => b.id),
      ...Object.keys(this.extraWayfinderBuildings),
    ]);
    const needed = new Set<string>();
    for (const pl of manifest.playlists ?? []) {
      for (const it of pl.items ?? []) {
        const bid =
          it.wayfinder_building_id?.trim() || extractWayfinderBuildingId(it.url);
        if (bid && !known.has(bid)) needed.add(bid);
      }
    }
    for (const z of manifest.template?.zones ?? []) {
      if (z.fixed_item) {
        const bid =
          z.fixed_item.wayfinder_building_id?.trim() ||
          extractWayfinderBuildingId(z.fixed_item.url);
        if (bid && !known.has(bid)) needed.add(bid);
      }
    }
    for (const bid of needed) {
      const bldg = await client.fetchWayfinderBuilding(bid);
      if (bldg) {
        this.extraWayfinderBuildings[bldg.id] = bldg;
      }
    }
  }

  private async renderManifest(manifest: ServerManifest): Promise<void> {
    const baseUrl = this.identity.serverUrl ?? '';
    const mergedBuildings: Record<string, WayfinderBuilding> = {
      ...this.extraWayfinderBuildings,
    };
    for (const b of manifest.wayfinder_buildings ?? []) {
      mergedBuildings[b.id] = b;
    }
    this.compositor.updateRuntimeOptions({
      wayfinderBuildingsById: mergedBuildings,
      serverBaseUrl: baseUrl,
      locale: this.activeLocale,
    });
    const zones = compileManifestToZones(manifest, {
      baseUrl,
      identity: this.identity,
      playlistOverrides: this.playlistOverrides,
      extraWayfinderBuildings: mergedBuildings,
    });
    await this.compositor.renderZones(this.opts.root, zones);
  }

  private async handleSdkMessage(
    zoneId: string,
    type: string,
    payload: unknown,
  ): Promise<void> {
    if (type !== 'whysignage:widget_event' && type !== 'whysignage:deeplink') {
      return;
    }
    const p = (
      payload && typeof payload === 'object' ? payload : {}
    ) as Record<string, unknown>;
    const rawUri = typeof p.url === 'string' ? p.url : typeof p.uri === 'string' ? p.uri : '';
    if (rawUri.startsWith('whysignage://locale/set')) {
      const parsed = new URL(rawUri);
      const loc = parsed.searchParams.get('lang') ?? parsed.searchParams.get('loc');
      if (loc) {
        this.activeLocale = normalizeWebPlayerLocale(loc);
        this.compositor.broadcastToIframes('whysignage:locale.changed', {
          locale: this.activeLocale,
          lang: this.activeLocale,
        });
        if (this.lastManifest) {
          await this.renderManifest(this.lastManifest);
        }
      }
      return;
    }
    if (rawUri.startsWith('whysignage://playlist/switch')) {
      const parsed = new URL(rawUri);
      const pid = parsed.searchParams.get('id') ?? '';
      const targetZone = parsed.searchParams.get('zone') || zoneId;
      if (pid && this.lastManifest) {
        this.playlistOverrides[targetZone] = pid;
        await this.renderManifest(this.lastManifest);
      }
      return;
    }
    const loc =
      typeof p.locale === 'string'
        ? p.locale
        : typeof p.lang === 'string'
          ? p.lang
          : typeof p.loc === 'string'
            ? p.loc
            : '';
    if (loc) {
      this.activeLocale = normalizeWebPlayerLocale(loc);
      this.compositor.broadcastToIframes('whysignage:locale.changed', {
        locale: this.activeLocale,
        lang: this.activeLocale,
      });
      if (this.lastManifest) {
        await this.renderManifest(this.lastManifest);
      }
      return;
    }
    const buildingId =
      typeof p.buildingId === 'string'
        ? p.buildingId
        : typeof p.building === 'string'
          ? p.building
          : '';
    if (buildingId && this.identity.serverUrl) {
      const client = this.ensureDeviceClient(this.identity.serverUrl);
      const building =
        this.extraWayfinderBuildings[buildingId] ??
        this.lastManifest?.wayfinder_buildings?.find((b) => b.id === buildingId) ??
        (await client.fetchWayfinderBuilding(buildingId));
      if (building) {
        this.extraWayfinderBuildings[building.id] = building;
        this.wayfinderRenderer.mount(this.opts.root, `wf-overlay-${zoneId}`, {
          building,
          buildingId: building.id,
          serverBaseUrl: this.identity.serverUrl,
          locale: this.activeLocale,
        });
      }
    }
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.otaTimer) {
      clearInterval(this.otaTimer);
      this.otaTimer = null;
    }
    this.transport?.close();
    this.transport = null;
    this.compositor.dispose();
  }
}

export async function bootstrapWebPlayer(root: HTMLElement): Promise<void> {
  const capabilities = detectDeviceCapabilities();
  const adapter = selectAdapter(capabilities.platform);
  await adapter.init();

  const clock = new SntpClock(5);
  const warnings = new Set<TelemetryWarningCode>();

  let runtime: WebPlayerRuntime;
  const cache = new OfflineMediaCache({
    onQuotaWarning: (code) => {
      warnings.add(code);
      runtime?.activeTransport?.reportWarning(code);
    },
    onTamperDetected: () => {
      warnings.add('TAMPER_DETECTED');
      runtime?.activeTransport?.reportWarning('TAMPER_DETECTED');
    },
  });
  await cache.initStorageQuota();

  const videoPool = new VideoPool({
    maxConcurrentVideos: capabilities.capabilities.max_concurrent_videos,
    onWarning: (code) => {
      warnings.add(code);
      runtime?.activeTransport?.reportWarning(code);
    },
  });

  const audioLayer = new AudioLayerController(capabilities);
  const diagnostics = new DiagnosticsOverlay();
  const ecoBlackout = new EcoBlackoutController();
  const scanEngine = new WebScanAndCheckEngine({
    onLookup: (res) => {
      runtime?.compositor.broadcastToIframes('whysignage:barcode_scanned', {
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

  let initialServerUrl = identity.serverUrl ?? '';
  let initialServerId = identity.serverId ?? '';
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const q = new URLSearchParams(window.location.search);
      initialServerUrl = q.get('server_url') || initialServerUrl;
      initialServerId = q.get('server_id') || initialServerId;
    }
  } catch {
    // Ignore invalid location access
  }

  const onboarding = new OnboardingOverlay(capabilities, {
    onSubmitPairing: async (serverUrl, code, serverId) => {
      await runtime.submitPairing(serverUrl, code, serverId);
    },
    onRetryAudioGesture: async () => {
      await audioLayer.retryAfterGesture();
    },
    onStartDemo: () => {
      onboarding.unmount();
      void runtime.compositor.renderZones(root, [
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
              url:
                'data:image/svg+xml;utf8,' +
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

  runtime = new WebPlayerRuntime({
    root,
    identity,
    capabilities,
    cache,
    clock,
    videoPool,
    audioLayer,
    ecoBlackout,
    onWarning: (code) => warnings.add(code),
    onStatus: (msg) => onboarding.setStatus(msg),
    onSessionStarted: () => onboarding.unmount(),
  });

  if (
    identity.pairingState === 'approved' &&
    identity.serverUrl &&
    identity.deviceId
  ) {
    await runtime.startApprovedSession();
  } else {
    onboarding.mount(root, {
      serverUrl: initialServerUrl,
      serverId: initialServerId,
      confirmationCode: '',
      statusMessage: `Ready (${capabilities.platform})`,
      identity,
      qrUri,
      needsAudioGesture: capabilities.capabilities.audio_autoplay_requires_gesture,
    });
    if (
      identity.pairingState === 'pending_approval' &&
      identity.serverUrl &&
      identity.deviceId
    ) {
      await runtime.pollPairingOnce();
    }
  }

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
          pairingState: runtime.identity.pairingState,
        },
        clock,
      );
    } else if (key === 'back' && diagnostics.isVisible) {
      diagnostics.hide();
    }
  });
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
  const rootEl = document.getElementById('app');
  if (rootEl) {
    void bootstrapWebPlayer(rootEl);
  }
}
