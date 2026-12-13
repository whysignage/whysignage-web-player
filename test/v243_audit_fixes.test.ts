import { describe, expect, it, vi } from 'vitest';
import { dispatchTransportMessage } from '../src/main';
import { AudioLayerController } from '../src/renderer/audio-layer';
import { EcoBlackoutController, shouldApplyPowerControlForDevice } from '../src/ui/eco-blackout';
import { detectDeviceCapabilities } from '../src/core/capabilities';
import { IframeZoneRenderer } from '../src/renderer/iframe';

describe('v2.43 Web Player Audit Fixes (#9 device_id power filter & #12 scanner iframe bridge)', () => {
  it('filters power_control commands strictly by device_id while honoring * broadcast', () => {
    expect(shouldApplyPowerControlForDevice('dev-other', 'dev-mine')).toBe(false);
    expect(shouldApplyPowerControlForDevice('dev-mine', 'dev-mine')).toBe(true);
    expect(shouldApplyPowerControlForDevice('*', 'dev-mine')).toBe(true);
    expect(shouldApplyPowerControlForDevice('', 'dev-mine')).toBe(true);
    expect(shouldApplyPowerControlForDevice('dev-other', undefined)).toBe(false);

    const caps = detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/120' });
    const audioLayer = new AudioLayerController(caps);
    const eco = new EcoBlackoutController(undefined);

    const ignored = dispatchTransportMessage({
      type: 'power_control',
      msgPayload: { device_id: 'dev-other', action: 'power_off' },
      ownDeviceId: 'dev-mine',
      audioLayer,
      ecoBlackout: eco,
    });
    expect(ignored).toBe(false);
    expect(eco.getState().mode).toBe('active');
    expect(eco.getState().opacity).toBe(0);

    const applied = dispatchTransportMessage({
      type: 'power_control',
      msgPayload: { device_id: 'dev-mine', action: 'power_off' },
      ownDeviceId: 'dev-mine',
      audioLayer,
      ecoBlackout: eco,
    });
    expect(applied).toBe(true);
    expect(eco.getState().mode).toBe('blackout');
    expect(eco.getState().opacity).toBe(1);
  });

  it('forwards scanner and transport events to mounted plugin iframes via postMessageToAll', () => {
    const postMessage = vi.fn();
    const fakeIframe = {
      src: '',
      style: {},
      setAttribute: vi.fn(),
      contentWindow: { postMessage },
    };
    const fakeDoc = {
      createElement: () => fakeIframe,
    };
    const origDoc = (globalThis as { document?: unknown }).document;
    const origWin = (globalThis as { window?: unknown }).window;
    (globalThis as { document?: unknown }).document = fakeDoc;
    (globalThis as { window?: unknown }).window = { location: { origin: 'https://player.local' } };
    try {
      const renderer = new IframeZoneRenderer();
      renderer.mount(null, 'zone-scan', { src: 'https://plugin.local/scan/index.html', allowedOrigin: 'https://plugin.local' });
      const delivered = renderer.postMessageToAll({
        type: 'whysignage:barcode_scanned',
        payload: { barcode: '8001120001234', found: true },
      });
      expect(delivered).toBe(1);
      expect(postMessage).toHaveBeenCalledWith(
        {
          type: 'whysignage:barcode_scanned',
          payload: { barcode: '8001120001234', found: true },
        },
        'https://plugin.local',
      );
      renderer.disposeAll();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
      (globalThis as { window?: unknown }).window = origWin;
    }
  });
});
