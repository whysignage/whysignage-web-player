import type { DeviceCapabilitiesEnvelope } from '../core/capabilities';
import type { WebDeviceIdentity } from '../core/pairing';

export interface OnboardingViewCallbacks {
  onSubmitPairing: (serverUrl: string, confirmationCode: string) => Promise<void>;
  onRetryAudioGesture?: () => Promise<void>;
  onStartDemo?: () => void;
}

export interface OnboardingStateView {
  serverUrl: string;
  confirmationCode: string;
  statusMessage: string;
  identity?: WebDeviceIdentity;
  qrUri?: string;
  needsAudioGesture?: boolean;
}

/**
 * TV-safe (5% overscan) Onboarding & Pairing UI with full D-Pad & Remote navigation,
 * PQC-v2 SAS / Fingerprint visibility, and discrete offline showcase trigger.
 */
export class OnboardingOverlay {
  private container: HTMLElement | null = null;
  private focusableEls: HTMLElement[] = [];
  private focusIndex = 0;

  constructor(
    private readonly capabilities: DeviceCapabilitiesEnvelope,
    private readonly callbacks: OnboardingViewCallbacks,
  ) {}

  mount(root: HTMLElement, state: OnboardingStateView): void {
    this.unmount();
    const isTv = this.capabilities.capabilities.remote_dpad;
    const pad = isTv ? '5%' : '24px';

    const wrap = document.createElement('div');
    wrap.id = 'whysignage-onboarding';
    wrap.style.cssText = `
      position:fixed;inset:0;background:#0B0F19;color:#F8FAFC;
      font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
      display:flex;align-items:center;justify-content:center;
      padding:${pad};box-sizing:border-box;z-index:9000;
    `;

    const card = document.createElement('div');
    card.style.cssText = `
      width:100%;max-width:720px;background:#111827;border:1px solid #1E293B;
      border-radius:16px;padding:32px;box-shadow:0 24px 48px rgba(0,0,0,0.45);
    `;

    const header = document.createElement('div');
    header.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em">WhySignage Web Player</span>
        <span style="font-size:12px;padding:4px 10px;border-radius:999px;background:#1E293B;color:#93C5FD">
          ${this.capabilities.platform.toUpperCase()} · PQC v2
        </span>
      </div>
    `;
    card.appendChild(header);

    const serverInput = document.createElement('input');
    serverInput.type = 'url';
    serverInput.placeholder = 'https://cms.example.com';
    serverInput.value = state.serverUrl;
    serverInput.setAttribute('aria-label', 'Server URL');
    serverInput.style.cssText = fieldStyle();

    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.placeholder = 'Pairing Code (e.g. ABCD-1234)';
    codeInput.value = state.confirmationCode;
    codeInput.setAttribute('aria-label', 'Confirmation Code');
    codeInput.style.cssText = fieldStyle();

    const pairBtn = document.createElement('button');
    pairBtn.type = 'button';
    pairBtn.textContent = 'Pair Display (PQC Hybrid v2)';
    pairBtn.style.cssText = buttonStyle('#2563EB', '#FFFFFF');
    pairBtn.onclick = () => {
      void this.callbacks.onSubmitPairing(serverInput.value.trim(), codeInput.value.trim());
    };

    card.appendChild(labelEl('WhySignage Core URL'));
    card.appendChild(serverInput);
    card.appendChild(labelEl('Confirmation Code'));
    card.appendChild(codeInput);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:12px;margin-top:16px;flex-wrap:wrap;';
    actions.appendChild(pairBtn);

    const focusables: HTMLElement[] = [serverInput, codeInput, pairBtn];

    if (this.callbacks.onStartDemo) {
      const demoBtn = document.createElement('button');
      demoBtn.type = 'button';
      demoBtn.textContent = 'Offline Showcase Demo';
      demoBtn.style.cssText = buttonStyle('transparent', '#94A3B8', '1px solid #334155');
      demoBtn.onclick = () => this.callbacks.onStartDemo?.();
      actions.appendChild(demoBtn);
      focusables.push(demoBtn);
    }

    if (state.needsAudioGesture && this.callbacks.onRetryAudioGesture) {
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.textContent = 'Enable Background Audio';
      audioBtn.style.cssText = buttonStyle('#0F766E', '#ECFDF5');
      audioBtn.onclick = () => {
        void this.callbacks.onRetryAudioGesture?.();
      };
      actions.appendChild(audioBtn);
      focusables.push(audioBtn);
    }

    card.appendChild(actions);

    const statusBox = document.createElement('div');
    statusBox.style.cssText =
      'margin-top:18px;padding:12px;border-radius:10px;background:#0F172A;font-size:13px;color:#CBD5E1;word-break:break-all;';
    statusBox.textContent = state.statusMessage;
    if (state.identity?.sas) {
      statusBox.textContent += ` · SAS: ${state.identity.sas}`;
    }
    if (state.qrUri) {
      const qrLine = document.createElement('div');
      qrLine.style.cssText = 'margin-top:6px;font-size:11px;color:#64748B;';
      qrLine.textContent = state.qrUri;
      statusBox.appendChild(qrLine);
    }
    card.appendChild(statusBox);

    wrap.appendChild(card);
    root.appendChild(wrap);
    this.container = wrap;
    this.focusableEls = focusables;
    this.focusIndex = 0;
    this.applyFocus();
  }

  moveFocus(delta: number): void {
    if (this.focusableEls.length === 0) return;
    this.focusIndex =
      (this.focusIndex + delta + this.focusableEls.length) % this.focusableEls.length;
    this.applyFocus();
  }

  activateFocused(): void {
    const el = this.focusableEls[this.focusIndex];
    el?.click();
  }

  private applyFocus(): void {
    this.focusableEls.forEach((el, idx) => {
      if (idx === this.focusIndex) {
        el.style.outline = '3px solid #60A5FA';
        el.focus();
      } else {
        el.style.outline = 'none';
      }
    });
  }

  unmount(): void {
    if (this.container?.parentNode) {
      this.container.parentNode.removeChild(this.container);
    }
    this.container = null;
    this.focusableEls = [];
  }
}

function labelEl(text: string): HTMLLabelElement {
  const el = document.createElement('label');
  el.textContent = text;
  el.style.cssText = 'display:block;font-size:12px;color:#94A3B8;margin:10px 0 4px;';
  return el;
}

function fieldStyle(): string {
  return 'width:100%;padding:12px 14px;border-radius:10px;border:1px solid #334155;background:#0F172A;color:#F8FAFC;font-size:15px;box-sizing:border-box;';
}

function buttonStyle(bg: string, fg: string, border = 'none'): string {
  return `padding:12px 18px;border-radius:10px;border:${border};background:${bg};color:${fg};font-size:14px;font-weight:600;cursor:pointer;`;
}
