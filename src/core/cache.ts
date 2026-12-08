import { sha256 } from '@noble/hashes/sha2.js';

export interface TamperDetectedEvent {
  assetId: string;
  expectedSha256: string;
  actualSha256: string;
  detectedAtUtc: string;
}

export class TamperDetectedError extends Error {
  constructor(public readonly event: TamperDetectedEvent) {
    super(
      `TAMPER_DETECTED for ${event.assetId}: expected=${event.expectedSha256}, actual=${event.actualSha256}`,
    );
    this.name = 'TamperDetectedError';
  }
}

export interface CacheEntryMeta {
  sha256: string;
  sizeBytes: number;
  lastUsedMs: number;
}

export interface CacheStorageBackend {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export class MemoryCacheBackend implements CacheStorageBackend {
  private readonly store = new Map<string, Uint8Array>();

  async get(key: string): Promise<Uint8Array | null> {
    return this.store.get(key) ?? null;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.store.set(key, Uint8Array.from(bytes));
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async keys(): Promise<string[]> {
    return [...this.store.keys()];
  }
}

export class IndexedDbCacheBackend implements CacheStorageBackend {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(
    private readonly dbName = 'whysignage_web_cas_v2',
    private readonly storeName = 'blobs',
  ) {}

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.dbPromise;
  }

  async get(key: string): Promise<Uint8Array | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => {
        const val = req.result as Uint8Array | ArrayBuffer | undefined;
        if (!val) return resolve(null);
        resolve(val instanceof Uint8Array ? val : new Uint8Array(val));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(Uint8Array.from(bytes), key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async del(key: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async keys(): Promise<string[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).getAllKeys();
      req.onsuccess = () => resolve((req.result ?? []).map(String));
      req.onerror = () => reject(req.error);
    });
  }
}

export function sha256HexLower(bytes: Uint8Array): string {
  const digest = sha256(bytes);
  let out = '';
  for (let i = 0; i < digest.length; i++) {
    out += digest[i].toString(16).padStart(2, '0');
  }
  return out;
}

export interface OfflineCacheOptions {
  backend?: CacheStorageBackend;
  quotaBytes?: number;
  onQuotaWarning?: (code: 'STORAGE_QUOTA_WARNING', ratio: number) => void;
  onTamperDetected?: (ev: TamperDetectedEvent) => void | Promise<void>;
}

/**
 * Offline-First Content-Addressed Cache (IndexedDB on Smart TV/Browser, Memory fallback
 * in tests) implementing Pre-Playback SHA-256 verification and LRU eviction.
 */
export class OfflineMediaCache {
  private readonly backend: CacheStorageBackend;
  private readonly index = new Map<string, CacheEntryMeta>();
  private quotaBytes: number;
  private readonly onQuotaWarning?: (code: 'STORAGE_QUOTA_WARNING', ratio: number) => void;
  private readonly onTamperDetected?: (ev: TamperDetectedEvent) => void | Promise<void>;

  constructor(opts: OfflineCacheOptions = {}) {
    this.backend =
      opts.backend ??
      (typeof indexedDB !== 'undefined'
        ? new IndexedDbCacheBackend()
        : new MemoryCacheBackend());
    this.quotaBytes = opts.quotaBytes ?? 512 * 1024 * 1024;
    this.onQuotaWarning = opts.onQuotaWarning;
    this.onTamperDetected = opts.onTamperDetected;
  }

  async initStorageQuota(): Promise<number> {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      try {
        if (typeof navigator.storage.persist === 'function') {
          await navigator.storage.persist();
        }
        if (typeof navigator.storage.estimate === 'function') {
          const est = await navigator.storage.estimate();
          if (est.quota && est.quota > 0) {
            this.quotaBytes = est.quota;
          }
        }
      } catch {
        // Keep configured quota
      }
    }
    return this.quotaBytes;
  }

  get totalCachedBytes(): number {
    let sum = 0;
    for (const meta of this.index.values()) sum += meta.sizeBytes;
    return sum;
  }

  async has(expectedSha256: string): Promise<boolean> {
    const norm = expectedSha256.trim().toLowerCase();
    if (!norm) return false;
    return (await this.backend.get(norm)) !== null;
  }

  async deleteBlob(sha256Hex: string): Promise<void> {
    const norm = sha256Hex.trim().toLowerCase();
    if (!norm) return;
    await this.backend.del(norm);
    this.index.delete(norm);
  }

  async putVerifiedBlob(expectedSha256: string, bytes: Uint8Array): Promise<void> {
    const norm = expectedSha256.trim().toLowerCase();
    const actual = sha256HexLower(bytes);
    if (actual !== norm) {
      throw new TamperDetectedError({
        assetId: norm,
        expectedSha256: norm,
        actualSha256: actual,
        detectedAtUtc: new Date().toISOString(),
      });
    }
    await this.evictIfNeeded(bytes.length, new Set([norm]));
    await this.backend.put(norm, bytes);
    this.index.set(norm, {
      sha256: norm,
      sizeBytes: bytes.length,
      lastUsedMs: Date.now(),
    });
    const ratio = this.quotaBytes > 0 ? this.totalCachedBytes / this.quotaBytes : 0;
    if (ratio > 0.85) {
      this.onQuotaWarning?.('STORAGE_QUOTA_WARNING', ratio);
    }
  }

  /**
   * Pre-Playback Gate: recalculates SHA-256 on the cached bytes before exposing
   * the asset for playback. Corrupt blobs are immediately deleted and reported.
   */
  async verifyForPlayback(
    assetId: string,
    expectedSha256: string,
  ): Promise<Uint8Array | null> {
    const norm = expectedSha256.trim().toLowerCase();
    const bytes = await this.backend.get(norm);
    if (!bytes) return null;
    const actual = sha256HexLower(bytes);
    if (actual !== norm) {
      await this.backend.del(norm);
      this.index.delete(norm);
      const ev: TamperDetectedEvent = {
        assetId,
        expectedSha256: norm,
        actualSha256: actual,
        detectedAtUtc: new Date().toISOString(),
      };
      await this.onTamperDetected?.(ev);
      throw new TamperDetectedError(ev);
    }
    const existing = this.index.get(norm);
    this.index.set(norm, {
      sha256: norm,
      sizeBytes: existing?.sizeBytes ?? bytes.length,
      lastUsedMs: Date.now(),
    });
    return bytes;
  }

  private async evictIfNeeded(incomingBytes: number, pinned: Set<string>): Promise<void> {
    if (this.quotaBytes <= 0) return;
    if (this.totalCachedBytes + incomingBytes <= this.quotaBytes) return;
    const candidates = [...this.index.values()]
      .filter((m) => !pinned.has(m.sha256))
      .sort((a, b) => a.lastUsedMs - b.lastUsedMs);
    for (const c of candidates) {
      if (this.totalCachedBytes + incomingBytes <= this.quotaBytes) break;
      await this.backend.del(c.sha256);
      this.index.delete(c.sha256);
    }
  }
}
