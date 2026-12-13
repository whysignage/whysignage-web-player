import { describe, expect, it, vi } from 'vitest';
import {
  detectDeviceCapabilities,
  IframeZoneRenderer,
  MemoryCacheBackend,
  MultizoneCompositor,
  OfflineMediaCache,
  SntpClock,
  VideoPool,
  findWayfinderRoute,
  WayfinderZoneRenderer,
  type WayfinderBuilding,
  type WayfinderPOI,
  type WayfinderRouteResult,
} from '../src/index';

interface FakeElement {
  tagName: string;
  contentWindow?: object;
  children: FakeElement[];
  parentNode: FakeElement | null;
  dataset: Record<string, string>;
  style: Record<string, string>;
  attributes: Record<string, string>;
  listeners: Record<string, Array<(ev: unknown) => void>>;
  onclick: (() => void) | null;
  type?: string;
  placeholder?: string;
  value?: string;
  src?: string;
  alt?: string;
  dir?: string;
  _textContent: string;
  textContent: string;
  innerHTML: string;
  append: (...nodes: FakeElement[]) => void;
  appendChild: (node: FakeElement) => FakeElement;
  removeChild: (node: FakeElement) => FakeElement;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | undefined;
  addEventListener: (ev: string, fn: (ev: unknown) => void) => void;
}

function createFakeDOM() {
  const created: FakeElement[] = [];
  const makeEl = (tagName: string): FakeElement => {
    const el: FakeElement = {
      tagName: tagName.toLowerCase(),
      contentWindow: tagName === 'iframe' ? {} : undefined,
      children: [],
      parentNode: null,
      dataset: {},
      style: {},
      attributes: {},
      listeners: {},
      onclick: null,
      _textContent: '',
      get textContent() {
        return el._textContent;
      },
      set textContent(v: string) {
        el._textContent = v;
      },
      get innerHTML() {
        return '';
      },
      set innerHTML(v: string) {
        if (v === '') {
          for (const ch of el.children) ch.parentNode = null;
          el.children = [];
        }
      },
      append: (...nodes: FakeElement[]) => {
        for (const n of nodes) el.appendChild(n);
      },
      appendChild: (node: FakeElement) => {
        node.parentNode = el;
        el.children.push(node);
        return node;
      },
      removeChild: (node: FakeElement) => {
        el.children = el.children.filter((c) => c !== node);
        node.parentNode = null;
        return node;
      },
      setAttribute: (k: string, v: string) => {
        el.attributes[k] = v;
      },
      getAttribute: (k: string) => el.attributes[k],
      addEventListener: (ev: string, fn: (ev: unknown) => void) => {
        el.listeners[ev] = el.listeners[ev] ?? [];
        el.listeners[ev].push(fn);
      },
    };
    created.push(el);
    return el;
  };

  const windowListeners: Record<string, Array<(ev: unknown) => void>> = {};
  const fakeDoc = {
    createElement: (tag: string) => makeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeEl(tag),
  };
  const fakeWindow = {
    location: { origin: 'https://player.local' },
    addEventListener: (ev: string, fn: (ev: unknown) => void) => {
      windowListeners[ev] = windowListeners[ev] ?? [];
      windowListeners[ev].push(fn);
    },
    removeEventListener: (ev: string, fn: (ev: unknown) => void) => {
      windowListeners[ev] = (windowListeners[ev] ?? []).filter((f) => f !== fn);
    },
    dispatchMessage: (ev: unknown) => {
      for (const fn of [...(windowListeners['message'] ?? [])]) {
        fn(ev);
      }
    },
  };

  return { makeEl, created, fakeDoc, fakeWindow };
}

function findAll(root: FakeElement, pred: (e: FakeElement) => boolean): FakeElement[] {
  const out: FakeElement[] = [];
  if (pred(root)) out.push(root);
  for (const ch of root.children) out.push(...findAll(ch, pred));
  return out;
}

