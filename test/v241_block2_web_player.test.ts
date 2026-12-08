import { describe, expect, it, vi } from 'vitest';
import { detectDeviceCapabilities } from '../src/core/capabilities';
import { EcoBlackoutController } from '../src/ui/eco-blackout';
import { WebScanAndCheckEngine } from '../src/core/scan-and-check';

describe('v2.41 Block-2 Web Player Capabilities, Eco Blackout & HID Scanner', () => {
  it('exposes ddc_ci=false and usb_hid_scanner capability flags per environment', () => {
    const browserCaps = detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/120' });
    expect(browserCaps.capabilities.ddc_ci).toBe(false);
    expect(browserCaps.capabilities.usb_hid_scanner).toBe(true);

    const webosCaps = detectDeviceCapabilities({ userAgent: 'Web0S', hasWebOSGlobal: true });
    expect(webosCaps.platform).toBe('webos');
    expect(webosCaps.capabilities.hdmi_cec).toBe(false);
    expect(webosCaps.capabilities.ddc_ci).toBe(false);
    expect(webosCaps.capabilities.usb_hid_scanner).toBe(false);

    const signageCaps = detectDeviceCapabilities({ userAgent: 'Web0S', hasWebOSGlobal: true, hasWebOSSignage: true });
    expect(signageCaps.capabilities.hdmi_cec).toBe(true);
  });

  it('applies blackout/dim opacity overlay states cleanly on power_control messages', () => {
    const eco = new EcoBlackoutController(undefined);
    expect(eco.applyPowerControl({ action: 'dim', brightness_pct: 25 })).toEqual({
      mode: 'dimmed',
      opacity: 0.75,
      protocol: 'blackout_fallback',
    });
    expect(eco.applyPowerControl({ action: 'power_off' })).toEqual({
      mode: 'blackout',
      opacity: 1,
      protocol: 'blackout_fallback',
    });
    expect(eco.applyPowerControl({ action: 'power_on' })).toEqual({
      mode: 'active',
      opacity: 0,
      protocol: 'blackout_fallback',
    });
  });

  it('resolves 25,000 SKUs via rapid HID keyboard wedge under 20ms and resets on idle', async () => {
    const onIdle = vi.fn();
    const engine = new WebScanAndCheckEngine({ displayTimeoutMs: 40, onIdle });
    const bulk = Array.from({ length: 25000 }, (_, i) => ({
      barcode: `800100${String(i).padStart(7, '0')}`,
      name: `SKU-${i}`,
      price_cents: 100 + i,
    }));
    expect(engine.loadCatalog(bulk)).toBe(25000);

    let now = 1000;
    let res = null;
    for (const ch of '8001000024999') {
      engine.handleKeyEvent(ch, now);
      now += 8;
    }
    res = engine.handleKeyEvent('Enter', now);
    expect(res?.found).toBe(true);
    expect(res?.product?.name).toBe('SKU-24999');
    expect(res?.latencyMs).toBeLessThan(20);

    await new Promise((r) => setTimeout(r, 70));
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(engine.getActiveResult()).toBeNull();
    engine.dispose();
  });
});
