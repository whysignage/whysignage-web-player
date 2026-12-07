import type { PlatformAdapter, PlatformDeviceInfo, RemoteKey } from './adapter';

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

/**
 * Universal Browser & PWA adapter implementing Screen Wake Lock API (with automatic
 * re-acquire on `visibilitychange`), Fullscreen API, keyboard navigation, and SW offline shell.
 */
export class WebBrowserAdapter implements PlatformAdapter {
  readonly platform = 'web_browser' as const;
  private wakeLockSentinel: WakeLockSentinelLike | null = null;
  private visibilityListener: (() => void) | null = null;

  async init(): Promise<void> {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        await navigator.serviceWorker.register('./sw.js');
      } catch {
        // Ignore SW failure on non-HTTPS localhost dev
      }
    }
    await this.requestWakeLock();
    if (typeof document !== 'undefined' && !this.visibilityListener) {
      this.visibilityListener = () => {
        if (document.visibilityState === 'visible') {
          void this.requestWakeLock();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  async requestWakeLock(): Promise<boolean> {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as unknown as {
          wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
        })
      : undefined;
    if (!nav?.wakeLock) return false;
    try {
      this.wakeLockSentinel = await nav.wakeLock.request('screen');
      return true;
    } catch {
      return false;
    }
  }

  async releaseWakeLock(): Promise<void> {
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {
        // Ignore release errors
      }
      this.wakeLockSentinel = null;
    }
  }

  async enterFullscreen(): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    const el = document.documentElement;
    if (!el || typeof el.requestFullscreen !== 'function') return false;
    try {
      await el.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }

  registerRemoteKeys(onKey: (key: RemoteKey) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (ev: KeyboardEvent) => {
      switch (ev.key) {
        case 'ArrowUp':
          onKey('up');
          break;
        case 'ArrowDown':
          onKey('down');
          break;
        case 'ArrowLeft':
          onKey('left');
          break;
        case 'ArrowRight':
          onKey('right');
          break;
        case 'Enter':
          onKey('enter');
          break;
        case 'Escape':
        case 'Backspace':
          onKey('back');
          break;
        case 'i':
        case 'F1':
          onKey('info');
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }

  async getDeviceInfo(): Promise<PlatformDeviceInfo> {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Browser';
    return {
      platform: this.platform,
      model: ua.slice(0, 64),
      firmwareVersion: '',
      osVersion: '',
      isProSignage: false,
    };
  }

  async reboot(): Promise<boolean> {
    return false;
  }
}