function buildTestBuilding(): WayfinderBuilding {
  return {
    id: 'bldg-hq',
    name: 'HQ Building',
    default_locale: 'it',
    floors: [
      { id: 'f0', level: 0, label: 'PT', width_m: 60, height_m: 40, svg_data: '<svg></svg>' },
      { id: 'f1', level: 1, label: 'P1', width_m: 60, height_m: 40 },
    ],
    nodes: [
      { id: 'kiosk', floor_id: 'f0', x: 0, y: 0, kind: 'kiosk', accessible: true },
      { id: 'stairs0', floor_id: 'f0', x: 10, y: 0, kind: 'stairs', accessible: false },
      { id: 'stairs1', floor_id: 'f1', x: 10, y: 0, kind: 'stairs', accessible: false },
      { id: 'elev0', floor_id: 'f0', x: 0, y: 20, kind: 'elevator', accessible: true },
      { id: 'elev1', floor_id: 'f1', x: 0, y: 20, kind: 'elevator', accessible: true },
      { id: 'dest', floor_id: 'f1', x: 20, y: 10, kind: 'poi', accessible: true },
    ],
    edges: [
      { id: 'e1', from_node_id: 'kiosk', to_node_id: 'stairs0', distance_m: 10, accessible: true, bidirectional: true, kind: 'walk' },
      { id: 'e2', from_node_id: 'stairs0', to_node_id: 'stairs1', distance_m: 4, accessible: false, bidirectional: true, kind: 'stairs' },
      { id: 'e3', from_node_id: 'stairs1', to_node_id: 'dest', distance_m: 15, accessible: true, bidirectional: true, kind: 'walk' },
      { id: 'e4', from_node_id: 'kiosk', to_node_id: 'elev0', distance_m: 20, accessible: true, bidirectional: true, kind: 'walk' },
      { id: 'e5', from_node_id: 'elev0', to_node_id: 'elev1', distance_m: 5, accessible: true, bidirectional: true, kind: 'elevator' },
      { id: 'e6', from_node_id: 'elev1', to_node_id: 'dest', distance_m: 23, accessible: true, bidirectional: true, kind: 'walk' },
    ],
    pois: [
      {
        id: 'poi-aud',
        node_id: 'dest',
        floor_id: 'f1',
        name: 'Auditorium',
        i18n_names: { it: 'Sala Auditorium', ja: '講堂', ar: 'قاعة المحاضرات' },
      },
    ],
  };
}

