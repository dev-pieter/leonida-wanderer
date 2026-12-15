// Stylised SVG map of Leonida with pan / zoom / pinch and a waypoint marker.
// Coordinates in the data are 0-100; the SVG world is 0-1000.

const NS = 'http://www.w3.org/2000/svg';
const S = 10;
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

// Closed Catmull-Rom → cubic Bézier so coastlines look organic, not polygonal.
function smoothPath(points, tension = 0.5) {
  const p = points.map(([x, y]) => [x * S, y * S]);
  const n = p.length;
  if (n < 3) return '';
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    const c1x = p1[0] + ((p2[0] - p0[0]) / 6) * tension * 2;
    const c1y = p1[1] + ((p2[1] - p0[1]) / 6) * tension * 2;
    const c2x = p2[0] - ((p3[0] - p1[0]) / 6) * tension * 2;
    const c2y = p2[1] - ((p3[1] - p1[1]) / 6) * tension * 2;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

export function createMap(container, data, { onSelect } = {}) {
  const svg = el('svg', { class: 'map-svg', role: 'img', 'aria-label': 'Map of Leonida' });
  container.appendChild(svg);

  const defs = el('defs', {}, svg);
  defs.innerHTML = `
    <radialGradient id="sea" cx="62%" cy="78%" r="85%">
      <stop offset="0" stop-color="var(--sea-glow)"/>
      <stop offset="0.45" stop-color="var(--sea-mid)"/>
      <stop offset="1" stop-color="var(--sea-deep)"/>
    </radialGradient>
    <linearGradient id="land" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="var(--land-top)"/>
      <stop offset="1" stop-color="var(--land-bottom)"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="6" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="shore" x="-10%" y="-10%" width="120%" height="120%">
      <feMorphology operator="dilate" radius="6" in="SourceAlpha" result="d"/>
      <feGaussianBlur stdDeviation="8" in="d" result="b"/>
      <feFlood flood-color="var(--shore)" flood-opacity="0.55"/>
      <feComposite in2="b" operator="in" result="s"/>
      <feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse">
      <path d="M50 0H0V50" fill="none" stroke="var(--grid)" stroke-width="1"/>
    </pattern>`;

  const world = el('g', { class: 'world' }, svg);
  el('rect', { x: -2000, y: -2000, width: 5000, height: 5000, fill: 'url(#sea)' }, world);
  el('rect', { x: -2000, y: -2000, width: 5000, height: 5000, fill: 'url(#grid)' }, world);

  const landLayer = el('g', { class: 'land', filter: 'url(#shore)' }, world);
  const regionLayer = el('g', { class: 'regions' }, world);
  const labelLayer = el('g', { class: 'region-labels' }, world);
  const routeLayer = el('g', { class: 'route' }, world);
  const markerLayer = el('g', { class: 'markers' }, world);
  const waypointLayer = el('g', { class: 'waypoint-layer' }, world);

  if (data.meta?.map?.texture) {
    // Real map render underneath; region outlines are only used for hit-testing labels.
    el('image', { href: data.meta.map.texture[0], x: 0, y: 0, width: (data.meta.world.w) * S, height: data.meta.world.h * S, preserveAspectRatio: 'none' }, landLayer);
    landLayer.removeAttribute('filter');
    for (const r of data.regions) {
      const [lx, ly] = r.labelAt || centroid(r.polygon || r.polygons[0]);
      const t = el('text', { x: lx * S, y: ly * S, class: 'region-label', 'text-anchor': 'middle', 'data-region': r.id }, labelLayer);
      t.textContent = r.name;
      t.style.pointerEvents = 'auto';
      t.style.cursor = 'pointer';
      t.addEventListener('click', () => onSelect?.({ type: 'region', region: r }));
    }
  } else {
    for (const shape of data.landShapes || []) {
      el('path', { d: smoothPath(shape.points, shape.tension ?? 0.5), fill: 'url(#land)' }, landLayer);
    }
    for (const r of data.regions) {
      const polys = r.polygons || [r.polygon];
      for (const poly of polys) {
        el('path', { d: smoothPath(poly, r.tension ?? 0.5), fill: 'url(#land)' }, landLayer);
        const path = el('path', { d: smoothPath(poly, r.tension ?? 0.5), class: 'region-shape', 'data-region': r.id, style: `--region:${r.color}` }, regionLayer);
        path.addEventListener('click', () => onSelect?.({ type: 'region', region: r }));
      }
      const [lx, ly] = r.labelAt || centroid(r.polygon || r.polygons[0]);
      const t = el('text', { x: lx * S, y: ly * S, class: 'region-label', 'text-anchor': 'middle' }, labelLayer);
      t.textContent = r.name;
    }
  }

  // Location markers
  const markers = new Map();
  for (const loc of data.locations) {
    const g = el('g', { class: `marker type-${loc.type}`, tabindex: 0, role: 'button', 'aria-label': loc.name }, markerLayer);
    g.dataset.id = loc.id;
    const inner = el('g', { class: 'marker-inner' }, g);
    el('circle', { r: 9, class: 'marker-hit' }, inner);
    el('circle', { r: 4.5, class: 'marker-dot' }, inner);
    const label = el('text', { x: 8, y: 4, class: 'marker-label' }, inner);
    label.textContent = loc.name;
    const open = () => onSelect?.({ type: 'location', location: loc });
    g.addEventListener('click', (e) => { e.stopPropagation(); open(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    markers.set(loc.id, { g, inner, loc });
  }

  // ---------- camera ----------
  const W = (data.meta?.world?.w ?? 100) * S, H = (data.meta?.world?.h ?? 100) * S;
  const cam = { x: W / 2, y: H / 2, z: 1 }; // centre in world units, zoom
  const MIN_Z = 0.8, MAX_Z = 7;
  let size = { w: 1, h: 1 };

  function fitZoom() {
    // zoom 1 = whole state fits
    return Math.min(size.w / (W * 1.04), size.h / (H * 1.04));
  }

  function apply() {
    const k = fitZoom() * cam.z;
    const tx = size.w / 2 - cam.x * k;
    const ty = size.h / 2 - cam.y * k;
    world.setAttribute('transform', `translate(${tx.toFixed(2)},${ty.toFixed(2)}) scale(${k.toFixed(5)})`);
    const inv = 1 / k;
    for (const { inner, loc } of markers.values()) {
      inner.setAttribute('transform', `translate(${loc.x * S},${loc.y * S}) scale(${inv.toFixed(5)})`);
    }
    waypointLayer.querySelectorAll('[data-anchor]').forEach((n) => {
      n.setAttribute('transform', `translate(${n.dataset.x},${n.dataset.y}) scale(${inv.toFixed(5)})`);
    });
    routeLayer.style.setProperty('--inv', inv);
    svg.dataset.zoom = cam.z >= 4.2 ? 'near' : cam.z >= 1.8 ? 'mid' : 'far';
    labelLayer.style.opacity = Math.max(0, Math.min(1, (2.6 - cam.z) / 0.8));
  }

  function resize() {
    const r = container.getBoundingClientRect();
    size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    svg.setAttribute('width', size.w);
    svg.setAttribute('height', size.h);
    apply();
  }
  new ResizeObserver(resize).observe(container);

  function screenToWorld(px, py) {
    const k = fitZoom() * cam.z;
    return { x: cam.x + (px - size.w / 2) / k, y: cam.y + (py - size.h / 2) / k };
  }

  function zoomAt(px, py, factor) {
    const before = screenToWorld(px, py);
    cam.z = Math.min(MAX_Z, Math.max(MIN_Z, cam.z * factor));
    const after = screenToWorld(px, py);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
    apply();
  }

  let anim = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function flyTo(x, y, z = cam.z, ms = 900) {
    cancelAnimationFrame(anim);
    if (reduceMotion.matches) { Object.assign(cam, { x, y, z }); apply(); return; }
    const from = { ...cam };
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = ease(t);
      cam.x = from.x + (x - from.x) * e;
      cam.y = from.y + (y - from.y) * e;
      cam.z = from.z + (z - from.z) * e;
      apply();
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }

  // wheel
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  // drag + pinch
  const pointers = new Map();
  let last = null, pinch = null, moved = 0;
  svg.addEventListener('pointerdown', (e) => {
    cancelAnimationFrame(anim);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0;
    if (pointers.size === 1) last = { x: e.clientX, y: e.clientY };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
    }
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = svg.getBoundingClientRect();
      zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, d / pinch.d);
      pinch.d = d;
      moved += 10;
    } else if (pointers.size === 1 && last) {
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 4 && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
      const k = fitZoom() * cam.z;
      cam.x -= dx / k;
      cam.y -= dy / k;
      last = { x: e.clientX, y: e.clientY };
      apply();
    }
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) last = { ...[...pointers.values()][0] };
    if (pointers.size === 0) last = null;
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  // swallow the click that ends a drag so markers don't open
  svg.addEventListener('click', (e) => { if (moved > 6) { e.stopPropagation(); e.preventDefault(); } }, true);

  // ---------- state rendering ----------
  function renderState(state, run) {
    const taskLocs = new Set();
    for (const t of data.tasks) if (t.locationId && !state.done[t.id]) taskLocs.add(t.locationId);
    for (const { g, loc } of markers.values()) {
      g.classList.toggle('visited', !!state.visited[loc.id]);
      g.classList.toggle('has-tasks', taskLocs.has(loc.id));
      g.classList.toggle('is-waypoint', run?.waypointId === loc.id);
    }
    regionLayer.querySelectorAll('.region-shape').forEach((p) => {
      p.classList.toggle('active', run?.regionId === p.dataset.region);
    });
    drawWaypoint(run);
  }

  let drawnRunId = null;
  function drawWaypoint(run) {
    if (!run) {
      routeLayer.replaceChildren();
      waypointLayer.replaceChildren();
      drawnRunId = null;
      return;
    }
    if (drawnRunId === run.id + run.waypointId) return;
    drawnRunId = run.id + run.waypointId;
    routeLayer.replaceChildren();
    waypointLayer.replaceChildren();
    const to = data.locations.find((l) => l.id === run.waypointId);
    if (!to) return;
    const from = run.fromId && data.locations.find((l) => l.id === run.fromId);
    // Task anchors (objectives with a fixed location) get small diamonds.
    for (const it of run.items) {
      const t = it.taskId && data.tasks.find((x) => x.id === it.taskId);
      const l = t?.locationId && data.locations.find((x) => x.id === t.locationId);
      if (!l || l.id === to.id) continue;
      const g = el('g', { class: 'objective-anchor', 'data-anchor': 1, 'data-x': l.x * S, 'data-y': l.y * S }, waypointLayer);
      el('rect', { x: -6, y: -6, width: 12, height: 12, transform: 'rotate(45)' }, g);
    }
    if (from && from.id !== to.id) {
      const mx = (from.x + to.x) / 2 * S, my = (from.y + to.y) / 2 * S;
      const dx = (to.x - from.x) * S, dy = (to.y - from.y) * S;
      const cx = mx - dy * 0.18, cy = my + dx * 0.18;
      el('path', {
        d: `M${from.x * S},${from.y * S} Q${cx},${cy} ${to.x * S},${to.y * S}`,
        class: 'route-line',
      }, routeLayer);
    }
    const g = el('g', { class: 'waypoint', 'data-anchor': 1, 'data-x': to.x * S, 'data-y': to.y * S }, waypointLayer);
    el('circle', { r: 26, class: 'waypoint-pulse' }, g);
    el('circle', { r: 26, class: 'waypoint-pulse delay' }, g);
    el('path', { d: 'M0,-30 C-14,-30 -20,-18 -20,-11 C-20,2 0,14 0,14 C0,14 20,2 20,-11 C20,-18 14,-30 0,-30Z', class: 'waypoint-pin', filter: 'url(#glow)' }, g);
    el('circle', { cy: -12, r: 6.5, class: 'waypoint-core' }, g);
    apply();
  }

  function focusRun(run) {
    const to = data.locations.find((l) => l.id === run.waypointId);
    if (to) flyTo(to.x * S, to.y * S, 3.2, 1400);
  }

  function focusLocation(loc, z = 3.5) { flyTo(loc.x * S, loc.y * S, Math.max(cam.z, z)); }

  return {
    renderState,
    focusRun,
    focusLocation,
    zoomIn: () => zoomAt(size.w / 2, size.h / 2, 1.5),
    zoomOut: () => zoomAt(size.w / 2, size.h / 2, 1 / 1.5),
    reset: () => flyTo(W / 2, H / 2, 1),
  };
}

function centroid(poly) {
  let x = 0, y = 0;
  for (const [px, py] of poly) { x += px; y += py; }
  return [x / poly.length, y / poly.length];
}
