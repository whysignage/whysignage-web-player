import type { WebPlayerLocale } from '../ui/i18n';

export interface WayfinderFloor {
  id: string;
  level: number;
  label: string;
  svg_data?: string;
  width_m: number;
  height_m: number;
}

export interface WayfinderNavNode {
  id: string;
  floor_id: string;
  x: number;
  y: number;
  kind: string;
  accessible: boolean;
  label?: string;
}

export interface WayfinderNavEdge {
  id: string;
  from_node_id: string;
  to_node_id: string;
  distance_m: number;
  accessible: boolean;
  bidirectional: boolean;
  kind?: string;
}

export interface WayfinderPOI {
  id: string;
  node_id: string;
  floor_id: string;
  name: string;
  category?: string;
  description?: string;
  i18n_names?: Record<string, string>;
}

export interface WayfinderBuilding {
  id: string;
  name: string;
  default_locale?: string;
  floors: WayfinderFloor[];
  nodes: WayfinderNavNode[];
  edges: WayfinderNavEdge[];
  pois: WayfinderPOI[];
}

export interface WayfinderRouteStep {
  from_node_id: string;
  to_node_id: string;
  floor_id: string;
  to_floor_id: string;
  kind: string;
  distance_m: number;
}

export interface WayfinderRouteResult {
  building_id: string;
  from_node_id: string;
  to_node_id: string;
  accessible_only: boolean;
  node_ids: string[];
  steps: WayfinderRouteStep[];
  floors_traversed: string[];
  total_distance_m: number;
  estimated_walk_sec: number;
}

export interface WayfinderStrings {
  title: string;
  searchPlaceholder: string;
  accessibleToggle: string;
  routeAction: string;
  qrPrompt: string;
  distanceLabel: string;
  walkSecSuffix: string;
  noRoute: string;
  waitingSync: string;
}

