const ALLOWED_SDK_MESSAGE_TYPES = new Set([
  'whysignage:ready',
  'whysignage:telemetry',
  'whysignage:next',
  'whysignage:log',
]);

export interface IframeRenderOptions {
  src: string;
  allowedOrigin?: string;
  sandboxFlags?: string;
  onSdkMessage?: (type: string, payload: unknown) => void;
}

/**
 * Sandboxed HTML5 / Plugin Widget iframe renderer with strict `postMessage` allowlist.
 */
export class IframeZoneRenderer {
  private readonly listeners = new Map<string, (ev: MessageEvent) => void>();

  mount(container: HTMLElement | null, zoneId: string, opts: IframeRenderOptions): HTMLIFrameElement {
    this.release(zoneId);
    const iframe = document.createElement('iframe');
    iframe.src = opts.src;
    iframe.setAttribute(
      'sandbox',
      opts.sandboxFlags ?? 'allow-scripts allow-same-origin',
    );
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

    if (container) {
      container.innerHTML = '';
      container.appendChild(iframe);
    }
    return iframe;
  }

  release(zoneId: string): void {
    const listener = this.listeners.get(zoneId);
    if (listener && typeof window !== 'undefined') {
      window.removeEventListener('message', listener);
    }
    this.listeners.delete(zoneId);
  }

  disposeAll(): void {
    for (const id of [...this.listeners.keys()]) {
      this.release(id);
    }
  }
}
