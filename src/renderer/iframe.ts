const ALLOWED_SDK_MESSAGE_TYPES = new Set([
  'whysignage:ready',
  'whysignage:telemetry',
  'whysignage:next',
  'whysignage:log',
  'whysignage:widget_event',
  'whysignage:deeplink',
]);

export interface IframeRenderOptions {
  src: string;
  allowedOrigin?: string;
  sandboxFlags?: string;
  allowPermissions?: string;
  onSdkMessage?: (type: string, payload: unknown) => void;
}

/**
 * Sandboxed HTML5 / Plugin Widget iframe renderer with strict `postMessage` allowlist.
 */
export class IframeZoneRenderer {
  private readonly listeners = new Map<string, (ev: MessageEvent) => void>();
  private readonly iframes = new Map<string, HTMLIFrameElement>();

  mount(container: HTMLElement | null, zoneId: string, opts: IframeRenderOptions): HTMLIFrameElement {
    this.release(zoneId);
    const iframe = document.createElement('iframe');
    iframe.src = opts.src;
    iframe.setAttribute(
      'sandbox',
      opts.sandboxFlags ?? 'allow-scripts allow-same-origin',
    );
    if (opts.allowPermissions) {
      iframe.setAttribute('allow', opts.allowPermissions);
    }
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = '0';

    if (typeof window !== 'undefined' && opts.onSdkMessage) {
      const listener = (ev: MessageEvent) => {
        if (opts.allowedOrigin && ev.origin !== opts.allowedOrigin) return;
        const data = ev.data as { type?: string; payload?: unknown } | null;
        if (!data || typeof data.type !== 'string') return;
        if (!ALLOWED_SDK_MESSAGE_TYPES.has(data.type)) return;
        opts.onSdkMessage?.(data.type, data.payload);
      };
      window.addEventListener('message', listener);
      this.listeners.set(zoneId, listener);
    }
    this.iframes.set(zoneId, iframe);

    if (container) {
      container.innerHTML = '';
      container.appendChild(iframe);
    }
    return iframe;
  }

  postMessageToAll(message: unknown): number {
    let sent = 0;
    for (const iframe of this.iframes.values()) {
      try {
        if (iframe.contentWindow && typeof iframe.contentWindow.postMessage === 'function') {
          iframe.contentWindow.postMessage(message, '*');
          sent++;
        }
      } catch {
        // Ignore cross-origin frame errors during unload
      }
    }
    return sent;
  }

  release(zoneId: string): void {
    const listener = this.listeners.get(zoneId);
    if (listener && typeof window !== 'undefined') {
      window.removeEventListener('message', listener);
    }
    this.listeners.delete(zoneId);
    this.iframes.delete(zoneId);
  }

  disposeAll(): void {
    for (const id of [...this.listeners.keys(), ...this.iframes.keys()]) {
      this.release(id);
    }
  }
}