export const WAYFINDER_I18N: Record<WebPlayerLocale, WayfinderStrings> = {
  it: {
    title: 'Mappa Wayfinder',
    searchPlaceholder: 'Cerca destinazione...',
    accessibleToggle: 'Percorso PMR / Ascensori',
    routeAction: 'Calcola percorso',
    qrPrompt: 'Scansiona per continuare sul telefono',
    distanceLabel: 'Distanza',
    walkSecSuffix: 's a piedi',
    noRoute: 'Nessun percorso disponibile',
    waitingSync: 'Edificio in attesa di sincronizzazione',
  },
  en: {
    title: 'Wayfinder Map',
    searchPlaceholder: 'Search destination...',
    accessibleToggle: 'Accessible Route (Step-Free)',
    routeAction: 'Route',
    qrPrompt: 'Scan to continue on phone',
    distanceLabel: 'Distance',
    walkSecSuffix: 's walk',
    noRoute: 'No route available',
    waitingSync: 'Building waiting for sync',
  },
  es: {
    title: 'Mapa Wayfinder',
    searchPlaceholder: 'Buscar destino...',
    accessibleToggle: 'Ruta accesible',
    routeAction: 'Ruta',
    qrPrompt: 'Escanea para seguir en el móvil',
    distanceLabel: 'Distancia',
    walkSecSuffix: 's a pie',
    noRoute: 'No hay ruta disponible',
    waitingSync: 'Edificio pendiente de sincronización',
  },
  fr: {
    title: 'Carte Wayfinder',
    searchPlaceholder: 'Rechercher une destination...',
    accessibleToggle: 'Itinéraire PMR',
    routeAction: 'Itinéraire',
    qrPrompt: 'Scannez pour continuer sur mobile',
    distanceLabel: 'Distance',
    walkSecSuffix: 's à pied',
    noRoute: 'Aucun itinéraire disponible',
    waitingSync: 'Bâtiment en attente de synchronisation',
  },
  de: {
    title: 'Wayfinder-Karte',
    searchPlaceholder: 'Ziel suchen...',
    accessibleToggle: 'Barrierefreie Route',
    routeAction: 'Route',
    qrPrompt: 'Scannen für Handy-Navigation',
    distanceLabel: 'Entfernung',
    walkSecSuffix: 's Fußweg',
    noRoute: 'Keine Route verfügbar',
    waitingSync: 'Gebäude wartet auf Synchronisierung',
  },
  'pt-PT': {
    title: 'Mapa Wayfinder',
    searchPlaceholder: 'Procurar destino...',
    accessibleToggle: 'Percurso acessível',
    routeAction: 'Rota',
    qrPrompt: 'Leia para continuar no telemóvel',
    distanceLabel: 'Distância',
    walkSecSuffix: 's a pé',
    noRoute: 'Nenhum percurso disponível',
    waitingSync: 'Edifício a aguardar sincronização',
  },
  'pt-BR': {
    title: 'Mapa Wayfinder',
    searchPlaceholder: 'Buscar destino...',
    accessibleToggle: 'Rota acessível',
    routeAction: 'Rota',
    qrPrompt: 'Escaneie para seguir no celular',
    distanceLabel: 'Distância',
    walkSecSuffix: 's a pé',
    noRoute: 'Nenhuma rota disponível',
    waitingSync: 'Edifício aguardando sincronização',
  },
  pl: {
    title: 'Mapa Wayfinder',
    searchPlaceholder: 'Szukaj celu...',
    accessibleToggle: 'Trasa dostępna',
    routeAction: 'Trasa',
    qrPrompt: 'Zeskanuj, aby kontynuować w telefonie',
    distanceLabel: 'Dystans',
    walkSecSuffix: 's pieszo',
    noRoute: 'Brak dostępnej trasy',
    waitingSync: 'Budynek oczekuje na synchronizację',
  },
  ru: {
    title: 'Карта Wayfinder',
    searchPlaceholder: 'Поиск места...',
    accessibleToggle: 'Доступный маршрут',
    routeAction: 'Маршрут',
    qrPrompt: 'Сканируйте для телефона',
    distanceLabel: 'Дистанция',
    walkSecSuffix: 'с пешком',
    noRoute: 'Маршрут не найден',
    waitingSync: 'Здание ожидает синхронизации',
  },
  zh: {
    title: 'Wayfinder 导览地图',
    searchPlaceholder: '搜索目的地...',
    accessibleToggle: '无障碍路线',
    routeAction: '导航',
    qrPrompt: '扫码在手机上继续',
    distanceLabel: '距离',
    walkSecSuffix: '秒步行',
    noRoute: '暂无可用路线',
    waitingSync: '建筑数据等待同步',
  },
  hi: {
    title: 'Wayfinder मानचित्र',
    searchPlaceholder: 'गंतव्य खोजें...',
    accessibleToggle: 'सुगम मार्ग',
    routeAction: 'मार्ग',
    qrPrompt: 'फ़ोन पर जारी रखने के लिए स्कैन करें',
    distanceLabel: 'दूरी',
    walkSecSuffix: 'सेकंड पैदल',
    noRoute: 'कोई मार्ग उपलब्ध नहीं है',
    waitingSync: 'भवन सिंक की प्रतीक्षा में',
  },
  ja: {
    title: 'Wayfinder マップ',
    searchPlaceholder: '目的地を検索...',
    accessibleToggle: 'バリアフリールート',
    routeAction: '案内',
    qrPrompt: 'QRでスマホに引き継ぐ',
    distanceLabel: '距離',
    walkSecSuffix: '秒（徒歩）',
    noRoute: '利用可能なルートがありません',
    waitingSync: '建物データ同期待機中',
  },
  ar: {
    title: 'خريطة Wayfinder',
    searchPlaceholder: 'ابحث عن الوجهة...',
    accessibleToggle: 'مسار ميسّر',
    routeAction: 'مسار',
    qrPrompt: 'امسح للمتابعة على الهاتف',
    distanceLabel: 'المسافة',
    walkSecSuffix: 'ثانية مشياً',
    noRoute: 'لا يوجد مسار متاح',
    waitingSync: 'المبنى بانتظار المزامنة',
  },
  he: {
    title: 'מפת Wayfinder',
    searchPlaceholder: 'חפש יעד...',
    accessibleToggle: 'מסלול נגיש',
    routeAction: 'מסלול',
    qrPrompt: 'סרוק להמשך בנייד',
    distanceLabel: 'מרחק',
    walkSecSuffix: 'שניות הליכה',
    noRoute: 'לא נמצא מסלול זמין',
    waitingSync: 'הבניין ממתין לסנכרון',
  },
};

