import type { DeviceCapabilitiesEnvelope } from '../core/capabilities';
import { TamperDetectedError, type OfflineMediaCache } from '../core/cache';
import { SntpClock, computeDeterministicPosition } from '../core/sync';
import type { TelemetryWarningCode } from '../core/transport';
import { ImageZoneRenderer } from './image';
import { mountMatchday, type MatchdayReadClient } from './matchday';
import { IframeZoneRenderer } from './iframe';
import { VideoPool } from './video-pool';
import { WayfinderZoneRenderer, type WayfinderBuilding } from './wayfinder';
import type { WebPlayerLocale } from '../ui/i18n';

export type ZoneMediaType =
  | 'image'
  | 'video'
  | 'hls'
  | 'rtsp'
  | 'html5'
  | 'plugin'
  | 'wayfinder';

export interface ZonePlaylistItem {
  assetId: string;
  type: ZoneMediaType;
  url: string;
  sha256?: string;
  mimeType?: string;
  durationMs: number;
  infinite?: boolean;
  fallbackPosterUrl?: string;
  wayfinderBuildingId?: string;
  wayfinderBuilding?: WayfinderBuilding;
  allowPermissions?: string;
  matchdayID?: string;
}

export interface ZoneLayoutSpec {
  zoneId: string;
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  w: number; // 0..1 normalized
  h: number; // 0..1 normalized
  zIndex: number;
  rotation?: 0 | 90 | 180 | 270;
  epochAnchorMs?: number;
  items: ZonePlaylistItem[];
}

export interface MultizoneOptions {
  capabilities: DeviceCapabilitiesEnvelope;
  cache: OfflineMediaCache;
  clock: SntpClock;
  videoPool: VideoPool;
  imageRenderer?: ImageZoneRenderer;
  iframeRenderer?: IframeZoneRenderer;
  wayfinderRenderer?: WayfinderZoneRenderer;
  wayfinderBuildingsById?: Record<string, WayfinderBuilding>;
  serverBaseUrl?: string;
  locale?: WebPlayerLocale;
  matchdayClient?: () => MatchdayReadClient | null;
  onWarning?: (code: TelemetryWarningCode, detail?: string) => void;
  onSdkMessage?: (zoneId: string, type: string, payload: unknown) => void;
}

export function isRtspSource(item: Pick<ZonePlaylistItem, 'type' | 'url'>): boolean {
  return item.type === 'rtsp' || /^rtsps?:\/\//i.test(item.url.trim());
}

/**
 * Multi-zone compositor supporting arbitrary `z_index` layers, rotation,
 * Pre-Playback SHA-256 cache resolution, deterministic NTP-synchronized playlist
 * selection, and automatic RTSP -> poster fallback with `UNSUPPORTED_RTSP`.
 */
