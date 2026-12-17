// 2D tile map of Leonida (GTADB community tiles) with places, services, the current waypoint and
// its objectives. Leaflet handles pan, pinch, double-tap and inertia.
import * as L from '../assets/vendor/leaflet/leaflet-src.esm.js';
import { CATS, DEFAULT_ON, glyphSVG } from './categories.js';

const LAYERS_KEY = 'leonida-wanderer:layers';

// GTADB tiles: pixel at zoom z = ((x + 16384) * 2^z / 32, (16384 - y) * 2^z / 32), x east / y north in metres.
const CRS = L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(1 / 32, 512, -1 / 32, 512) });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createMap(container, data, { onSelect, onMapTap } = {}) {
  const { toGame, tiles, maxNativeZoom = 5, credit } = data.meta.map;
  const ll = (x, y) => L.latLng(y * toGame.sy + toGame.oy, x * toGame.sx + toGame.ox);

  // World extent = the tile pyramid (zoom 3 covers tiles 4..20 x 4..25 at 256px).
  const world = L.latLngBounds(ll(0, 0), ll(data.meta.world.w, data.meta.world.h));
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };

  const map = L.map(container, {
    crs: CRS,
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.25,
    zoomDelta: 0.75,
    wheelPxPerZoomLevel: 110,
    minZoom: 0,
    maxZoom: maxNativeZoom + 1,
    maxBounds: world.pad(0.08),
    maxBoundsViscosity: 0.85,
    bounceAtZoomLimits: false,
    tapTolerance: 12,
    inertiaDeceleration: 2600,
    worldCopyJump: false,
    keyboardPanDelta: 120,
  });

  // Tiles drawn 1px oversize: hides the hairline gaps browsers leave between tiles at fractional zoom.
  const SeamlessTiles = L.TileLayer.extend({
    _initTile(tile) {
      L.TileLayer.prototype._initTile.call(this, tile);
      const s = this.getTileSize();
      tile.style.width = `${s.x + 1}px`;
      tile.style.height = `${s.y + 1}px`;
    },
  });
  new SeamlessTiles(tiles, {
    minZoom: 0, maxZoom: maxNativeZoom + 1, maxNativeZoom, tileSize: 256, noWrap: true,
    bounds: world, keepBuffer: 4, updateWhenZooming: false, attribution: credit,
  }).addTo(map);

  // ---------- region labels ----------
  const regionMarkers = data.regions.map((r) => {
    const [x, y] = r.labelAt || [r.polygons?.[0]?.[0]?.[0] ?? 0, r.polygons?.[0]?.[0]?.[1] ?? 0];
    const m = L.marker(ll(x, y), {
      icon: L.divIcon({ className: 'rl', html: `<span style="--region:${r.color}">${esc(r.name)}</span>`, iconSize: null }),
      keyboard: true, title: r.name, zIndexOffset: -500,
    }).on('click', () => onSelect?.({ type: 'region', region: r }));
    m.addTo(map);
    return { r, m };
  });

  // ---------- places ----------
  const markers = new Map();
  for (const loc of data.locations) {
    const m = L.marker(ll(loc.x, loc.y), {
      icon: L.divIcon({
        className: `pm type-${loc.type}${loc.approx ? ' approx' : ''}`,
        html: `<span class="pm-dot"></span><span class="pm-label">${esc(loc.name)}</span>`,
        iconSize: null,
      }),
      keyboard: true, title: loc.name, riseOnHover: true,
    }).on('click', () => onSelect?.({ type: 'location', location: loc }));
    m.addTo(map);
    markers.set(loc.id, { m, loc });
  }

  // ---------- collectibles, activities and services ----------
  // ~9k markers: only the ones in (or near) the view, in switched-on categories, are in the DOM.
  let on;
  try { on = new Set(JSON.parse(localStorage.getItem(LAYERS_KEY)) || DEFAULT_ON); } catch { on = new Set(DEFAULT_ON); }
  let rows = [];            // { id, cat, x, y, name, type, desc, area, ultimate, ll }
  const rowsById = new Map();
  let found = {};           // id -> timestamp
  let hideFound = false;
  const shown = new Map();  // id -> L.marker
  const catCount = {};
  // Busy categories wait for a closer zoom so the overview stays readable and fast.
  const minZoomFor = (cat) => baseZoom() + (catCount[cat] <= 150 ? -1 : catCount[cat] <= 400 ? 1.1 : 2.1);
  const MAX_SHOWN = 900;

  function markerFor(r) {
    const c = CATS[r.cat];
    const title = r.name || r.type;
    const m = L.marker(r.ll, {
      icon: L.divIcon({
        className: `poi poi-${r.cat}${found[r.id] ? ' found' : ''}`,
        html: `<span class="poi-icon" style="--pc:${c.color}">${glyphSVG(r.cat)}</span><span class="poi-label">${esc(title)}</span>`,
        iconSize: null,
      }),
      keyboard: true, title: r.name && r.type ? `${r.name} (${r.type})` : title, zIndexOffset: -200,
    });
    m.on('click', () => onSelect?.({ type: 'marker', marker: r }));
    return m;
  }

  function syncMarkers() {
    const z = map.getZoom();
    const view = map.getBounds().pad(0.3);
    const want = [];
    for (const r of rows) {
      if (!on.has(r.cat) || z < minZoomFor(r.cat)) continue;
      if (hideFound && found[r.id]) continue;
      if (view.contains(r.ll)) want.push(r);
    }
    // If a dense view is still too much, keep the rarer categories.
    if (want.length > MAX_SHOWN) want.sort((a, b) => catCount[a.cat] - catCount[b.cat]).length = MAX_SHOWN;
    const ids = new Set(want.map((r) => r.id));
    for (const [id, m] of shown) if (!ids.has(id)) { m.remove(); shown.delete(id); }
    for (const r of want) if (!shown.has(r.id)) shown.set(r.id, markerFor(r).addTo(map));
  }
  map.on('moveend', syncMarkers);

  // ---------- zoom-dependent styling ----------
  function zoomClass() {
    // Relative to the whole-map view, so a phone and a desktop get the same detail at the same "closeness".
    const z = map.getZoom() - baseZoom();
    container.dataset.zoom = z < 0.75 ? 'far' : z < 2.1 ? 'mid' : z < 3.4 ? 'near' : 'street';
  }
  map.on('zoomend', zoomClass);

  // ---------- waypoint, route, objective anchors ----------
  const runLayer = L.layerGroup().addTo(map);
  const highlightLayer = L.layerGroup().addTo(map);
  let taskAnchor = null; // taskId -> marker { id } | null, supplied by the app once links load
  let waypointMarker = null;

  function arc(a, b) {
    // Gentle curve between two points so the route reads as a flight line, not a road.
    const pts = [], n = 32;
    const mx = (a.lng + b.lng) / 2, my = (a.lat + b.lat) / 2;
    const dx = b.lng - a.lng, dy = b.lat - a.lat;
    const cx = mx - dy * 0.18, cy = my + dx * 0.18;
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push(L.latLng(u * u * a.lat + 2 * u * t * cy + t * t * b.lat, u * u * a.lng + 2 * u * t * cx + t * t * b.lng));
    }
    return pts;
  }

  function renderState(state, run) {
    const taskLocs = new Set();
    for (const t of data.tasks) if (t.locationId && !state.done[t.id]) taskLocs.add(t.locationId);
    for (const { m, loc } of markers.values()) {
      const el = m.getElement();
      if (!el) continue;
      el.classList.toggle('visited', !!state.visited[loc.id]);
      el.classList.toggle('has-tasks', taskLocs.has(loc.id));
      el.classList.toggle('is-waypoint', run?.waypointId === loc.id);
      m.setZIndexOffset(run?.waypointId === loc.id ? 900 : taskLocs.has(loc.id) ? 100 : 0);
    }
    for (const { r, m } of regionMarkers) m.getElement()?.classList.toggle('active', run?.regionId === r.id);

    runLayer.clearLayers();
    waypointMarker = null;
    if (!run) return;
    const to = data.locations.find((l) => l.id === run.waypointId);
    if (!to) return;
    const from = run.fromId && data.locations.find((l) => l.id === run.fromId);
    if (from && from.id !== to.id) {
      L.polyline(arc(ll(from.x, from.y), ll(to.x, to.y)), { className: 'route-line', interactive: false }).addTo(runLayer);
      L.circleMarker(ll(from.x, from.y), { radius: 5, className: 'route-from', interactive: false }).addTo(runLayer);
    }
    for (const it of run.items) {
      if (it.type === 'marker') {
        const r = rowsById.get(it.markerId);
        if (!r) continue;
        L.marker(r.ll, {
          icon: L.divIcon({ className: `anchor anchor-marker ${it.checked ? 'checked' : ''}`, html: `<span class="poi-icon" style="--pc:${CATS[r.cat].color}">${glyphSVG(r.cat)}</span>`, iconSize: null }),
          title: r.name || r.type, keyboard: false, zIndexOffset: 800,
        }).on('click', () => onSelect?.({ type: 'marker', marker: r })).addTo(runLayer);
        continue;
      }
      const t = it.taskId && data.tasks.find((x) => x.id === it.taskId);
      // Objectives tied to one map marker (a vehicle, an event) are drawn as that marker.
      const a = t && taskAnchor?.(t.id);
      if (a) {
        const r = rowsById.get(a.id);
        if (r) {
          L.marker(r.ll, {
            icon: L.divIcon({ className: `anchor anchor-marker ${it.checked ? 'checked' : ''}`, html: `<span class="poi-icon" style="--pc:${CATS[r.cat].color}">${glyphSVG(r.cat)}</span>`, iconSize: null }),
            title: t.title, keyboard: false, zIndexOffset: 800,
          }).on('click', () => onSelect?.({ type: 'marker', marker: r })).addTo(runLayer);
          continue;
        }
      }
      const l = t?.locationId && data.locations.find((x) => x.id === t.locationId);
      if (!l || l.id === to.id) continue;
      L.marker(ll(l.x, l.y), {
        icon: L.divIcon({ className: `anchor ${it.checked ? 'checked' : ''}`, html: '<i></i>', iconSize: null }),
        title: t.title, keyboard: false, zIndexOffset: 800,
      }).on('click', () => onSelect?.({ type: 'location', location: l })).addTo(runLayer);
    }
    waypointMarker = L.marker(ll(to.x, to.y), {
      icon: L.divIcon({
        className: 'waypoint',
        html: '<span class="wp-pulse"></span><span class="wp-pulse delay"></span><svg class="wp-pin" viewBox="0 0 40 52" aria-hidden="true"><path d="M20 2C10 2 3 9.5 3 19c0 13 17 31 17 31s17-18 17-31C37 9.5 30 2 20 2z"/><circle cx="20" cy="19" r="7"/></svg>',
        iconSize: null,
      }),
      title: `Waypoint: ${to.name}`, keyboard: false, zIndexOffset: 1000,
    }).on('click', () => onSelect?.({ type: 'location', location: to })).addTo(runLayer);
  }

  // ---------- camera ----------
  const pad = () => ({
    paddingTopLeft: L.point(insets.left + 24, insets.top + 24),
    paddingBottomRight: L.point(insets.right + 24, insets.bottom + 24),
  });
  // Centre a point in the visible part of the map (the area not covered by the drawer/panel).
  function centerOn(latlng, zoom, animate = true) {
    const z = zoom ?? map.getZoom();
    const offset = L.point((insets.right - insets.left) / 2, (insets.bottom - insets.top) / 2);
    const target = map.unproject(map.project(latlng, z).add(offset), z);
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) map.flyTo(target, z, { duration: 0.6 });
    else map.setView(target, z, { animate: false });
  }
  function fitWorld(animate = false) {
    map.fitBounds(world, { ...pad(), animate });
  }

  // Zoom at which the whole island fits the map container; stable while the drawer moves.
  let baseZ = null;
  function baseZoom() {
    if (baseZ == null) { const sz = map.getSize(); if (sz.x && sz.y) baseZ = map.getBoundsZoom(world, false); }
    return baseZ ?? 1.5;
  }
  function overviewZoom() { return map.getBoundsZoom(world, false, L.point(insets.left + insets.right + 48, insets.top + insets.bottom + 48)); }

  map.on('click', (e) => onMapTap?.(e));

  // Size is 0 until layout settles; fit once it isn't.
  const ro = new ResizeObserver(() => {
    const first = !map._loaded;
    map.invalidateSize({ pan: false });
    baseZ = null; zoomClass();
    if (first && container.clientWidth > 0) fitWorld(false);
    map.setMinZoom(Math.max(0, Math.floor((overviewZoom() - 0.5) * 4) / 4));
  });
  ro.observe(container);
  if (container.clientWidth > 0) fitWorld(false);
  zoomClass();

  return {
    leaflet: map,
    renderState,
    focusRun(run) {
      const to = data.locations.find((l) => l.id === run?.waypointId);
      if (!to) return;
      const pts = [ll(to.x, to.y)];
      for (const it of run.items) {
        if (it.type === 'marker') { const r = rowsById.get(it.markerId); if (r) pts.push(r.ll); continue; }
        const a = it.taskId && taskAnchor?.(it.taskId);
        if (a && rowsById.get(a.id)) { pts.push(rowsById.get(a.id).ll); continue; }
        const t = it.taskId && data.tasks.find((x) => x.id === it.taskId);
        const l = t?.locationId && data.locations.find((x) => x.id === t.locationId);
        if (l) pts.push(ll(l.x, l.y));
      }
      if (pts.length === 1) return centerOn(pts[0], Math.max(map.getZoom(), 4));
      const b = L.latLngBounds(pts);
      map.flyToBounds(b, { ...pad(), maxZoom: 4.5, duration: 0.7 });
    },
    focusLocation(loc) { centerOn(ll(loc.x, loc.y), Math.max(map.getZoom(), 4.25)); },
    focusPoint(x, y) { centerOn(ll(x, y), Math.max(map.getZoom(), 4.5)); },
    // Pan just enough that a point isn't hidden under the drawer, card or panel.
    ensureVisible(x, y) {
      const p = map.latLngToContainerPoint(ll(x, y)), size = map.getSize(), m = 40;
      const box = { l: insets.left + m, t: insets.top + m, r: size.x - insets.right - m, b: size.y - insets.bottom - m };
      if (box.r <= box.l || box.b <= box.t) return;
      const dx = p.x < box.l ? p.x - box.l : p.x > box.r ? p.x - box.r : 0;
      const dy = p.y < box.t ? p.y - box.t : p.y > box.b ? p.y - box.b : 0;
      if (dx || dy) map.panBy([dx, dy], { duration: 0.35 });
    },
    zoomIn() { map.zoomIn(0.75); },
    zoomOut() { map.zoomOut(0.75); },
    reset() { map.flyToBounds(world, { ...pad(), duration: 0.6 }); },
    setInsets(next) { Object.assign(insets, next); },
    setTaskAnchor(fn) { taskAnchor = fn; },
    // Rings around a set of markers (an objective's markers), drawn whatever the layer settings.
    highlight(ids, foundState = {}) {
      highlightLayer.clearLayers();
      for (const id of ids || []) {
        const r = rowsById.get(id);
        if (!r) continue;
        L.marker(r.ll, {
          icon: L.divIcon({ className: `hl ${foundState[id] ? 'found' : ''}`, html: `<span class="hl-ring" style="--pc:${CATS[r.cat].color}"></span><span class="poi-icon" style="--pc:${CATS[r.cat].color}">${glyphSVG(r.cat)}</span>${ids.length <= 12 ? `<span class="hl-label">${esc(r.name || r.type)}</span>` : ''}`, iconSize: null }),
          title: r.name || r.type, keyboard: true, zIndexOffset: 700,
        }).on('click', () => onSelect?.({ type: 'marker', marker: r, keepHighlight: true })).addTo(highlightLayer);
      }
    },
    fitPoints(points) {
      if (!points.length) return;
      if (points.length === 1) return centerOn(ll(points[0][0], points[0][1]), Math.max(map.getZoom(), 4.5));
      map.flyToBounds(L.latLngBounds(points.map(([x, y]) => ll(x, y))), { ...pad(), maxZoom: 4.75, duration: 0.7 });
    },
    loadMarkers(data) {
      rows = data.map(([id, cat, x, y, name, type, desc, area, ultimate]) => ({ id, cat, x, y, name, type, desc, area, ultimate, ll: ll(x, y) }))
        .filter((r) => CATS[r.cat]);
      rowsById.clear();
      for (const r of rows) rowsById.set(r.id, r);
      for (const k of Object.keys(catCount)) delete catCount[k];
      for (const r of rows) catCount[r.cat] = (catCount[r.cat] || 0) + 1;
      syncMarkers();
    },
    setFound(next) {
      found = next || {};
      for (const [id, m] of shown) m.getElement()?.classList.toggle('found', !!found[id]);
      if (hideFound) syncMarkers();
    },
    setHideFound(v) { hideFound = !!v; syncMarkers(); },
    categories() {
      return Object.entries(CATS).map(([id, c]) => ({
        id, ...c, on: on.has(id), count: catCount[id] || 0,
        done: c.track ? rows.filter((r) => r.cat === id && found[r.id]).length : 0,
        minZoom: minZoomFor(id),
      }));
    },
    setCategory(id, value) {
      if (value) on.add(id); else on.delete(id);
      try { localStorage.setItem(LAYERS_KEY, JSON.stringify([...on])); } catch {}
      syncMarkers();
      return value && map.getZoom() < minZoomFor(id) ? 'zoom' : 'ok';
    },
    showOnly(id) {
      // Make sure a marker's category is visible (used when jumping to a marker from a list).
      if (!on.has(id)) { on.add(id); try { localStorage.setItem(LAYERS_KEY, JSON.stringify([...on])); } catch {} }
      syncMarkers();
    },
  };
}
