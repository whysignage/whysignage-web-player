export interface EcoPowerControlPayload {
  device_id?: string;
  action?: 'power_off' | 'power_on' | 'dim' | string;
  brightness_pct?: number;
  protocol?: string;
}

/**
 * Evaluates whether an incoming workspace power_control / dim_level broadcast targets this device.
 */
export function shouldApplyPowerControlForDevice(
  targetDeviceId: unknown,
  ownDeviceId?: string,
): boolean {
  const target = typeof targetDeviceId === 'string' ? targetDeviceId.trim() : '';
  if (!target || target === '*' || target.toLowerCase() === 'all') {
    return true;
  }
  const own = typeof ownDeviceId === 'string' ? ownDeviceId.trim() : '';
  if (!own) {
    return false;
  }
  return target === own;
}

/**
 * Software blackout/dimming overlay (#000000) fallback for Smart TVs and browsers
 * where hardware HDMI-CEC or DDC/CI power control is unavailable.
 */
export class EcoBlackoutController {
  private overlay: HTMLElement | null = null;
  private activeMode: 'active' | 'dimmed' | 'blackout' = 'active';
  private opacity = 0;

  constructor(private readonly doc: Document | undefined = typeof document !== 'undefined' ? document : undefined) {}

  public applyPowerControl(payload: EcoPowerControlPayload): {
    mode: string;
    opacity: number;
    protocol: string;
  } {
    const action = (payload.action || 'dim').toLowerCase();
    let targetOpacity = 0;
    if (action === 'power_on') {
      this.activeMode = 'active';
      targetOpacity = 0;
    } else if (action === 'power_off' || action === 'blackout') {
      this.activeMode = 'blackout';
      targetOpacity = 1;
    } else {
      const pct = Math.max(0, Math.min(100, Number(payload.brightness_pct ?? 30)));
      this.activeMode = 'dimmed';
      targetOpacity = Number(((100 - pct) / 100).toFixed(2));
    }

    this.opacity = targetOpacity;
    this.syncOverlayDom();
    return {
      mode: this.activeMode,
      opacity: this.opacity,
      protocol: payload.protocol || 'blackout_fallback',
    };
  }

  public getState() {
    return { mode: this.activeMode, opacity: this.opacity };
  }

  private syncOverlayDom(): void {
    if (!this.doc || !this.doc.body) return;
    if (this.opacity <= 0) {
      if (this.overlay) {
        this.overlay.style.opacity = '0';
        this.overlay.style.pointerEvents = 'none';
      }
      return;
    }
    if (!this.overlay) {
      const el = this.doc.createElement('div');
      el.id = 'ws-eco-blackout-overlay';
      el.style.position = 'fixed';
      el.style.inset = '0';
      el.style.background = '#000000';
      el.style.zIndex = '99990';
      el.style.pointerEvents = 'none';
      el.style.transition = 'opacity 0.4s ease';
      this.doc.body.appendChild(el);
      this.overlay = el;
    }
    this.overlay.style.opacity = String(this.opacity);
  }
}