export function findWayfinderRoute(
  building: WayfinderBuilding,
  req: {
    fromNodeId: string;
    toNodeId?: string;
    toPoiId?: string;
    accessibleOnly?: boolean;
  },
): WayfinderRouteResult | null {
  const nodesById = new Map<string, WayfinderNavNode>();
  for (const n of building.nodes) {
    nodesById.set(n.id, n);
  }
  let targetNodeId = req.toNodeId ?? '';
  if (!targetNodeId && req.toPoiId) {
    const poi = building.pois.find((p) => p.id === req.toPoiId);
    if (poi) targetNodeId = poi.node_id;
  }
  const accessibleOnly = Boolean(req.accessibleOnly);
  const startNode = nodesById.get(req.fromNodeId);
  const endNode = nodesById.get(targetNodeId);
  if (!startNode || !endNode) return null;
  if (accessibleOnly && (!startNode.accessible || !endNode.accessible)) return null;

  interface AdjEdge {
    to: string;
    distanceM: number;
    kind: string;
  }
  const adj = new Map<string, AdjEdge[]>();
  for (const n of building.nodes) adj.set(n.id, []);

  for (const e of building.edges) {
    if (accessibleOnly && !e.accessible) continue;
    const u = nodesById.get(e.from_node_id);
    const v = nodesById.get(e.to_node_id);
    if (!u || !v) continue;
    if (accessibleOnly && (!u.accessible || !v.accessible)) continue;
    const dist = e.distance_m > 0 ? e.distance_m : 1;
    adj.get(u.id)!.push({ to: v.id, distanceM: dist, kind: e.kind || 'walk' });
    if (e.bidirectional) {
      adj.get(v.id)!.push({ to: u.id, distanceM: dist, kind: e.kind || 'walk' });
    }
  }

  const floorLevel = new Map<string, number>(
    building.floors.map((f) => [f.id, f.level]),
  );
  const heuristic = (nodeId: string): number => {
    const a = nodesById.get(nodeId);
    if (!a) return 0;
    const dx = a.x - endNode.x;
    const dy = a.y - endNode.y;
    const df = Math.abs((floorLevel.get(a.floor_id) ?? 0) - (floorLevel.get(endNode.floor_id) ?? 0));
    return Math.hypot(dx, dy) + df * 4;
  };

  const open = new Set<string>([startNode.id]);
  const closed = new Set<string>();
  const cameFrom = new Map<string, { prev: string; edge: AdjEdge }>();
  const gScore = new Map<string, number>([[startNode.id, 0]]);
  const fScore = new Map<string, number>([[startNode.id, heuristic(startNode.id)]]);

  while (open.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }
    if (!current) break;
    if (current === endNode.id) {
      const nodeIds: string[] = [current];
      const steps: WayfinderRouteStep[] = [];
      let cursor = current;
      while (cameFrom.has(cursor)) {
        const prevEntry = cameFrom.get(cursor)!;
        const fromN = nodesById.get(prevEntry.prev)!;
        const toN = nodesById.get(cursor)!;
        steps.unshift({
          from_node_id: fromN.id,
          to_node_id: toN.id,
          floor_id: fromN.floor_id,
          to_floor_id: toN.floor_id,
          kind: prevEntry.edge.kind,
          distance_m: prevEntry.edge.distanceM,
        });
        nodeIds.unshift(prevEntry.prev);
        cursor = prevEntry.prev;
      }
      const floorsTraversed: string[] = [];
      for (const nid of nodeIds) {
        const fid = nodesById.get(nid)?.floor_id ?? '';
        if (fid && !floorsTraversed.includes(fid)) floorsTraversed.push(fid);
      }
      const totalDistanceM = gScore.get(endNode.id) ?? 0;
      return {
        building_id: building.id,
        from_node_id: startNode.id,
        to_node_id: endNode.id,
        accessible_only: accessibleOnly,
        node_ids: nodeIds,
        steps,
        floors_traversed: floorsTraversed,
        total_distance_m: totalDistanceM,
        estimated_walk_sec: Math.max(1, Math.round(totalDistanceM / 1.2)),
      };
    }

    open.delete(current);
    closed.add(current);
    const curG = gScore.get(current) ?? Infinity;
    for (const edge of adj.get(current) ?? []) {
      if (closed.has(edge.to)) continue;
      const tentativeG = curG + edge.distanceM;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, { prev: current, edge });
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + heuristic(edge.to));
        open.add(edge.to);
      }
    }
  }
  return null;
}

