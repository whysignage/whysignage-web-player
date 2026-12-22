const ALLOWED_SDK_MESSAGE_TYPES = new Set([
  'whysignage:ready',
  'whysignage:telemetry',
  'whysignage:next',
  'whysignage:log',
  'whysignage:widget_event',
  'whysignage:deeplink',
  'command',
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
        const data = ev.data as {
          type?: string;
          source?: string;
          id?: string;
          action?: string;
          payload?: unknown;
          deeplinkUri?: string;
        } | null;
        if (!data || typeof data.type !== 'string') return;
        if (!ALLOWED_SDK_MESSAGE_TYPES.has(data.type)) return;
        if (data.type === 'command') {
          if (data.source !== 'whysignage-sdk' || typeof data.action !== 'string' || !data.action) {
            return;
          }
          const uri = data.deeplinkUri;
          const supported = typeof uri === 'string' && (
            (data.action === 'playlist.switch' && uri.startsWith('whysignage://playlist/switch?')) ||
            (data.action === 'locale.set' && uri.startsWith('whysignage://locale/set?'))
          );
          if (supported) opts.onSdkMessage?.('whysignage:deeplink', { uri });
          if (typeof data.id === 'string' && data.id) {
            try {
              iframe.contentWindow.postMessage(
                {
                  type: 'response',
                  id: data.id,
                  ok: true,
                  result: { dispatched: supported, transport: 'postMessage' },
                },
                targetOrigin
              );
            } catch {
              // Ignore cross-origin frame errors during unload
            }
          }
          return;
        }
        opts.onSdkMessage?.(data.type, data.payload);
        if (data.type === 'whysignage:widget_event' && typeof data.id === 'string') {
          iframe.contentWindow.postMessage({ type: 'response', id: data.id, ok: true }, targetOrigin);
        }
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
