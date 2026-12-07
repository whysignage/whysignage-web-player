import type { SupportedPlatform } from '../core/capabilities';

export type RemoteKey =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'enter'
  | 'back'
  | 'info'
  | 'play_pause';

export interface PlatformDeviceInfo {
  platform: SupportedPlatform;
  model: string;
  firmwareVersion: string;
  osVersion: string;
  isProSignage: boolean;
}

export interface PlatformAdapter {
  readonly platform: SupportedPlatform;
  init(): Promise<void>;
  requestWakeLock(): Promise<boolean>;
  releaseWakeLock(): Promise<void>;
  enterFullscreen(): Promise<boolean>;
  registerRemoteKeys(onKey: (key: RemoteKey) => void): () => void;
  getDeviceInfo(): Promise<PlatformDeviceInfo>;
  reboot(): Promise<boolean>;
}
