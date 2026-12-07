import type { PlatformAdapter, PlatformDeviceInfo, RemoteKey } from './adapter';

interface TizenGlobals {
  tizen?: {
    tvinputdevice?: { registerKey(key: string): void };
  };
  webapis?: {
    productinfo?: {
      getRealModel?(): string;
      getFirmware?(): string;
      isSsspSignage?(): boolean;
    };
    power?: {
      reboot?(): void;
    };
  };
}

/**
 * Samsung Tizen Smart TV & SSSP Signage URL Launcher adapter.
 * Registers TV remote keys and maps Samsung `keyCode === 10009` (`Return/Back`).
 */
export class TizenAdapter implements PlatformAdapter {
  readonly platform = 'tizen' as const;

  constructor(private readonly env: TizenGlobals = globalThis as unknown as TizenGlobals) {}

  async init(): Promise<void> {
    const input = this.env.tizen?.tvinputdevice;
    if (input) {
      for (const k of ['Info', 'MediaPlay', 'MediaPause', 'ColorF0Red']) {
        try {
          input.registerKey(k);
        } catch {
          // Ignore unavailable remote keys
        }
      }
    }
  }

  async requestWakeLock(): Promise<boolean> {
    return true;
  }

  async releaseWakeLock(): Promise<void> {}

  async enterFullscreen(): Promise<boolean> {
    return true;
  }

  mapKeyEvent(ev: { keyCode?: number; key?: string }): RemoteKey | null {
    if (ev.keyCode === 10009 || ev.key === 'Escape') return 'back';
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
    const prod = this.env.webapis?.productinfo;
    return {
      platform: this.platform,
      model: prod?.getRealModel?.() ?? 'Samsung Smart TV',
      firmwareVersion: prod?.getFirmware?.() ?? '',
      osVersion: 'Tizen',
      isProSignage: Boolean(prod?.isSsspSignage?.() ?? prod),
    };
  }

  async reboot(): Promise<boolean> {
    if (typeof this.env.webapis?.power?.reboot === 'function') {
      this.env.webapis.power.reboot();
      return true;
    }
    return false;
  }
}
