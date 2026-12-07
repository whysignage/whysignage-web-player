import type { DeviceCapabilitiesEnvelope } from '../core/capabilities';
import type { SntpClock } from '../core/sync';
import type { TelemetryWarningCode } from '../core/transport';

export interface DiagnosticsSnapshot {
  capabilities: DeviceCapabilitiesEnvelope;
  clockOffsetMs: number;
  cachedBytes: number;
  activeDecoders: number;
  warnings: TelemetryWarningCode[];
  pairingState: string;
}

/**
 * Compact HUD diagnostics overlay toggled by TV Remote `Info` / keyboard `i`.
 */
export class DiagnosticsOverlay {
  private container: HTMLElement | null = null;
  private visible = false;

  get isVisible(): boolean {
    return this.visible;
  }

  toggle(root: HTMLElement, snap: DiagnosticsSnapshot, clock?: SntpClock): void {
    if (this.visible) {
      this.hide();
      return;
    }
    this.visible = true;
    const el = document.createElement('div');
    el.id = 'whysignage-diagnostics';
    el.style.cssText = `
      position:fixed;top:24px;right:24px;z-index:9500;
      background:rgba(15,23,42,0.92);color:#E2E8F0;
      border:1px solid #334155;border-radius:12px;padding:16px 20px;
      font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;
      min-width:280px;box-shadow:0 12px 32px rgba(0,0,0,0.4);
    `;
    const offset = clock ? clock.offsetMs : snap.clockOffsetMs;
    const kb = Math.round(snap.cachedBytes / 1024);
    const warns = snap.warnings.length > 0 ? snap.warnings.join(', ') : 'none';
    el.innerHTML = `
      <div style="font-weight:700;color:#60A5FA;margin-bottom:8px">WhySignage Diagnostics (v2.30.0)</div>
      <div>Platform: ${snap.capabilities.platform} (${snap.capabilities.runtime_engine})</div>
      <div>Pairing: ${snap.pairingState} · PQC Hybrid v2</div>
      <div>Decoders Active: ${snap.activeDecoders} / ${snap.capabilities.capabilities.max_concurrent_videos}</div>
      <div>SNTP Offset: ${offset} ms</div>
      <div>Offline Cache: ${kb} KiB</div>
      <div>Warnings: ${warns}</div>
    `;
    root.appendChild(el);
    this.container = el;
  }

  hide(): void {
    this.visible = false;
    if (this.container?.parentNode) {
      this.container.parentNode.removeChild(this.container);
    }
    this.container = null;
  }
}
