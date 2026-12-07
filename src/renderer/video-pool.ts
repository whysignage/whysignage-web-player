import Hls from 'hls.js';
import type { TelemetryWarningCode } from '../core/transport';

export interface VideoPlayRequest {
  zoneId: string;
  src: string;
  isBlobUrl?: boolean;
  isHls?: boolean;
  fallbackPosterUrl?: string;
  muted?: boolean;
  loop?: boolean;
  startPositionSec?: number;
}

export interface VideoSlotHandle {
  zoneId: string;
  mode: 'video' | 'poster_fallback';
  videoElement?: HTMLVideoElement;
  posterElement?: HTMLImageElement;
  dispose(): void;
}

export interface VideoPoolOptions {
  maxConcurrentVideos: number;
  onWarning?: (code: TelemetryWarningCode, detail?: string) => void;
  createVideoElement?: () => HTMLVideoElement;
  createImageElement?: () => HTMLImageElement;
}

/**
 * Bounded hardware video decoder pool for Smart TVs & Web Browsers.
 * Enforces `maxConcurrentVideos`, destroys `hls.js` instances cleanly,
 * executes `pause(); removeAttribute('src'); load(); revokeObjectURL()` on
 * release to prevent Smart TV OOM, and falls back to poster on slot overflow
 * or `MEDIA_ERR_DECODE`.
 */
export class VideoPool {
  private readonly activeSlots = new Map<
    string,
    {
      handle: VideoSlotHandle;
      video?: HTMLVideoElement;
      hls?: Hls;
      blobUrl?: string;
      onError?: () => void;
    }
  >();

  constructor(private readonly opts: VideoPoolOptions) {}

  get activeDecoderCount(): number {
    let count = 0;
    for (const s of this.activeSlots.values()) {
      if (s.handle.mode === 'video') count++;
    }
    return count;
  }

  mount(container: HTMLElement | null, req: VideoPlayRequest): VideoSlotHandle {
    this.release(req.zoneId);

    const canAllocateDecoder =
      this.activeDecoderCount < Math.max(0, this.opts.maxConcurrentVideos);

    if (!canAllocateDecoder) {
      this.opts.onWarning?.(
        'DECODER_LIMIT_FALLBACK',
        `zone=${req.zoneId} exceeded max_concurrent_videos=${this.opts.maxConcurrentVideos}`,
      );
      return this.mountPosterFallback(container, req);
    }

    const video = this.opts.createVideoElement
      ? this.opts.createVideoElement()
      : document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = req.muted ?? true;
    video.loop = req.loop ?? false;
    video.style.width = '100%';
    video.style.height = '100%';
    video.style.objectFit = 'cover';

    let hls: Hls | undefined;
    const isHls = req.isHls ?? /\.m3u8(\?|$)/i.test(req.src);

    if (isHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 15,
      });
      hls.loadSource(req.src);
      hls.attachMedia(video);
    } else {
      video.src = req.src;
    }

    if (typeof req.startPositionSec === 'number' && req.startPositionSec > 0) {
      try {
        video.currentTime = req.startPositionSec;
      } catch {
        // Ignore seek before metadata loaded
      }
    }

    if (container && typeof container.appendChild === 'function') {
      container.innerHTML = '';
      container.appendChild(video);
    }

    const onError = () => {
      const code = video.error?.code ?? 0;
      if (code >= 3 || code === 0) {
        this.opts.onWarning?.(
          'DECODER_LIMIT_FALLBACK',
          `zone=${req.zoneId} media error code=${code}`,
        );
        this.release(req.zoneId);
        this.mountPosterFallback(container, req);
      }
    };
    if (typeof video.addEventListener === 'function') {
      video.addEventListener('error', onError);
    }

    if (typeof video.play === 'function') {
      void Promise.resolve(video.play()).catch(() => {
        // Autoplay restriction handled by player UI if unmuted
      });
    }

    const handle: VideoSlotHandle = {
      zoneId: req.zoneId,
      mode: 'video',
      videoElement: video,
      dispose: () => this.release(req.zoneId),
    };

    this.activeSlots.set(req.zoneId, {
      handle,
      video,
      hls,
      blobUrl: req.isBlobUrl ? req.src : undefined,
      onError,
    });

    return handle;
  }

  private mountPosterFallback(
    container: HTMLElement | null,
    req: VideoPlayRequest,
  ): VideoSlotHandle {
    const img = this.opts.createImageElement
      ? this.opts.createImageElement()
      : document.createElement('img');
    img.src = req.fallbackPosterUrl || '';
    img.alt = 'Video fallback poster';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';

    if (container && typeof container.appendChild === 'function') {
      container.innerHTML = '';
      container.appendChild(img);
    }

    const handle: VideoSlotHandle = {
      zoneId: req.zoneId,
      mode: 'poster_fallback',
      posterElement: img,
      dispose: () => {
        this.activeSlots.delete(req.zoneId);
        if (img.parentNode && typeof img.parentNode.removeChild === 'function') {
          img.parentNode.removeChild(img);
        }
      },
    };
    this.activeSlots.set(req.zoneId, { handle });
    return handle;
  }

  release(zoneId: string): void {
    const slot = this.activeSlots.get(zoneId);
    if (!slot) return;
    this.activeSlots.delete(zoneId);

    if (slot.hls) {
      try {
        slot.hls.destroy();
      } catch {
        // Ignore hls cleanup errors
      }
    }

    if (slot.video) {
      if (slot.onError && typeof slot.video.removeEventListener === 'function') {
        slot.video.removeEventListener('error', slot.onError);
      }
      try {
        slot.video.pause();
      } catch {
        // Ignore pause in headless mocks
      }
      if (typeof slot.video.removeAttribute === 'function') {
        slot.video.removeAttribute('src');
      } else {
        slot.video.src = '';
      }
      if (typeof slot.video.load === 'function') {
        try {
          slot.video.load();
        } catch {
          // Ignore load reset error
        }
      }
      if (slot.video.parentNode && typeof slot.video.parentNode.removeChild === 'function') {
        slot.video.parentNode.removeChild(slot.video);
      }
    }

    if (slot.blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(slot.blobUrl);
      } catch {
        // Ignore revoke error
      }
    }
  }

  disposeAll(): void {
    for (const zoneId of [...this.activeSlots.keys()]) {
      this.release(zoneId);
    }
  }
}