describe('v2.45 Web Player Wayfinder & SDK Bridge', () => {
  it('computes multi-floor A* shortest stairs path and PMR accessible elevator path', () => {
    const building = buildTestBuilding();

    const shortest = findWayfinderRoute(building, {
      fromNodeId: 'kiosk',
      toPoiId: 'poi-aud',
      accessibleOnly: false,
    });
    expect(shortest).not.toBeNull();
    expect(shortest?.total_distance_m).toBe(29);
    expect(shortest?.node_ids).toContain('stairs0');
    expect(shortest?.floors_traversed).toEqual(['f0', 'f1']);

    const accessible = findWayfinderRoute(building, {
      fromNodeId: 'kiosk',
      toPoiId: 'poi-aud',
      accessibleOnly: true,
    });
    expect(accessible).not.toBeNull();
    expect(accessible?.total_distance_m).toBe(48);
    expect(accessible?.node_ids).toContain('elev0');
    expect(accessible?.node_ids).not.toContain('stairs0');
    expect(accessible?.floors_traversed).toEqual(['f0', 'f1']);
  });

  it('mounts embedded Wayfinder UI with i18n, RTL, SVG overlay, POI routing, PMR toggle, and PWA fallback', () => {
    const dom = createFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = dom.fakeDoc;

    try {
      const building = buildTestBuilding();
      const renderer = new WayfinderZoneRenderer();
      const routesSelected: Array<{ poi: WayfinderPOI; route: WayfinderRouteResult | null }> = [];

      const containerAr = dom.makeEl('div') as unknown as HTMLElement;
      const rootAr = renderer.mount(containerAr, 'zone-ar', {
        building,
        serverBaseUrl: 'https://signage.local',
        locale: 'ar',
        onRouteSelected: (poi, route) => routesSelected.push({ poi, route }),
      }) as unknown as FakeElement;

      expect(rootAr.dataset.wayfinderBuildingId).toBe('bldg-hq');
      expect(rootAr.dir).toBe('rtl');
      expect(findAll(rootAr, (e) => e.tagName === 'svg').length).toBeGreaterThan(0);

      // Localized Arabic POI name + route button click + QR handoff URL
      const routeBtn = findAll(rootAr, (e) => e.tagName === 'button' && e.textContent === 'مسار')[0];
      expect(routeBtn).toBeDefined();
      routeBtn.onclick?.();

      expect(routesSelected).toHaveLength(1);
      expect(routesSelected[0].route?.accessible_only).toBe(false);
      expect(routesSelected[0].route?.total_distance_m).toBe(29);

      const qrImg = findAll(
        rootAr,
        (e) => e.tagName === 'img' && (e.src ?? '').includes('/api/v1/public/wayfinder/bldg-hq/qr.svg'),
      )[0];
      expect(qrImg).toBeDefined();

      // Click PMR toggle button -> recalculates accessible elevator route
      const pmrBtn = findAll(rootAr, (e) => e.tagName === 'button' && e.textContent === 'مسار ميسّر')[0];
      expect(pmrBtn).toBeDefined();
      for (const fn of pmrBtn.listeners['click'] ?? []) fn({});
      expect(routesSelected).toHaveLength(2);
      expect(routesSelected[1].route?.accessible_only).toBe(true);
      expect(routesSelected[1].route?.total_distance_m).toBe(48);

      // Japanese LTR locale + localized POI
      const rootJa = renderer.mount(null, 'zone-ja', {
        building,
        locale: 'ja',
      }) as unknown as FakeElement;
      expect(rootJa.dir).toBe('ltr');
      expect(findAll(rootJa, (e) => e.tagName === 'strong' && e.textContent === '講堂').length).toBe(1);

      // No embedded building + serverBaseUrl -> iframe to /wayfinder/pwa/{buildingId}
      const pwaFrame = renderer.mount(null, 'zone-pwa', {
        buildingId: 'bldg-hq',
        serverBaseUrl: 'https://signage.local/',
        locale: 'it',
      }) as unknown as FakeElement;
      expect(pwaFrame.tagName).toBe('iframe');
      expect(pwaFrame.src).toBe('https://signage.local/wayfinder/pwa/bldg-hq?locale=it');

      renderer.disposeAll();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('dispatches wayfinder zone items through MultizoneCompositor and cleans up on dispose', async () => {
    const dom = createFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = dom.fakeDoc;

    try {
      const building = buildTestBuilding();
      const wayfinderRenderer = new WayfinderZoneRenderer();
      const mountSpy = vi.spyOn(wayfinderRenderer, 'mount');
      const disposeSpy = vi.spyOn(wayfinderRenderer, 'disposeAll');

      const compositor = new MultizoneCompositor({
        capabilities: detectDeviceCapabilities({ userAgent: 'Mozilla/5.0 Chrome/126' }),
        cache: new OfflineMediaCache({ backend: new MemoryCacheBackend() }),
        clock: new SntpClock(5),
        videoPool: new VideoPool({ maxConcurrentVideos: 1 }),
        wayfinderRenderer,
        wayfinderBuildingsById: { 'bldg-hq': building },
        serverBaseUrl: 'https://signage.local',
        locale: 'it',
      });

      const root = dom.makeEl('div') as unknown as HTMLElement;
      await compositor.renderZones(root, [
        {
          zoneId: 'z-wf',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          zIndex: 1,
          items: [
            {
              assetId: 'wf-1',
              type: 'wayfinder',
              url: '/wayfinder/pwa/bldg-hq',
              durationMs: 30_000,
              wayfinderBuildingId: 'bldg-hq',
            },
          ],
        },
      ]);

      expect(mountSpy).toHaveBeenCalledTimes(1);
      expect(mountSpy.mock.calls[0][1]).toBe('z-wf');
      expect(mountSpy.mock.calls[0][2].building?.id).toBe('bldg-hq');
      expect(mountSpy.mock.calls[0][2].locale).toBe('it');

      compositor.dispose();
      expect(disposeSpy).toHaveBeenCalled();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('IframeZoneRenderer passes allow attribute and filters SDK postMessage events', () => {
    const dom = createFakeDOM();
    const origDoc = (globalThis as { document?: unknown }).document;
    const origWin = (globalThis as { window?: unknown }).window;
    (globalThis as { document?: unknown }).document = dom.fakeDoc;
    (globalThis as { window?: unknown }).window = dom.fakeWindow;

    try {
      const received: Array<{ type: string; payload: unknown }> = [];
      const renderer = new IframeZoneRenderer();
      const frame = renderer.mount(null, 'z-ai', {
        src: 'https://plugin.local/voice/index.html',
        allowedOrigin: 'https://plugin.local',
        allowPermissions: 'microphone; camera',
        onSdkMessage: (type, payload) => received.push({ type, payload }),
      }) as unknown as FakeElement;

      expect(frame.getAttribute('allow')).toBe('microphone; camera');

      dom.fakeWindow.dispatchMessage({
        origin: 'https://plugin.local',
        source: frame.contentWindow,
        data: { type: 'whysignage:widget_event', payload: { intent: 'wayfinder:bldg-hq' } },
      });
      dom.fakeWindow.dispatchMessage({
        origin: 'https://plugin.local',
        source: frame.contentWindow,
        data: { type: 'whysignage:deeplink', payload: { url: 'whysignage://locale/set?lang=it' } },
      });
      dom.fakeWindow.dispatchMessage({
        origin: 'https://plugin.local',
        source: frame.contentWindow,
        data: { type: 'evil:arbitrary_event', payload: {} },
      });

      expect(received).toEqual([
        { type: 'whysignage:widget_event', payload: { intent: 'wayfinder:bldg-hq' } },
        { type: 'whysignage:deeplink', payload: { url: 'whysignage://locale/set?lang=it' } },
      ]);

      renderer.disposeAll();
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
      (globalThis as { window?: unknown }).window = origWin;
    }
  });
});