export class MultizoneCompositor {
  private readonly imageRenderer: ImageZoneRenderer;
  private readonly iframeRenderer: IframeZoneRenderer;
  private readonly wayfinderRenderer: WayfinderZoneRenderer;
  private readonly zoneContainers = new Map<string, HTMLElement>();
  private renderEpoch = 0;
  private readonly matchdayZones = new Map<string, () => void>();
  private readonly zoneTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly opts: MultizoneOptions) {
    this.imageRenderer = opts.imageRenderer ?? new ImageZoneRenderer();
    this.iframeRenderer = opts.iframeRenderer ?? new IframeZoneRenderer();
    this.wayfinderRenderer = opts.wayfinderRenderer ?? new WayfinderZoneRenderer();
  }

  updateRuntimeOptions(partial: {
    wayfinderBuildingsById?: Record<string, WayfinderBuilding>;
    serverBaseUrl?: string;
    locale?: WebPlayerLocale;
  }): void {
    if (partial.wayfinderBuildingsById !== undefined) {
      this.opts.wayfinderBuildingsById = partial.wayfinderBuildingsById;
    }
    if (partial.serverBaseUrl !== undefined) {
      this.opts.serverBaseUrl = partial.serverBaseUrl;
    }
    if (partial.locale !== undefined) {
      this.opts.locale = partial.locale;
    }
  }

  async renderZones(root: HTMLElement | null, zones: ZoneLayoutSpec[]): Promise<void> {
    this.dispose();
    const epoch = this.renderEpoch;
    const sorted = [...zones].sort((a, b) => a.zIndex - b.zIndex);
    const nowUtc = this.opts.clock.nowUtcMs();

    for (const zone of sorted) {
      if (epoch !== this.renderEpoch) return;
      if (zone.items.length === 0) continue;

      const zoneEl =
        typeof document !== 'undefined' ? document.createElement('div') : null;
      if (zoneEl) {
        zoneEl.dataset.zoneId = zone.zoneId;
        zoneEl.style.position = 'absolute';
        zoneEl.style.left = `${zone.x * 100}%`;
        zoneEl.style.top = `${zone.y * 100}%`;
        zoneEl.style.width = `${zone.w * 100}%`;
        zoneEl.style.height = `${zone.h * 100}%`;
        zoneEl.style.zIndex = String(zone.zIndex);
        zoneEl.style.overflow = 'hidden';
        if (zone.rotation) {
          zoneEl.style.transform = `rotate(${zone.rotation}deg)`;
        }
        root?.appendChild(zoneEl);
        this.zoneContainers.set(zone.zoneId, zoneEl);
      }

      await this.renderZoneSlot(zone, zoneEl, nowUtc);
    }
  }

  private async renderZoneSlot(
    zone: ZoneLayoutSpec,
    zoneEl: HTMLElement | null,
    nowUtcMs: number,
  ): Promise<void> {
    const existingTimer = this.zoneTimers.get(zone.zoneId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.zoneTimers.delete(zone.zoneId);
    }
    const durations = zone.items.map((it) => it.durationMs);
    const pos = computeDeterministicPosition(
      nowUtcMs,
      zone.epochAnchorMs ?? 0,
      durations,
    );
    const item = zone.items[pos.itemIndex] ?? zone.items[0];
    const epoch = this.renderEpoch;
    await this.renderItem(zone.zoneId, zoneEl, item, pos.offsetMs / 1000);
    if (epoch !== this.renderEpoch) return;

    if (zone.items.length > 1 && !item.infinite) {
      const remainingMs = Math.max(1000, item.durationMs - pos.offsetMs);
      const timer = setTimeout(() => {
        if (!this.zoneContainers.has(zone.zoneId) && zoneEl !== null) return;
        void this.renderZoneSlot(zone, zoneEl, this.opts.clock.nowUtcMs());
      }, remainingMs);
      this.zoneTimers.set(zone.zoneId, timer);
    }
  }

  private async renderItem(
    zoneId: string,
    container: HTMLElement | null,
    item: ZonePlaylistItem,
    startSec: number,
  ): Promise<void> {
    const epoch = this.renderEpoch;
    this.opts.videoPool.release(zoneId);
    this.imageRenderer.release(zoneId);
    this.iframeRenderer.release(zoneId);
    this.matchdayZones.get(zoneId)?.();
    this.matchdayZones.delete(zoneId);
    if(item.matchdayID){
      const client=this.opts.matchdayClient?.();
      if(container&&client)this.matchdayZones.set(zoneId,mountMatchday(container,item.matchdayID,client));
      return;
    }

    // Streams without a signed digest retain their explicit stream policy.
    if (item.sha256 === undefined && isRtspSource(item) && !this.opts.capabilities.capabilities.rtsp_native) {
      this.opts.onWarning?.('UNSUPPORTED_RTSP', `zone=${zoneId}`);
      this.imageRenderer.mount(container, zoneId, {
        src: item.fallbackPosterUrl || '',
        alt: 'RTSP unavailable on web player',
      });
      return;
    }

    let resolvedSrc = item.url;
    let isBlobUrl = false;
    if (item.sha256 !== undefined) {
      let verified: Uint8Array | null = null;
      try {
        if (/^[0-9a-f]{64}$/i.test(item.sha256.trim())) {
          verified = await this.opts.cache.verifyForPlayback(item.assetId, item.sha256);
        }
      } catch (error) {
        if (error instanceof TamperDetectedError) this.opts.onWarning?.('TAMPER_DETECTED');
      }
      if (epoch !== this.renderEpoch) return;
      if (!verified || !['image', 'video'].includes(item.type) ||
          typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') {
        // Never send the original URL (or a remote poster) to a renderer for a hashed asset.
        if (container) container.textContent = 'Verified media unavailable';
        return;
      }
      const mime = item.mimeType?.toLowerCase();
      const safeMime = item.type === 'video'
        ? (/^video\/(?:mp4|webm|ogg|quicktime)$/.test(mime ?? '') ? mime : 'video/mp4')
        : (/^image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/.test(mime ?? '') ? mime : 'image/jpeg');
      const copy = new Uint8Array(verified.byteLength);
      copy.set(verified);
      resolvedSrc = URL.createObjectURL(new Blob([copy.buffer], { type: safeMime }));
      isBlobUrl = true;
    }

    // 3. Dispatch to zone renderer
    if (item.type === 'video' || item.type === 'hls') {
      this.opts.videoPool.mount(container, {
        zoneId,
        src: resolvedSrc,
        isBlobUrl,
        isHls: item.type === 'hls',
        fallbackPosterUrl: isBlobUrl ? undefined : item.fallbackPosterUrl,
        startPositionSec: startSec,
      });
      return;
    }

    if (item.type === 'wayfinder') {
      const buildings = this.opts.wayfinderBuildingsById ?? {};
      const resolvedBuilding =
        item.wayfinderBuilding ??
        (item.wayfinderBuildingId ? buildings[item.wayfinderBuildingId] : undefined) ??
        Object.values(buildings)[0];
      this.wayfinderRenderer.mount(container, zoneId, {
        building: resolvedBuilding,
        buildingId: item.wayfinderBuildingId ?? resolvedBuilding?.id,
        serverBaseUrl: this.opts.serverBaseUrl,
        locale: this.opts.locale,
      });
      return;
    }

    if (item.type === 'html5' || item.type === 'plugin') {
      let allowedOrigin: string | undefined;
      if (item.type === 'plugin' && this.opts.serverBaseUrl) {
        try {
          const server = new URL(this.opts.serverBaseUrl);
          const frame = new URL(resolvedSrc);
          if (frame.protocol === 'https:' && frame.origin === server.origin &&
              frame.pathname.startsWith('/api/v1/device/plugins/')) {
            allowedOrigin = server.origin;
          }
        } catch { /* An unknown origin never gets the SDK bridge. */ }
      }
      this.iframeRenderer.mount(container, zoneId, {
        src: resolvedSrc,
        allowedOrigin,
        allowPermissions: allowedOrigin ? item.allowPermissions : undefined,
        onSdkMessage: allowedOrigin && this.opts.onSdkMessage
          ? (type, payload) => this.opts.onSdkMessage?.(zoneId, type, payload)
          : undefined,
      });
      return;
    }

    this.imageRenderer.mount(container, zoneId, {
      src: resolvedSrc,
      isBlobUrl,
    });
  }

  broadcastToIframes(type: string, payload: unknown): number {
    return this.iframeRenderer.postMessageToAll({ type, payload });
  }

  dispose(): void {
    this.renderEpoch++;
    for (const timer of this.zoneTimers.values()) {
      clearTimeout(timer);
    }
    this.zoneTimers.clear();
    for(const stop of this.matchdayZones.values())stop();
    this.matchdayZones.clear();
    this.opts.videoPool.disposeAll();
    this.imageRenderer.disposeAll();
    this.iframeRenderer.disposeAll();
    this.wayfinderRenderer.disposeAll();
    for (const el of this.zoneContainers.values()) {
      if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
        el.parentNode.removeChild(el);
      }
    }
    this.zoneContainers.clear();
  }
}