export interface WayfinderMountOptions {
  building?: WayfinderBuilding;
  buildingId?: string;
  serverBaseUrl?: string;
  locale?: WebPlayerLocale;
  onRouteSelected?: (poi: WayfinderPOI, route: WayfinderRouteResult | null) => void;
}

export class WayfinderZoneRenderer {
  private readonly mountedRoots = new Map<string, HTMLElement>();

  mount(
    container: HTMLElement | null,
    zoneId: string,
    opts: WayfinderMountOptions,
  ): HTMLElement | null {
    this.release(zoneId);
    if (typeof document === 'undefined') return null;

    const locale: WebPlayerLocale =
      opts.locale && WAYFINDER_I18N[opts.locale] ? opts.locale : 'en';
    const strings = WAYFINDER_I18N[locale];
    const cleanBase = (opts.serverBaseUrl ?? '').replace(/\/+$/, '');

    // If no offline building graph is embedded yet, render the live PWA view when serverBaseUrl is known
    if (!opts.building) {
      if (opts.buildingId && cleanBase) {
        const frame = document.createElement('iframe');
        frame.src = `${cleanBase}/wayfinder/pwa/${encodeURIComponent(opts.buildingId)}?locale=${encodeURIComponent(locale)}`;
        frame.style.width = '100%';
        frame.style.height = '100%';
        frame.style.border = '0';
        // Wayfinder's fixed live route is a display fallback, not an SDK bridge.
        // Do not share the player's cookies or storage on same-origin installs.
        frame.setAttribute('sandbox', 'allow-scripts');
        if (container) {
          container.innerHTML = '';
          container.appendChild(frame);
        }
        this.mountedRoots.set(zoneId, frame);
        return frame;
      }
      const placeholder = document.createElement('div');
      placeholder.dataset.wayfinderState = 'waiting_sync';
      placeholder.style.cssText =
        'width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#070b14;color:#f8fafc;font-family:system-ui,sans-serif;padding:16px;box-sizing:border-box';
      placeholder.textContent = `${strings.title}: ${strings.waitingSync}`;
      if (container) {
        container.innerHTML = '';
        container.appendChild(placeholder);
      }
      this.mountedRoots.set(zoneId, placeholder);
      return placeholder;
    }

    const building = opts.building;
    const root = document.createElement('div');
    root.dataset.wayfinderBuildingId = building.id;
    root.dir = locale === 'ar' || locale === 'he' ? 'rtl' : 'ltr';
    root.style.cssText =
      'width:100%;height:100%;display:flex;flex-direction:column;gap:10px;padding:14px;box-sizing:border-box;background:#070b14;color:#f8fafc;font-family:system-ui,sans-serif;overflow:auto';

    let activeFloorId = building.floors[0]?.id ?? '';
    let accessibleOnly = false;
    let searchQuery = '';
    let activeRoute: WayfinderRouteResult | null = null;
    let selectedPoi: WayfinderPOI | null = null;

    const header = document.createElement('div');
    header.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap';
    const titleEl = document.createElement('strong');
    titleEl.textContent = building.name || strings.title;
    const summaryEl = document.createElement('span');
    summaryEl.dataset.wayfinderSummary = 'true';
    summaryEl.style.cssText = 'font-size:12px;color:#38bdf8';
    header.append(titleEl, summaryEl);

    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;align-items:center';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = strings.searchPlaceholder;
    searchInput.style.cssText =
      'flex:1;min-width:140px;padding:7px 10px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#f8fafc';
    const pmrBtn = document.createElement('button');
    pmrBtn.type = 'button';
    pmrBtn.textContent = strings.accessibleToggle;
    pmrBtn.style.cssText =
      'padding:7px 12px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-weight:600';
    controls.append(searchInput, pmrBtn);

    const floorTabs = document.createElement('div');
    floorTabs.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';

    const mapWrap = document.createElement('div');
    mapWrap.style.cssText =
      'position:relative;min-height:180px;flex:1;background:#020617;border:1px solid #1e293b;border-radius:12px;overflow:hidden';

    const poiGrid = document.createElement('div');
    poiGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px';

    const qrBar = document.createElement('div');
    qrBar.style.cssText =
      'display:none;align-items:center;gap:10px;background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:8px';

    const kioskNode =
      building.nodes.find((n) => n.kind === 'kiosk') ?? building.nodes[0];

    const renderMap = () => {
      floorTabs.innerHTML = '';
      mapWrap.innerHTML = '';
      const floor =
        building.floors.find((f) => f.id === activeFloorId) ?? building.floors[0];
      if (!floor) return;
      activeFloorId = floor.id;

      for (const fl of building.floors) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.textContent = fl.label || fl.id;
        tab.style.cssText = `padding:5px 10px;border-radius:6px;border:1px solid ${fl.id === floor.id ? '#38bdf8' : '#334155'};background:${fl.id === floor.id ? '#0284c7' : '#0f172a'};color:#fff;font-size:12px;cursor:pointer`;
        tab.onclick = () => {
          activeFloorId = fl.id;
          renderMap();
        };
        floorTabs.appendChild(tab);
      }

      if (floor.svg_data) {
        const img = document.createElement('img');
        img.alt = floor.label || floor.id;
        img.src = floor.svg_data.startsWith('data:')
          ? floor.svg_data
          : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(floor.svg_data)}`;
        img.style.cssText =
          'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:0.72';
        mapWrap.appendChild(img);
      }

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${floor.width_m || 60} ${floor.height_m || 40}`);
      svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
      const nodesById = new Map(building.nodes.map((n) => [n.id, n]));
      const routeSet = new Set(activeRoute?.node_ids ?? []);

