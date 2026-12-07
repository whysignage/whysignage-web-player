import type { PlatformAdapter, PlatformDeviceInfo, RemoteKey } from './adapter';

interface WebOSGlobals {
  webOS?: {
    deviceInfo?(cb: (info: { modelName?: string; version?: string; sdkVersion?: string }) => void): void;
  };
  PalmSystem?: unknown;
}

/**
 * LG webOS Smart TV & webOS Signage adapter.
 * Maps LG `keyCode === 461` (`Back`) and queries `webOS.deviceInfo`.
 */
export class WebOSAdapter implements PlatformAdapter {
  readonly platform = 'webos' as const;

  constructor(private readonly env: WebOSGlobals = globalThis as unknown as WebOSGlobals) {}

  async init(): Promise<void> {}

  async requestWakeLock(): Promise<boolean> {
    return true;
  }

  async releaseWakeLock(): Promise<void> {}

  async enterFullscreen(): Promise<boolean> {
    return true;
  }

  mapKeyEvent(ev: { keyCode?: number; key?: string }): RemoteKey | null {
    if (ev.keyCode === 461 || ev.key === 'Escape') return 'back';
    if (ev.keyCode === 13 || ev.key === 'Enter') return 'enter';
    if (ev.keyCode === 37 || ev.key === 'ArrowLeft') return 'left';
    if (ev.keyCode === 38 || ev.key === 'ArrowUp') return 'up';
    if (ev.keyCode === 39 || ev.key === 'ArrowRight') return 'right';
    if (ev.keyCode === 40 || ev.key === 'ArrowDown') return 'down';
    if (ev.keyCode === 457 || ev.key === 'Info') return 'info';
    return null;
  }

  registerRemoteKeys(onKey: (key: RemoteKey) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (ev: KeyboardEvent) => {
      const mapped = this.mapKeyEvent(ev);
      if (mapped) onKey(mapped);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }

  async getDeviceInfo(): Promise<PlatformDeviceInfo> {
    const devFn = this.env.webOS?.deviceInfo;
    if (typeof devFn === 'function') {
      return new Promise((resolve) => {
        devFn((info) => {
          resolve({
            platform: this.platform,
            model: info.modelName ?? 'LG webOS Display',
            firmwareVersion: info.version ?? '',
            osVersion: info.sdkVersion ?? 'webOS',
            isProSignage: Boolean(this.env.PalmSystem),
          });
        });
      });
    }
    return {
      platform: this.platform,
      model: 'LG webOS Display',
      firmwareVersion: '',
      osVersion: 'webOS',
      isProSignage: Boolean(this.env.PalmSystem),
    };
  }

  async reboot(): Promise<boolean> {
    return false;
  }
}
