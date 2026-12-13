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
  private readonly iframes = new Map<string, { frame: HTMLIFrameElement; targetOrigin?: string }>();

  mount(container: HTMLElement | null, zoneId: string, opts: IframeRenderOptions): HTMLIFrameElement {
    this.release(zoneId);
    const iframe = document.createElement('iframe');
    let src: URL | undefined;
    try {
      const parsed = new URL(opts.src, document.baseURI);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
          !parsed.username && !parsed.password) src = parsed;
    } catch { /* Leave a blank frame for unsupported schemes or malformed URLs. */ }

    const playerOrigin = typeof window !== 'undefined' ? window.location?.origin : undefined;
    const targetOrigin = src && playerOrigin && src.origin !== playerOrigin &&
      src.origin === opts.allowedOrigin
      ? src.origin : undefined;
    const flags = new Set((opts.sandboxFlags ?? 'allow-scripts').split(/\s+/));
    // Same-origin scriptable content must never inherit the player's storage and DOM.
    const sandbox = flags.has('allow-scripts') ? 'allow-scripts' : '';
    iframe.setAttribute('sandbox', targetOrigin
      ? [sandbox, 'allow-same-origin'].filter(Boolean).join(' ')
      : sandbox);
    if (targetOrigin && opts.allowPermissions) {
      iframe.setAttribute('allow', opts.allowPermissions);
    }
    if (src) iframe.src = src.href;
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = '0';

    if (typeof window !== 'undefined' && targetOrigin && opts.onSdkMessage) {
      const listener = (ev: MessageEvent) => {
        if (!iframe.contentWindow || ev.source !== iframe.contentWindow ||
            ev.origin !== targetOrigin) return;
        const data = ev.data as { type?: string; payload?: unknown } | null;
        if (!data || typeof data.type !== 'string') return;
        if (!ALLOWED_SDK_MESSAGE_TYPES.has(data.type)) return;
        opts.onSdkMessage?.(data.type, data.payload);
      };
      window.addEventListener('message', listener);
      this.listeners.set(zoneId, listener);
    }
    this.iframes.set(zoneId, { frame: iframe, targetOrigin });

    if (container) {
      container.innerHTML = '';
      container.appendChild(iframe);
    }
    return iframe;
  }

  postMessageToAll(message: unknown): number {
    let sent = 0;
    for (const { frame: iframe, targetOrigin } of this.iframes.values()) {
      if (!targetOrigin) continue;
      try {
        if (iframe.contentWindow && typeof iframe.contentWindow.postMessage === 'function') {
          iframe.contentWindow.postMessage(message, targetOrigin);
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
    const frame = this.iframes.get(zoneId)?.frame;
    if (frame?.parentNode) frame.parentNode.removeChild(frame);
    this.iframes.delete(zoneId);
  }

  disposeAll(): void {
    for (const id of [...this.listeners.keys(), ...this.iframes.keys()]) {
      this.release(id);
    }
  }
}