      for (const e of building.edges) {
        const u = nodesById.get(e.from_node_id);
        const v = nodesById.get(e.to_node_id);
        if (!u || !v || u.floor_id !== floor.id || v.floor_id !== floor.id) continue;
        const onRoute = routeSet.has(u.id) && routeSet.has(v.id);
        const line = document.createElementNS(svgNS, 'line');
        line.setAttribute('x1', String(u.x));
        line.setAttribute('y1', String(u.y));
        line.setAttribute('x2', String(v.x));
        line.setAttribute('y2', String(v.y));
        line.setAttribute('stroke', onRoute ? '#38bdf8' : '#334155');
        line.setAttribute('stroke-width', onRoute ? '1.1' : '0.4');
        svg.appendChild(line);
      }
      for (const n of building.nodes) {
        if (n.floor_id !== floor.id) continue;
        const circle = document.createElementNS(svgNS, 'circle');
        circle.setAttribute('cx', String(n.x));
        circle.setAttribute('cy', String(n.y));
        circle.setAttribute('r', routeSet.has(n.id) ? '1.35' : '0.9');
        circle.setAttribute(
          'fill',
          n.kind === 'kiosk' ? '#22c55e' : n.kind === 'elevator' ? '#a855f7' : '#38bdf8',
        );
        svg.appendChild(circle);
      }
      mapWrap.appendChild(svg);
    };

    const renderPois = () => {
      poiGrid.innerHTML = '';
      const q = searchQuery.trim().toLowerCase();
      for (const poi of building.pois) {
        const localizedName = poi.i18n_names?.[locale] || poi.name;
        if (q && !localizedName.toLowerCase().includes(q)) continue;
        const card = document.createElement('div');
        card.style.cssText =
          'background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:10px;display:flex;justify-content:space-between;align-items:center;gap:8px';
        const lbl = document.createElement('strong');
        lbl.textContent = localizedName;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = strings.routeAction;
        btn.style.cssText =
          'padding:6px 10px;border-radius:6px;border:0;background:#0284c7;color:#fff;font-weight:700;cursor:pointer';
        btn.onclick = () => selectPoi(poi);
        card.append(lbl, btn);
        poiGrid.appendChild(card);
      }
    };

    const selectPoi = (poi: WayfinderPOI) => {
      selectedPoi = poi;
      if (!kioskNode) return;
      activeRoute = findWayfinderRoute(building, {
        fromNodeId: kioskNode.id,
        toNodeId: poi.node_id,
        accessibleOnly,
      });
      activeFloorId = poi.floor_id || activeFloorId;
      summaryEl.textContent = activeRoute
        ? `${strings.distanceLabel}: ${activeRoute.total_distance_m.toFixed(1)} m · ${activeRoute.estimated_walk_sec} ${strings.walkSecSuffix}`
        : strings.noRoute;

      if (cleanBase) {
        qrBar.style.display = 'flex';
        qrBar.innerHTML = '';
        const qrImg = document.createElement('img');
        qrImg.alt = 'QR';
        qrImg.src = `${cleanBase}/api/v1/public/wayfinder/${encodeURIComponent(building.id)}/qr.svg?from=${encodeURIComponent(kioskNode.id)}&to=${encodeURIComponent(poi.node_id)}&accessible=${accessibleOnly ? 'true' : 'false'}&locale=${encodeURIComponent(locale)}`;
        qrImg.style.cssText = 'width:56px;height:56px;background:#fff;border-radius:6px;padding:2px';
        const qrText = document.createElement('span');
        qrText.textContent = strings.qrPrompt;
        qrText.style.cssText = 'font-size:12px;color:#cbd5e1';
        qrBar.append(qrImg, qrText);
      }
      renderMap();
      opts.onRouteSelected?.(poi, activeRoute);
    };

    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      renderPois();
    });
    pmrBtn.addEventListener('click', () => {
      accessibleOnly = !accessibleOnly;
      pmrBtn.style.background = accessibleOnly ? '#0f766e' : '#1e293b';
      if (selectedPoi) selectPoi(selectedPoi);
    });

    renderMap();
    renderPois();
    root.append(header, controls, floorTabs, mapWrap, poiGrid, qrBar);

    if (container) {
      container.innerHTML = '';
      container.appendChild(root);
    }
    this.mountedRoots.set(zoneId, root);
    return root;
  }

  release(zoneId: string): void {
    const el = this.mountedRoots.get(zoneId);
    if (el?.parentNode && typeof el.parentNode.removeChild === 'function') {
      el.parentNode.removeChild(el);
    }
    this.mountedRoots.delete(zoneId);
  }

  disposeAll(): void {
    for (const id of [...this.mountedRoots.keys()]) {
      this.release(id);
    }
  }
}
