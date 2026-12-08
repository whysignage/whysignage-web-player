export interface WebScanProduct {
  barcode: string;
  sku?: string;
  name: string;
  price_cents: number;
  promo_price_cents?: number;
  stock_qty?: number;
}

export interface WebScanResult {
  barcode: string;
  found: boolean;
  product: WebScanProduct | null;
  latencyMs: number;
}

/**
 * USB HID keyboard-wedge barcode scanner detector + sub-20ms O(1) offline lookup engine.
 */
export class WebScanAndCheckEngine {
  private readonly catalog = new Map<string, WebScanProduct>();
  private buffer = '';
  private lastKeyAt = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeResult: WebScanResult | null = null;

  constructor(
    private readonly opts: {
      maxInterKeyMs?: number;
      minLength?: number;
      displayTimeoutMs?: number;
      onLookup?: (res: WebScanResult) => void;
      onIdle?: () => void;
    } = {},
  ) {}

  public loadCatalog(items: WebScanProduct[]): number {
    this.catalog.clear();
    for (const item of items) {
      const code = String(item.barcode || '').trim();
      if (code) this.catalog.set(code, item);
    }
    return this.catalog.size;
  }

  public getActiveResult(): WebScanResult | null {
    return this.activeResult;
  }

  public lookup(rawCode: string): WebScanResult {
    const t0 = performance.now();
    const barcode = String(rawCode || '').trim();
    const product = this.catalog.get(barcode) ?? null;
    const latencyMs = Math.max(0, Number((performance.now() - t0).toFixed(3)));

    const res: WebScanResult = {
      barcode,
      found: product !== null,
      product,
      latencyMs,
    };
    this.activeResult = res;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.activeResult = null;
      this.opts.onIdle?.();
    }, this.opts.displayTimeoutMs ?? 12000);
    this.opts.onLookup?.(res);
    return res;
  }

  public handleKeyEvent(key: string, nowMs: number = Date.now()): WebScanResult | null {
    const maxGap = this.opts.maxInterKeyMs ?? 60;
    const minLen = this.opts.minLength ?? 4;
    if (this.lastKeyAt > 0 && nowMs - this.lastKeyAt > maxGap) {
      this.buffer = '';
    }
    this.lastKeyAt = nowMs;

    if (key === 'Enter') {
      const code = this.buffer.trim();
      this.buffer = '';
      if (code.length >= minLen) {
        return this.lookup(code);
      }
      return null;
    }

    if (key.length === 1) {
      this.buffer += key;
    }
    return null;
  }

  public dispose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
