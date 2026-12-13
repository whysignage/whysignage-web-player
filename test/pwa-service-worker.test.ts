import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const origin = 'https://player.example';
const root = origin + '/screen/';
const canonical = root + 'index.html';
const source = readFileSync(new URL('../platforms/pwa/sw.js', import.meta.url), 'utf8');

function worker(active = false) {
  type Event = {
    request?: { url: string; mode: string; method: string };
    data?: { type: string };
    respondWith?: (p: Promise<unknown>) => void;
    waitUntil?: (p: Promise<unknown>) => void;
  };
  const handlers = new Map<string, (event: Event) => void>();
  const shell = { type: 'basic', ok: true, redirected: false, clone: vi.fn() };
  const match = vi.fn(async (key: unknown): Promise<unknown> => key === canonical ? shell : undefined);
  const put = vi.fn(async () => {});
  const addAll = vi.fn(async () => {});
  const open = vi.fn(async () => ({ match, put, addAll }));
  const deleteCache = vi.fn(async () => true);
  const keys = vi.fn(async () => ['whysignage-web-player-shell-v2.31.0', 'unrelated-app', 'whysignage-web-player-shell-v2.32.0-r1']);
  const fetch = vi.fn(async (): Promise<unknown> => { throw new Error('offline'); });
  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});
  runInNewContext(source, {
    URL, fetch, caches: { open, keys, delete: deleteCache },
    self: {
      location: new URL(root + 'sw.js'),
      registration: { active }, skipWaiting, clients: { claim },
      addEventListener: (name: string, handler: (event: Event) => void) => handlers.set(name, handler),
    },
  });
  const life = (name: string) => {
    let promise: Promise<unknown> | undefined;
    handlers.get(name)!({ waitUntil: (p) => { promise = p; } });
    return promise;
  };
  const request = (url: string, mode = 'navigate', method = 'GET') => {
    let response: Promise<unknown> | undefined;
    handlers.get('fetch')!({ request: { url, mode, method }, respondWith: (p) => { response = p; } });
    return response;
  };
  const authorizeUpdate = () => handlers.get('message')!({ data: { type: 'WHYSIGNAGE_SKIP_WAITING' } });
  return { shell, match, put, fetch, request, life, addAll, deleteCache, skipWaiting, claim, authorizeUpdate };
}

describe('PWA offline app shell', () => {
  it('serves the canonical shell for only the two entry paths without persisting the parameters', async () => {
    const w = worker();
    for (const path of ['', 'index.html']) {
      await expect(w.request(root + path + '?server_url=synthetic&enrollment_token=synthetic')).resolves.toBe(w.shell);
    }
    expect(w.match.mock.calls).toEqual([[canonical], [canonical]]);
    expect(w.put).not.toHaveBeenCalled();
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it('does not intercept arbitrary navigations, API traffic, cross-origin or parameterized subresources', () => {
    const w = worker();
    expect(w.request(root + 'unknown?x=1')).toBeUndefined();
    expect(w.request(root + 'assets/index-Synthetic.js')).toBeUndefined();
    expect(w.request(root + 'api/v1/test')).toBeUndefined();
    expect(w.request(root + 'api/v1/test', 'cors')).toBeUndefined();
    expect(w.request(root + 'assets/index-Synthetic.js?token=synthetic', 'cors')).toBeUndefined();
    expect(w.request(origin + '/assets/index-Synthetic.js', 'cors')).toBeUndefined();
    expect(w.request('https://other.example/screen/')).toBeUndefined();
    expect(w.request(root, 'navigate', 'POST')).toBeUndefined();
    expect(w.match).not.toHaveBeenCalled();
    expect(w.put).not.toHaveBeenCalled();
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it('fails without an offline shell and uses an unpersisted no-store fetch if online', async () => {
    const w = worker();
    w.match.mockResolvedValue(undefined);
    const url = root + '?enrollment_token=synthetic';
    await expect(w.request(url)).rejects.toThrow('offline');
    expect(w.fetch).toHaveBeenLastCalledWith({ url, mode: 'navigate', method: 'GET' }, { cache: 'no-store' });
    w.fetch.mockResolvedValue(w.shell);
    await expect(w.request(url)).resolves.toBe(w.shell);
    expect(w.put).not.toHaveBeenCalled();
  });

  it('keeps content-hashed runtime assets available after a warm startup', async () => {
    const w = worker();
    const clone = { body: 'bundle' };
    w.shell.clone.mockReturnValue(clone);
    w.fetch.mockResolvedValueOnce(w.shell);
    const url = root + 'chunks/pqc-mldsa-Synthetic.js';
    await expect(w.request(url, 'cors')).resolves.toBe(w.shell);
    expect(w.put).toHaveBeenCalledWith({ url, mode: 'cors', method: 'GET' }, clone);
  });

  it('stages an update until explicitly approved and preserves unrelated caches', async () => {
    const w = worker(true);
    await w.life('install');
    expect(w.addAll).toHaveBeenCalledWith(['./', './index.html', './manifest.webmanifest']);
    expect(w.skipWaiting).not.toHaveBeenCalled();
    w.authorizeUpdate();
    expect(w.skipWaiting).toHaveBeenCalledOnce();
    await w.life('activate');
    expect(w.deleteCache.mock.calls).toEqual([['whysignage-web-player-shell-v2.31.0']]);
    expect(w.claim).toHaveBeenCalledOnce();
  });
});
