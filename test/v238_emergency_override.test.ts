import { describe, expect, it, vi } from 'vitest';
import { AudioLayerController, detectDeviceCapabilities, type AudioElementLike } from '../src/index';

describe('v2.38 Web Player Emergency Audio Override', () => {
  it('mutes and pauses In-Store Radio on emergency_alert and restores on emergency_cleared', async () => {
    const caps = detectDeviceCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/126',
      hasTizenGlobal: false,
      hasWebOSGlobal: false,
    });

    const fakeAudio: AudioElementLike = {
      src: '',
      volume: 0.7,
      paused: true,
      play: vi.fn(async () => {
        fakeAudio.paused = false;
      }),
      pause: vi.fn(() => {
        fakeAudio.paused = true;
      }),
    };

    const ctrl = new AudioLayerController(caps, () => fakeAudio);
    await ctrl.start({ streamUrl: 'https://radiogranellik.it/stream', baseVolume: 0.8 });

    expect(ctrl.isEmergencyMuted).toBe(false);
    expect(fakeAudio.volume).toBe(0.8);
    expect(fakeAudio.paused).toBe(false);

    ctrl.muteForEmergency();
    expect(ctrl.isEmergencyMuted).toBe(true);
    expect(fakeAudio.volume).toBe(0);
    expect(fakeAudio.paused).toBe(true);

    // Spot break ending during active emergency must keep audio muted
    ctrl.endSpotBreak();
    expect(fakeAudio.volume).toBe(0);
    expect(fakeAudio.paused).toBe(true);

    ctrl.restoreAfterEmergency();
    expect(ctrl.isEmergencyMuted).toBe(false);
    expect(fakeAudio.volume).toBe(0.8);
    expect(fakeAudio.play).toHaveBeenCalledTimes(2);
  });
});
