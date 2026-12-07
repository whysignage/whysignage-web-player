import type { DeviceCapabilitiesEnvelope } from '../core/capabilities';

export type SpotBreakPolicy = 'ducking' | 'pause' | 'icy_boundary_timeshift';

export interface AudioPlayConfig {
  streamUrl: string;
  baseVolume?: number; // 0..1
  duckVolume?: number; // 0..1
  spotPolicy?: SpotBreakPolicy;
}

export interface AudioElementLike {
  src: string;
  volume: number;
  paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
}

/**
 * Ambient / In-Store Radio audio layer controller for Browser & Smart TV.
 * - Downgrades `icy_boundary_timeshift` cleanly to `ducking` when `audio_icy_timeshift === false`.
 * - Tracks browser autoplay gesture locks and exposes `retryAfterGesture()`.
 */
export class AudioLayerController {
  private audio: AudioElementLike | null = null;
  private activePolicy: SpotBreakPolicy = 'ducking';
  private baseVolume = 0.7;
  private duckVolume = 0.25;
  private gestureRequired = false;
  private emergencyMuted = false;
  private currentConfig: AudioPlayConfig | null = null;

  constructor(
    private readonly capabilities: DeviceCapabilitiesEnvelope,
    private readonly createAudioElement?: () => AudioElementLike,
    private readonly onGestureRequiredChanged?: (needed: boolean) => void,
  ) {}

  get effectivePolicy(): SpotBreakPolicy {
    return this.activePolicy;
  }

  get needsGesture(): boolean {
    return this.gestureRequired;
  }

  get isEmergencyMuted(): boolean {
    return this.emergencyMuted;
  }

  get currentVolume(): number {
    return this.audio?.volume ?? this.baseVolume;
  }

  async start(config: AudioPlayConfig): Promise<void> {
    this.currentConfig = config;
    this.baseVolume = clamp01(config.baseVolume ?? 0.7);
    this.duckVolume = clamp01(config.duckVolume ?? 0.25);

    const requested = config.spotPolicy ?? 'ducking';
    if (
      requested === 'icy_boundary_timeshift' &&
      !this.capabilities.capabilities.audio_icy_timeshift
    ) {
      this.activePolicy = 'ducking';
    } else {
      this.activePolicy = requested;
    }

    if (!this.audio) {
      this.audio = this.createAudioElement
        ? this.createAudioElement()
        : (document.createElement('audio') as unknown as AudioElementLike);
    }

    this.audio.src = config.streamUrl;
    this.audio.volume = this.baseVolume;
    await this.attemptPlay();
  }

  private async attemptPlay(): Promise<boolean> {
    if (!this.audio) return false;
    try {
      await Promise.resolve(this.audio.play());
      this.setGestureRequired(false);
      return true;
    } catch {
      this.setGestureRequired(true);
      return false;
    }
  }

  async retryAfterGesture(): Promise<boolean> {
    if (!this.audio && this.currentConfig) {
      await this.start(this.currentConfig);
      return !this.gestureRequired;
    }
    return this.attemptPlay();
  }

  beginSpotBreak(): void {
    if (!this.audio) return;
    if (this.activePolicy === 'pause') {
      this.audio.pause();
    } else {
      this.audio.volume = this.duckVolume;
    }
  }

  endSpotBreak(): void {
    if (!this.audio || this.emergencyMuted) return;
    this.audio.volume = this.baseVolume;
    if (this.audio.paused) {
      void this.attemptPlay();
    }
  }

  muteForEmergency(): void {
    this.emergencyMuted = true;
    if (!this.audio) return;
    this.audio.volume = 0;
    this.audio.pause();
  }

  restoreAfterEmergency(): void {
    this.emergencyMuted = false;
    if (!this.audio) return;
    this.audio.volume = this.baseVolume;
    if (this.audio.paused && this.currentConfig) {
      void this.attemptPlay();
    }
  }

  stop(): void {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.src = '';
    this.setGestureRequired(false);
  }

  private setGestureRequired(needed: boolean): void {
    if (this.gestureRequired !== needed) {
      this.gestureRequired = needed;
      this.onGestureRequiredChanged?.(needed);
    }
  }
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0.7;
  return Math.max(0, Math.min(1, v));
}
