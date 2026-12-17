import DATA from './data.js';
import * as store from './store.js';
import { createGenerator } from './generator.js';
import { createMap } from './map.js';
import { CATS, GROUPS, glyphSVG } from './categories.js';
import { createDrawer } from './drawer.js';

const KINDS = {
  mission: 'Side mission',
  activity: 'Activity',
  landmark: 'Sightseeing',
  collectible: 'Collectible',
  event: 'Random event',
  wildlife: 'Wildlife',
  vehicle: 'Vehicle',
  trophy: 'Trophy',
};
const kc = (k) => `--kc:var(--k-${k})`;

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const locById = Object.fromEntries(DATA.locations.map((l) => [l.id, l]));
const regionById = Object.fromEntries(DATA.regions.map((r) => [r.id, r]));
const taskById = Object.fromEntries(DATA.tasks.map((t) => [t.id, t]));

let state = store.load();
const gen = createGenerator(DATA);
const ui = { tab: 'explore', kind: 'all', region: 'all', status: 'open', q: '', limit: 60 };

const map = createMap($('#map'), DATA, {
  onSelect: (sel) => openSheet(sel),
  // Tapping empty map: close a card if one is open, otherwise get the drawer out of the way.
  onMapTap: () => { if (!$('#sheet').hidden) closeSheet(); else drawer.collapse(); },
});

const drawer = createDrawer({
  drawer: $('#drawer'),
  header: $('#drawerHead'),
  scroller: $('#screen'),
  onChange: () => requestAnimationFrame(layoutInsets), // deferred: runs during createDrawer() too
});

// Tell the map which part of it is covered by UI, so focusing centres in the visible area.
function layoutInsets() {
  const root = document.documentElement;
  if (drawer.mobile) {
    const peekCovered = $('.tabs').offsetHeight + $('#drawerHead').offsetHeight;
    const bottom = drawer.snap === 'full' ? peekCovered : Math.max(peekCovered, Math.round(drawer.covered));
    root.style.setProperty('--map-bottom', `${bottom}px`);
    const sheetH = $('#sheet').hidden ? 0 : $('.sheet-card').offsetHeight;
    map.setInsets({ top: $('.topbar').getBoundingClientRect().bottom, right: 0, left: 0, bottom: Math.max(bottom, sheetH + $('.tabs').offsetHeight) });
  } else {
    const panel = $('.phone').getBoundingClientRect();
    root.style.setProperty('--map-bottom', '0px');
    const sheet = $('#sheet').hidden ? null : $('.sheet-card').getBoundingClientRect();
    // Leave room for the control column beside the panel, and for an open card on the left.
    map.setInsets({ top: $('.topbar').getBoundingClientRect().bottom, right: window.innerWidth - panel.left + 56, left: sheet ? sheet.right : 0, bottom: 0 });
  }
}
window.addEventListener('resize', () => requestAnimationFrame(layoutInsets));

// ---------- map markers (loaded after first paint; ~1.3 MB) ----------
const markerById = new Map();
const markerMeta = { sources: [] };
fetch('assets/data/markers.json')
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
  .then((json) => {
    markerMeta.sources = json.sources || [];
    for (const [id, cat, x, y, name, type, desc, area, ultimate] of json.rows) {
      if (!CATS[cat]) continue;
      markerById.set(id, { id, cat, x, y, name, type, desc, area, ultimate, track: CATS[cat].track });
    }
    map.loadMarkers(json.rows);
    loadLinks(json);
    map.setFound(state.found);
    map.setHideFound(state.settings.hideFound);
    gen.setMarkers([...markerById.values()]);
    renderAll();
  })
  .catch(() => toast('Map markers could not be loaded'));
const markerTitle = (m) => m.name || m.type || CATS[m.cat]?.label || 'Marker';

// ---------- objective <-> marker links ----------
// mode 's': one thing (maybe reported more than once): done when any is found; ticking marks them all.
// mode 'a': a set: done when all are found; ticking marks them all. mode 'v': where to look, no syncing.
const links = new Map();          // taskId -> { mode, ids }
const tasksByMarker = new Map();  // markerId -> [taskId] (every mode)
function loadLinks(json) {
  for (const [tid, [mode, idxs]] of Object.entries(json.links || {})) {
    if (!taskById[tid]) continue;
    const ids = idxs.map((i) => json.rows[i]?.[0]).filter((id) => markerById.has(id));
    if (!ids.length) continue;
    links.set(tid, { mode, ids });
    for (const id of ids) { if (!tasksByMarker.has(id)) tasksByMarker.set(id, []); tasksByMarker.get(id).push(tid); }
  }
  gen.setMarkerLinks(links);
  map.setTaskAnchor(taskAnchor);
  // Bring older progress into line: a ticked objective marks its markers, then objectives follow markers.
  for (const [tid, l] of links) {
    if (l.mode !== 'v' && state.done[tid] && !linkedDone(tid)) for (const id of l.ids) state.found[id] ||= state.done[tid];
  }
  for (const tid of links.keys()) syncTaskFromMarkers(tid);
  syncRunChecks();
  map.setFound(state.found);
  persist();
}
const syncs = (tid) => { const l = links.get(tid); return l && l.mode !== 'v' ? l : null; };
function linkedDone(tid) {
  const l = links.get(tid);
  const n = l.ids.filter((id) => state.found[id]).length;
  return l.mode === 's' ? n > 0 : n === l.ids.length;
}
function syncTaskFromMarkers(tid) {
  if (!syncs(tid)) return;
  if (linkedDone(tid)) state.done[tid] ||= Date.now(); else delete state.done[tid];
}
// Run checkboxes mirror the saved state, so a tick anywhere shows everywhere.
function syncRunChecks() {
  for (const it of state.run?.items || []) {
    if (it.type === 'task') it.checked = !!state.done[it.taskId];
    else if (it.type === 'marker') it.checked = !!state.found[it.markerId];
    else if (it.type === 'travel') it.checked = !!state.visited[it.locationId];
  }
}
function linkProgress(tid) {
  const l = links.get(tid);
  return { found: l.ids.filter((id) => state.found[id]).length, total: l.ids.length };
}
// Where to draw a run's objective on the map: the linked marker nearest the waypoint. For a set
// (all the collectibles in a region) that's the nearest one still to find, which is the one the run
// was built around.
const TRIP_KM = 3;
const kmToUnits = (km) => (km * 1000) / (DATA.meta.world.metersPerUnit || 225);
const byDistanceFrom = (p) => (a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y);
const kmBetween = (a, b) => (Math.hypot(a.x - b.x, a.y - b.y) * DATA.meta.world.metersPerUnit) / 1000;
const awayText = (km) => (km < 0.1 ? 'Right at the waypoint' : `${km.toFixed(1)} km from the waypoint`);
function taskAnchor(tid) {
  const l = links.get(tid);
  if (!l) return null;
  const list = l.ids.map((id) => markerById.get(id));
  const wp = locById[state.run?.waypointId];
  if (l.mode === 's') return wp ? list.sort(byDistanceFrom(wp))[0] : list[0];
  if (!wp || !state.run.items.some((it) => it.taskId === tid)) return null;
  const open = l.mode === 'v' ? list : list.filter((m) => !state.found[m.id]);
  return (open.length ? open : list).sort(byDistanceFrom(wp))[0];
}

function linkBadge(tid) {
  const l = links.get(tid);
  if (!l || l.mode !== 'a') return '';
  const { found, total } = linkProgress(tid);
  return ` <span class="link-badge">${found}/${total} on the map</span>`;
}

// "Show on map" for an objective: its own marker(s) if it has any, else its place.
function showTaskOnMap(tid) {
  const t = taskById[tid];
  const l = links.get(tid);
  if (!l) { const loc = locById[t?.locationId]; if (loc) showOnMap(loc); return; }
  const list = l.ids.map((id) => markerById.get(id));
  // Highlight rings show the objective's markers whatever the layer settings, so no layers get switched on.
  drawer.collapse();
  if (l.mode === 's') {
    const m = taskAnchor(tid) || list[0];
    openSheet({ type: 'marker', marker: m, noPan: true, fromTask: tid });
    map.highlight(l.ids, state.found);
    return requestAnimationFrame(() => { layoutInsets(); map.focusPoint(m.x, m.y); });
  }
  openSheet({ type: 'task', taskId: tid, noPan: true });
  map.highlight(l.ids, state.found);
  let pts = list.filter((m) => !state.found[m.id]);
  if (!pts.length) pts = list;
  // From a run, frame the ones on this trip rather than the whole island.
  const wp = locById[state.run?.waypointId];
  if (wp && state.run.items.some((it) => it.taskId === tid)) {
    const near = pts.filter((m) => Math.hypot(m.x - wp.x, m.y - wp.y) <= kmToUnits(TRIP_KM));
    if (near.length) pts = near;
  }
  requestAnimationFrame(() => { layoutInsets(); map.fitPoints(pts.map((m) => [m.x, m.y])); });
}

function setFound(id, v) {
  if (v) state.found[id] = Date.now(); else delete state.found[id];
  for (const tid of tasksByMarker.get(id) || []) syncTaskFromMarkers(tid);
  syncRunChecks();
  map.setFound(state.found);
}

function persist() {
  if (!store.save(state)) toast('Progress could not be saved in this browser');
}

// ---------- helpers ----------
function taskWhere(t) {
  if (t.locationId && locById[t.locationId]) {
    const l = locById[t.locationId];
    return `${l.name}, ${regionById[l.region]?.name ?? ''}`;
  }
  if (t.where) return t.where;
  const regs = (t.regions || []).filter((r) => regionById[r]).map((r) => regionById[r].name);
  return regs.length ? regs.join(', ') : 'Anywhere in Leonida';
}

function taskInRegion(t, rid) {
  if (t.locationId && locById[t.locationId]) return locById[t.locationId].region === rid;
  return (t.regions || []).includes(rid);
}

function setTaskDone(id, done) {
  if (done) state.done[id] = Date.now(); else delete state.done[id];
  const l = syncs(id);
  if (l) {
    const touched = new Set();
    for (const mid of l.ids) {
      if (done) state.found[mid] ||= Date.now(); else delete state.found[mid];
      for (const tid of tasksByMarker.get(mid) || []) if (tid !== id) touched.add(tid);
    }
    for (const tid of touched) syncTaskFromMarkers(tid);
    map.setFound(state.found);
  }
  syncRunChecks();
  persist();
}
function setVisited(id, v) {
  if (v) state.visited[id] = Date.now(); else delete state.visited[id];
  persist();
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

function pct(a, b) { return b ? Math.round((a / b) * 100) : 0; }

// ---------- progress ----------
function renderProgress() {
  const doneTasks = DATA.tasks.filter((t) => state.done[t.id]).length;
  const visited = DATA.locations.filter((l) => state.visited[l.id]).length;
  const regionsTouched = DATA.regions.filter((r) => DATA.locations.some((l) => l.region === r.id && state.visited[l.id])).length;
  $('#progressStrip').innerHTML = [
    ['Objectives', doneTasks, DATA.tasks.length],
    ['Places', visited, DATA.locations.length],
    ['Regions', regionsTouched, DATA.regions.length],
  ].map(([label, a, b]) => `
    <div class="pstat">
      <div class="pstat-top"><span>${label}</span><b>${a}/${b}</b></div>
      <div class="bar"><i style="width:${pct(a, b)}%"></i></div>
    </div>`).join('');
}

// ---------- peek (always-visible strip at the top of the drawer) ----------
function renderPeek() {
  const p = $('#peek');
  const run = state.run;
  $('#waypointBtn').hidden = !run;
  if (!run) {
    p.innerHTML = `
      <div class="peek-row">
        <div class="peek-text"><span class="peek-kicker">Leonida is waiting</span><b>Where to next?</b></div>
        <button class="btn btn-go btn-peek" id="startBtnPeek">Start</button>
      </div>`;
    return;
  }
  const r = regionById[run.regionId], l = locById[run.waypointId];
  const done = run.items.filter((i) => i.checked).length;
  p.innerHTML = `
    <div class="peek-row" style="--rc:${r.color}">
      <div class="peek-text">
        <span class="peek-kicker run-region">${esc(r.name)}</span>
        <b>${esc(l.name)}</b>
      </div>
      <div class="peek-count" aria-label="${done} of ${run.items.length} objectives done"><b>${done}</b>/${run.items.length}</div>
    </div>`;
}

// ---------- explore ----------
function objectiveHTML(item) {
  if (item.type === 'travel') {
    const l = locById[item.locationId];
    return `
      <li class="obj ${item.checked ? 'checked' : ''}" style="--kc:var(--pink)">
        <input type="checkbox" class="check" data-item="${item.key}" ${item.checked ? 'checked' : ''} aria-label="Reached ${esc(l?.name)}">
        <div>
          <div class="obj-kind">Waypoint</div>
          <div class="obj-title">Get to ${esc(l?.name)}</div>
          <div class="obj-sub">${esc(item.modifier)}</div>
        </div>
        <div class="obj-actions">
          <button class="icon-btn" data-reroll="${item.key}" aria-label="New travel rule" title="New travel rule">${ICON.reroll}</button>
        </div>
      </li>`;
  }
  if (item.type === 'ambient') {
    return `
      <li class="obj ${item.checked ? 'checked' : ''}" style="--kc:var(--teal)">
        <input type="checkbox" class="check" data-item="${item.key}" ${item.checked ? 'checked' : ''} aria-label="Done">
        <div>
          <div class="obj-kind">While you're there</div>
          <div class="obj-title">${esc(item.text)}</div>
        </div>
        <div class="obj-actions">
          <button class="icon-btn" data-reroll="${item.key}" aria-label="Swap" title="Swap">${ICON.reroll}</button>
        </div>
      </li>`;
  }
  if (item.type === 'marker') {
    const m = markerById.get(item.markerId);
    if (!m) return '';
    const c = CATS[m.cat];
    const wp = locById[state.run?.waypointId];
    const km = wp ? kmBetween(m, wp) : 0;
    return `
      <li class="obj ${item.checked ? 'checked' : ''}" style="--kc:${c.color}">
        <input type="checkbox" class="check" data-item="${item.key}" ${item.checked ? 'checked' : ''} aria-label="${c.track === 'found' ? 'Found' : 'Done'}: ${esc(markerTitle(m))}">
        <div>
          <div class="obj-kind">${esc(m.type || c.label)}, nearby</div>
          <div class="obj-title">${c.track === 'found' ? 'Find' : 'Do'}: ${esc(markerTitle(m))}</div>
          <div class="obj-sub">${esc(m.area || '')}${m.area ? '. ' : ''}${awayText(km)}</div>
        </div>
        <div class="obj-actions">
          <button class="icon-btn" data-marker="${esc(m.id)}" aria-label="Show on map" title="Show on map">${ICON.pin}</button>
          <button class="icon-btn" data-reroll="${item.key}" aria-label="Swap for another nearby" title="Swap for another nearby">${ICON.reroll}</button>
        </div>
        ${m.desc ? `<details class="obj-more"><summary>Details</summary><p>${esc(m.desc)}</p></details>` : ''}
      </li>`;
  }
  const t = taskById[item.taskId];
  if (!t) return '';
  // How far this objective's spot (its marker, or nearest unfound one of a set) is from the waypoint.
  const wp = locById[state.run?.waypointId];
  const spot = taskAnchor(t.id) || locById[t.locationId];
  const many = links.get(t.id) && links.get(t.id).mode !== 's' && links.get(t.id).ids.length > 1;
  const km = wp && spot ? kmBetween(spot, wp) : null;
  const away = km == null ? '' : `. ${many ? (km < 0.1 ? 'One right at the waypoint' : `Nearest ${km.toFixed(1)} km from the waypoint`) : awayText(km)}`;
  const more = [t.detail, t.howTo && `How to start: ${t.howTo}`, t.tips && `Tip: ${t.tips}`, t.reward && `Reward: ${t.reward}`].filter(Boolean);
  return `
    <li class="obj ${item.checked ? 'checked' : ''}" style="${kc(t.kind)}">
      <input type="checkbox" class="check" data-item="${item.key}" ${item.checked ? 'checked' : ''} aria-label="Done: ${esc(t.title)}">
      <div>
        <div class="obj-kind">${KINDS[t.kind] || t.kind}${t.questline ? `, ${esc(t.questline)}` : ''}</div>
        <div class="obj-title">${esc(t.title)}</div>
        <div class="obj-sub">${esc(taskWhere(t))}${away}${t.character && t.character !== 'any' ? `. ${t.character === 'jason' ? 'Jason' : 'Lucia'} only` : ''}${linkBadge(t.id)}</div>
      </div>
      <div class="obj-actions">
        ${links.has(t.id) || t.locationId ? `<button class="icon-btn" data-task-map="${t.id}" aria-label="Show on map" title="Show on map">${ICON.pin}</button>` : ''}
        <button class="icon-btn" data-reroll="${item.key}" aria-label="Swap for another objective" title="Swap for another objective">${ICON.reroll}</button>
      </div>
      ${more.length ? `<details class="obj-more"><summary>Details</summary>${more.map((m) => `<p>${esc(m)}</p>`).join('')}${t.confidence === 'low' ? '<p class="confidence-low">Unconfirmed by guides; may differ in-game.</p>' : ''}</details>` : ''}
    </li>`;
}

function renderExplore() {
  const p = $('#panel-explore');
  const run = state.run;
  if (!run) {
    const meters = DATA.regions.map((r) => {
      const locs = DATA.locations.filter((l) => l.region === r.id);
      const v = locs.filter((l) => state.visited[l.id]).length;
      const tasks = DATA.tasks.filter((t) => taskInRegion(t, r.id));
      const d = tasks.filter((t) => state.done[t.id]).length;
      const total = locs.length + tasks.length;
      return `
        <div class="region-meter" style="--rc:${r.color}">
          <span>${esc(r.name)}</span><span>${pct(v + d, total)}%</span>
          <div class="bar"><i style="width:${pct(v + d, total)}%"></i></div>
        </div>`;
    }).join('');
    const next = Object.values(gen.nextInQuestline(state))
      .filter((t) => !t.character || t.character === 'any' || state.settings.character === 'any' || t.character === state.settings.character)
      .map((t) => {
        const all = DATA.tasks.filter((x) => x.questline === t.questline);
        return { t, done: all.filter((x) => state.done[x.id]).length, total: all.length };
      })
      .sort((a, b) => (/cellerica/i.test(b.t.questline) - /cellerica/i.test(a.t.questline)) || (b.done > 0) - (a.done > 0) || b.total - a.total)
      .slice(0, 4);
    const quests = next.length ? `
      <h3 class="group-head" style="margin-top:26px">Unfinished questlines</h3>
      <ul class="clist">${next.map(({ t, done, total }) => `
        <li class="quest-row" style="${kc('mission')}">
          <div>
            <div class="ctitle">${esc(t.questline)}</div>
            <div class="cmeta">Next: ${esc(t.title)}. ${done} of ${total} done.</div>
          </div>
          <button class="btn" data-quest-task="${t.id}">Go</button>
        </li>`).join('')}</ul>` : '';
    p.innerHTML = `
      <div class="hero-empty">
        <h2>Where to next?</h2>
        <p>Get a random waypoint somewhere in Leonida and a few things to do around it. It favours places and activities you haven't ticked off yet.</p>
        <button class="btn btn-go" id="startBtn">Start exploring</button>
      </div>
      ${quests}
      <h3 class="group-head" style="margin-top:26px">By region</h3>
      <div class="empty-stats" aria-label="Progress by region">${meters}</div>`;
    return;
  }
  const r = regionById[run.regionId];
  const l = locById[run.waypointId];
  const allChecked = run.items.every((i) => i.checked);
  p.innerHTML = `
    <div class="run-head" style="--rc:${r.color}">
      <span class="run-region">${esc(r.name)}</span>
      <h2 class="run-title">${esc(l.name)}</h2>
      <p class="run-desc">${esc(l.description || r.description || '')}</p>
      <div class="btn-row">
        <button class="btn" data-focus="${l.id}">${ICON.pin} Show on map</button>
        <button class="btn" id="addObjBtn">${ICON.plus} Add objective</button>
      </div>
    </div>
    <ul class="objectives">${run.items.map(objectiveHTML).join('')}</ul>
    <div class="run-footer">
      <button class="btn ${allChecked ? 'btn-go' : ''}" id="finishBtn">${allChecked ? 'Finish and roll the next one' : 'Finish this run'}</button>
      <button class="btn btn-quiet" id="newWaypointBtn">Skip to a different waypoint</button>
    </div>`;
}

function startRun(opts = {}) {
  if (state.run) archiveRun();
  state.run = gen.generate(state, opts);
  persist();
  closeSheet();
  if (ui.tab !== 'explore') switchTab('explore');
  renderAll();
  drawer.open('half');
  $('#screen').scrollTop = 0;
  requestAnimationFrame(() => { layoutInsets(); map.focusRun(state.run); });
}

// Show a place on the map: on phones, get the drawer out of the way first.
function showOnMap(l) {
  drawer.collapse();
  openSheet({ type: 'location', location: l, noPan: true });
  requestAnimationFrame(() => { layoutInsets(); map.focusLocation(l); });
}

function nearestPlace(x, y) {
  let best = null, bd = Infinity;
  for (const l of DATA.locations) { const d = Math.hypot(l.x - x, l.y - y); if (d < bd) { bd = d; best = l; } }
  return best;
}

function archiveRun() {
  const run = state.run;
  if (!run) return;
  const checked = run.items.filter((i) => i.checked).length;
  state.history.unshift({ ...run, endedAt: Date.now(), checked });
  state.history = state.history.slice(0, 200);
  state.run = null;
}

function onItemToggle(key, checked) {
  const run = state.run;
  const item = run?.items.find((i) => i.key === key);
  if (!item) return;
  item.checked = checked;
  if (item.type === 'travel') setVisited(item.locationId, checked);
  if (item.type === 'task') setTaskDone(item.taskId, checked);
  if (item.type === 'marker') setFound(item.markerId, checked);
  syncRunChecks();
  persist();
  renderAll();
  if (checked && run.items.every((i) => i.checked)) toast('Run complete. Nice.');
}

// ---------- checklist ----------
function checklistItems() {
  const q = ui.q.trim().toLowerCase();
  if (ui.kind === 'places') {
    return DATA.locations
      .filter((l) => ui.region === 'all' || l.region === ui.region)
      .filter((l) => ui.status === 'all' || (ui.status === 'done') === !!state.visited[l.id])
      .filter((l) => !q || `${l.name} ${l.description || ''}`.toLowerCase().includes(q))
      .map((l) => ({ place: l }));
  }
  return DATA.tasks
    .filter((t) => ui.kind === 'all' || t.kind === ui.kind)
    .filter((t) => ui.region === 'all' || taskInRegion(t, ui.region))
    .filter((t) => ui.status === 'all' || (ui.status === 'done') === !!state.done[t.id])
    .filter((t) => !q || `${t.title} ${t.detail || ''} ${t.questline || ''} ${taskWhere(t)}`.toLowerCase().includes(q))
    .map((t) => ({ task: t }));
}

function groupKey(it) {
  if (it.place) return regionById[it.place.region]?.name || 'Elsewhere';
  return it.task.questline || KINDS[it.task.kind];
}

function checklistItemHTML(it) {
  if (it.place) {
    const l = it.place, done = !!state.visited[l.id];
    return `
      <li class="citem ${done ? 'done' : ''}">
        <input type="checkbox" class="check" style="--kc:var(--teal)" id="c-l-${l.id}" data-loc="${l.id}" ${done ? 'checked' : ''}>
        <label for="c-l-${l.id}"><div>
          <div class="ctitle">${esc(l.name)}</div>
          <div class="cmeta">${esc(l.type)}. <button class="clink" data-focus="${l.id}">Show on map</button></div>
        </div></label>
      </li>`;
  }
  const t = it.task, done = !!state.done[t.id];
  return `
    <li class="citem ${done ? 'done' : ''}">
      <input type="checkbox" class="check" style="${kc(t.kind)}" id="c-t-${t.id}" data-task="${t.id}" ${done ? 'checked' : ''}>
      <label for="c-t-${t.id}"><div>
        <div class="ctitle">${t.order != null && t.questline ? `${t.order}. ` : ''}${esc(t.title)}</div>
        <div class="cmeta"><span class="tag" style="${kc(t.kind)}">${KINDS[t.kind]}</span> in ${esc(taskWhere(t))}${links.has(t.id) || t.locationId ? `. <button class="clink" data-task-map="${t.id}">Show on map</button>` : ''}${linkBadge(t.id)}</div>
        ${t.detail ? `<div class="cdetail">${esc(t.detail)}</div>` : ''}
      </div></label>
    </li>`;
}

function renderChecklist() {
  const p = $('#panel-checklist');
  const kinds = Object.keys(KINDS).filter((k) => DATA.tasks.some((t) => t.kind === k));
  const counts = (k) => {
    const list = k === 'all' ? DATA.tasks : DATA.tasks.filter((t) => t.kind === k);
    return `${list.filter((t) => state.done[t.id]).length}/${list.length}`;
  };
  const items = checklistItems();
  const shown = items.slice(0, ui.limit);
  const groups = new Map();
  for (const it of shown) {
    const g = groupKey(it);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }
  const placeCount = `${DATA.locations.filter((l) => state.visited[l.id]).length}/${DATA.locations.length}`;
  p.innerHTML = `
    <input class="search" type="search" id="search" placeholder="Search missions, activities, places" value="${esc(ui.q)}">
    <div class="chips" role="group" aria-label="Type">
      <button class="chip" data-kind="all" aria-pressed="${ui.kind === 'all'}">All ${counts('all')}</button>
      ${kinds.map((k) => `<button class="chip" data-kind="${k}" style="${kc(k)}" aria-pressed="${ui.kind === k}">${KINDS[k]} ${counts(k)}</button>`).join('')}
      <button class="chip" data-kind="places" aria-pressed="${ui.kind === 'places'}">Places ${placeCount}</button>
    </div>
    <div class="filter-row">
      <select class="select" id="regionFilter" aria-label="Region">
        <option value="all">All regions</option>
        ${DATA.regions.map((r) => `<option value="${r.id}" ${ui.region === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
      </select>
      <select class="select" id="statusFilter" aria-label="Status">
        <option value="open" ${ui.status === 'open' ? 'selected' : ''}>Not done</option>
        <option value="done" ${ui.status === 'done' ? 'selected' : ''}>Done</option>
        <option value="all" ${ui.status === 'all' ? 'selected' : ''}>Everything</option>
      </select>
    </div>
    ${items.length ? '' : `<p class="cdetail">Nothing matches. ${ui.status === 'open' ? 'Either it is all done, or try another filter.' : 'Try another filter.'}</p>`}
    ${[...groups].map(([g, list]) => `
      <div class="group">
        <h3 class="group-head">${esc(g)}</h3>
        <ul class="clist">${list.map(checklistItemHTML).join('')}</ul>
      </div>`).join('')}
    ${items.length > ui.limit ? `<button class="btn more-btn" id="moreBtn">Show ${Math.min(60, items.length - ui.limit)} more of ${items.length - ui.limit}</button>` : ''}`;
}

// ---------- log ----------
function renderLog() {
  const p = $('#panel-log');
  const runs = state.history;
  const totalChecked = runs.reduce((s, r) => s + (r.checked || 0), 0);
  const fmt = (ts) => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  p.innerHTML = `
    <div class="stat-grid">
      <div class="stat"><b>${runs.length}</b><span>Runs finished</span></div>
      <div class="stat"><b>${totalChecked}</b><span>Objectives ticked</span></div>
      <div class="stat"><b>${Object.keys(state.visited).length}</b><span>Places seen</span></div>
    </div>
    ${markerById.size ? markerProgressHTML() : ''}
    ${runs.length ? `<ul class="log-list">${runs.map((r) => `
      <li class="log-item">
        <h4>${esc(locById[r.waypointId]?.name || 'Unknown')}, ${esc(regionById[r.regionId]?.name || '')}</h4>
        <p>${fmt(r.createdAt)}. ${r.checked}/${r.items.length} objectives done.</p>
      </li>`).join('')}</ul>` : '<p class="cdetail">Finished runs show up here. Start one from the Explore tab.</p>'}`;
}

function markerProgressHTML() {
  const rows = GROUPS.filter(([g]) => g === 'collect' || g === 'activity').flatMap(([g]) =>
    Object.entries(CATS).filter(([, c]) => c.group === g && c.track).map(([id, c]) => {
      let total = 0, done = 0;
      for (const m of markerById.values()) if (m.cat === id) { total++; if (state.found[m.id]) done++; }
      return { id, c, total, done };
    })).filter((r) => r.total);
  return `
    <h3 class="group-head">Collectibles and activities</h3>
    <div class="empty-stats marker-progress">${rows.map(({ c, total, done }) => `
      <div class="region-meter" style="--rc:${c.color}">
        <span>${esc(c.label)}</span><span>${done}/${total}</span>
        <div class="bar"><i style="width:${pct(done, total)}%"></i></div>
      </div>`).join('')}</div>
    <h3 class="group-head" style="margin-top:22px">Finished runs</h3>`;
}

// ---------- settings ----------
function renderSettings() {
  const s = state.settings;
  const p = $('#panel-settings');
  const seg = (name, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-set="${name}" data-val="${v}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join('')}</div>`;
  const toggle = (name, label, hint) => `
    <label class="toggle"><span>${label}</span><small>${hint}</small><input type="checkbox" data-toggle="${name}" ${s[name] ? 'checked' : ''}></label>`;
  p.innerHTML = `
    <div class="field"><span>Playing as</span>${seg('character', [['any', 'Either'], ['jason', 'Jason'], ['lucia', 'Lucia']], s.character)}
      <small>Hides objectives the other protagonist has to do.</small></div>
    <div class="field"><span>Objectives per run</span>${seg('objectives', [[2, '2'], [3, '3'], [4, '4'], [5, '5']], s.objectives)}
      <small>Not counting the waypoint and the "while you're there" extra.</small></div>
    <div class="field"><span>Nearby collectibles and activities</span>${seg('nearbyMarkers', [[0, 'None'], [1, '1'], [2, '2'], [3, '3']], s.nearbyMarkers)}
      <small>Added to each run from the map markers within about 1.5 km of the waypoint.</small></div>
    ${toggle('includeMissions', 'Include side missions', 'Questlines are offered one mission at a time, in order.')}
    ${toggle('boostCellerica', 'Push the Cellerica questline', 'Andy\'s missions come up more often until they\'re done.')}
    ${toggle('preferUnvisited', 'Prefer new places', 'Waypoints lean toward places you haven\'t visited.')}
    <hr class="sep">
    <div class="field"><span>Backup</span>
      <small>Progress lives in this browser only. Export it to move to another device.</small>
      <div class="btn-row">
        <button class="btn" id="exportBtn">Export</button>
        <button class="btn" id="importBtn">Import</button>
        <input type="file" id="importFile" accept="application/json" hidden>
      </div>
    </div>
    <div class="field"><span>Start over</span>
      <div class="btn-row"><button class="btn" id="resetBtn">Clear all progress</button></div>
    </div>
    <p class="fineprint">Fan-made companion, not affiliated with Rockstar Games or Take-Two.
    Map tiles and landmark positions: <a href="https://map.gtadb.org" target="_blank" rel="noopener">GTADB.org</a> and contributors, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Collectible, activity and service markers: <a href="https://github.com/fbritoferreira/gta6" target="_blank" rel="noopener">Open GTA 6 Map</a> (fbritoferreira and contributors), CC BY 4.0, regrouped into this app's categories. Some place positions were cross-checked against <a href="https://jeanropke.github.io/GTAVIMap/" target="_blank" rel="noopener">GTAVIMap</a> by jeanropke.
    Content compiled ${esc(DATA.meta?.compiled || '')} from community guides${DATA.meta?.sources?.length ? `: ${DATA.meta.sources.slice(0, 12).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u).hostname.replace('www.', ''))}</a>`).join(', ')}` : ''}.</p>`;
}

// ---------- sheet (map selection) ----------
let sheetSel = null;
function refreshSheet() {
  if (!sheetSel || $('#sheet').hidden) return;
  openSheet({ ...sheetSel, noPan: true, refresh: true });
  const tid = sheetSel.type === 'task' ? sheetSel.taskId : sheetSel.fromTask;
  if (tid && links.has(tid)) map.highlight(links.get(tid).ids, state.found);
}
function openSheet(sel) {
  sheetSel = sel;
  if (!sel.refresh && sel.type !== 'task' && !sel.fromTask && !sel.keepHighlight) map.highlight([]);
  const body = $('#sheetBody');
  $('#sheet').dataset.type = sel.type;
  if (sel.type === 'layers') {
    const cats = map.categories();
    const credit = markerMeta.sources.map((src) => `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name)}</a>`).join(' and ');
    body.innerHTML = `
      <h3 id="sheetTitle">Map layers</h3>
      <ul class="legend-list">
        <li><i class="lg lg-open"></i>Place to explore</li>
        <li><i class="lg lg-tasks"></i>Has open objectives</li>
        <li><i class="lg lg-visited"></i>Visited</li>
        <li><i class="lg lg-approx"></i>Position approximate</li>
      </ul>
      <label class="toggle"><span>Hide what I've ticked off</span><small>Found collectibles and finished activities disappear from the map.</small><input type="checkbox" data-toggle="hideFound" ${state.settings.hideFound ? 'checked' : ''}></label>
      ${cats.length && cats.some((c) => c.count) ? GROUPS.map(([g, label]) => {
        const list = cats.filter((c) => c.group === g && c.count);
        if (!list.length) return '';
        return `
        <div class="layer-group">
          <div class="layer-head"><h4>${esc(label)}</h4>
            <button class="clink" data-layer-all="${g}">${list.every((c) => c.on) ? 'Hide all' : 'Show all'}</button></div>
          <div class="layer-grid">${list.map((c) => `
            <label class="layer-opt" style="--pc:${c.color}">
              <input type="checkbox" data-layer-cat="${c.id}" ${c.on ? 'checked' : ''}>
              <span class="poi-icon">${glyphSVG(c.id)}</span>
              <span class="layer-name">${esc(c.label)}</span><small>${c.track ? `${c.done}/` : ''}${c.count}</small>
            </label>`).join('')}
          </div>
        </div>`;
      }).join('') : '<p>Loading markers…</p>'}
      <p class="fineprint-inline">Busy layers show up as you zoom in. Marker data: ${credit || 'loading'}, CC BY 4.0.</p>`;
  } else if (sel.type === 'task') {
    const t = taskById[sel.taskId], l = links.get(sel.taskId);
    const { found, total } = linkProgress(sel.taskId);
    const wp = locById[state.run?.waypointId];
    const ref = wp || locById[t.locationId];
    const list = l.ids.map((id) => markerById.get(id))
      .sort((a, b) => (!!state.found[a.id] - !!state.found[b.id]) || (ref ? Math.hypot(a.x - ref.x, a.y - ref.y) - Math.hypot(b.x - ref.x, b.y - ref.y) : 0));
    const shown = list.slice(0, 12);
    body.innerHTML = `
      <span class="run-region" style="--rc:var(--k-${t.kind})">${esc(KINDS[t.kind])}</span>
      <h3 id="sheetTitle">${esc(t.title)}</h3>
      ${t.detail ? `<p>${esc(t.detail)}</p>` : ''}
      ${l.mode === 'v'
        ? `<p class="fineprint-inline">Highlighted on the map: ${total} place${total === 1 ? '' : 's'} where you can find it.</p>`
        : `<div class="set-progress"><b>${found}</b> of ${total} ticked off on the map<div class="bar"><i style="width:${pct(found, total)}%"></i></div></div>
      <label class="toggle"><span>Done</span><small>Ticks off all ${total} on the map. Ticking them off one by one also completes it.</small><input type="checkbox" data-task="${t.id}" ${state.done[t.id] ? 'checked' : ''}></label>`}
      <ul class="clist marker-list">${shown.map((m) => `
        <li class="mrow ${state.found[m.id] ? 'done' : ''}" style="--pc:${CATS[m.cat].color}">
          ${CATS[m.cat].track && l.mode !== 'v' ? `<input type="checkbox" class="check" style="--kc:${CATS[m.cat].color}" data-found="${esc(m.id)}" ${state.found[m.id] ? 'checked' : ''} aria-label="${CATS[m.cat].track === 'found' ? 'Found' : 'Done'}: ${esc(markerTitle(m))}">` : `<span class="poi-icon">${glyphSVG(m.cat)}</span>`}
          <button class="mrow-main" data-marker="${esc(m.id)}"><span class="ctitle">${esc(markerTitle(m))}</span>
          ${m.desc || m.area ? `<span class="cmeta">${esc(m.desc ? m.desc.slice(0, 80) + (m.desc.length > 80 ? '…' : '') : m.area)}</span>` : ''}</button>
        </li>`).join('')}</ul>
      ${list.length > shown.length ? `<p class="fineprint-inline">And ${list.length - shown.length} more, highlighted on the map.</p>` : ''}`;
  } else if (sel.type === 'marker') {
    const m = sel.marker, c = CATS[m.cat];
    const near = nearestPlace(m.x, m.y);
    const km = near ? (Math.hypot(near.x - m.x, near.y - m.y) * DATA.meta.world.metersPerUnit / 1000) : 0;
    const isFound = !!state.found[m.id];
    body.innerHTML = `
      <span class="run-region" style="--rc:${c.color}">${esc(m.type || c.label)}</span>
      <h3 id="sheetTitle">${esc(markerTitle(m))}</h3>
      ${sel.fromTask && links.get(sel.fromTask)?.mode !== 's' ? `<button class="clink back-link" data-task-map="${sel.fromTask}">Back to ${esc(taskById[sel.fromTask].title)}</button>` : ''}
      ${m.desc ? `<p>${esc(m.desc)}</p>` : ''}
      ${m.area || m.ultimate ? `<p class="fineprint-inline">${esc(m.area)}${m.area && m.ultimate ? '. ' : ''}${m.ultimate ? 'Ultimate Edition only.' : ''}</p>` : ''}
      ${partOfHTML(m)}
      ${c.track ? `<label class="toggle"><span>${c.track === 'found' ? 'Found it' : 'Done'}</span><small>${c.track === 'found' ? 'Tick it off so runs and the map skip it.' : 'Tick it off once you have done it.'}</small><input type="checkbox" data-found="${esc(m.id)}" ${isFound ? 'checked' : ''}></label>` : ''}
      ${near ? `<div class="btn-row"><button class="btn btn-go btn-sheet" data-waypoint="${near.id}">Explore around here</button></div>
      <p class="fineprint-inline">Starts a run from ${esc(near.name)}${km > 0.15 ? `, ${km.toFixed(1)} km away` : ''}.</p>` : ''}`;
  } else if (sel.type === 'location') {
    const l = sel.location;
    const r = regionById[l.region];
    const here = DATA.tasks.filter((t) => t.locationId === l.id);
    const visited = !!state.visited[l.id];
    body.innerHTML = `
      <span class="run-region" style="--rc:${r?.color}">${esc(r?.name)}</span>
      <h3 id="sheetTitle">${esc(l.name)}</h3>
      <p>${esc(l.description || '')}${l.approx ? ' <span class="confidence-low">Map position is approximate.</span>' : ''}</p>
      <div class="btn-row">
        <button class="btn btn-go btn-sheet" data-waypoint="${l.id}">Explore from here</button>
      </div>
      <label class="toggle"><span>Visited</span><small>Tick it off if you've already been.</small><input type="checkbox" data-loc="${l.id}" ${visited ? 'checked' : ''}></label>
      ${here.length ? `<ul class="clist">${here.map((t) => checklistItemHTML({ task: t })).join('')}</ul>` : ''}`;
  } else {
    const r = sel.region;
    const locs = DATA.locations.filter((l) => l.region === r.id);
    const tasks = DATA.tasks.filter((t) => taskInRegion(t, r.id));
    body.innerHTML = `
      <span class="run-region" style="--rc:${r.color}">Region</span>
      <h3 id="sheetTitle">${esc(r.name)}</h3>
      <p>${esc(r.description || '')}</p>
      <p>${locs.filter((l) => state.visited[l.id]).length} of ${locs.length} places visited. ${tasks.filter((t) => state.done[t.id]).length} of ${tasks.length} objectives done.</p>
      <div class="btn-row"><button class="btn btn-go btn-sheet" data-region-run="${r.id}">Explore ${esc(r.name)}</button></div>`;
  }
  const wasHidden = $('#sheet').hidden;
  $('#sheet').hidden = false;
  if (!sel.refresh) $('.sheet-card').scrollTop = 0;
  $('.sheet-card').style.transform = '';
  if (wasHidden) $('.sheet-card').classList.add('rising');
  drawer.collapse();
  requestAnimationFrame(() => {
    layoutInsets();
    if (sel.refresh) return;
    const at = sel.type === 'location' ? sel.location : sel.type === 'marker' ? sel.marker : null;
    if (at && !sel.noPan) map.ensureVisible(at.x, at.y);
  });
}
function partOfHTML(m) {
  const tids = tasksByMarker.get(m.id) || [];
  if (!tids.length) return '';
  return `<div class="part-of"><span class="part-of-label">Objective${tids.length > 1 ? 's' : ''}</span>${tids.slice(0, 4).map((tid) => {
    const t = taskById[tid], l = links.get(tid);
    const prog = l.mode === 'a' ? (() => { const { found, total } = linkProgress(tid); return ` <small>${found}/${total}</small>`; })() : '';
    return `<button class="part-of-item ${state.done[tid] ? 'done' : ''}" ${l.mode === 'a' || l.mode === 'v' ? `data-task-map="${tid}"` : 'disabled'} style="--kc:var(--k-${t.kind})">
      <span>${esc(t.title)}</span>${prog}${state.done[tid] ? ' <small>Done</small>' : ''}</button>`;
  }).join('')}</div>`;
}

function closeSheet() {
  if ($('#sheet').hidden) return;
  map.highlight([]);
  sheetSel = null;
  $('#sheet').hidden = true;
  requestAnimationFrame(layoutInsets);
}

// Drag the card's grip down to dismiss it (phones).
(() => {
  const card = $('.sheet-card');
  card.addEventListener('animationend', () => card.classList.remove('rising'));
  let d = null;
  $('#sheetGrip').addEventListener('pointerdown', (e) => {
    d = { y: e.clientY, t: performance.now(), dy: 0 };
    card.style.transition = 'none';
    const move = (ev) => { d.dy = Math.max(0, ev.clientY - d.y); card.style.transform = `translateY(${d.dy}px)`; };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      card.style.transition = '';
      const v = d.dy / Math.max(1, performance.now() - d.t);
      if (d.dy > 90 || v > 0.6) closeSheet();
      card.style.transform = '';
      d = null;
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
})();

// ---------- tabs ----------
function switchTab(tab, fromTap = false) {
  if (fromTap && drawer.mobile) {
    // Tapping the open tab again tucks the drawer away; any other tab opens it.
    if (tab === ui.tab && drawer.snap !== 'peek') { drawer.collapse(); return; }
    drawer.open(tab === 'explore' ? 'half' : 'full');
    closeSheet();
  }
  ui.tab = tab;
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `panel-${tab}`; });
  renderPanel();
  try { localStorage.setItem('leonida-wanderer:tab', tab); } catch {}
}

function renderPanel() {
  ({ explore: renderExplore, checklist: renderChecklist, log: renderLog, settings: renderSettings })[ui.tab]();
}

function renderAll() {
  renderProgress();
  renderPeek();
  renderPanel();
  map.renderState(state, state.run);
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('tab')) return switchTab(b.dataset.tab, true);
  if (b.id === 'startBtn' || b.id === 'startBtnPeek') return startRun();
  if (b.id === 'waypointBtn' && state.run) { drawer.collapse(); closeSheet(); return requestAnimationFrame(() => { layoutInsets(); map.focusRun(state.run); }); }
  if (b.id === 'layersBtn') return openSheet({ type: 'layers' });
  if (b.id === 'newWaypointBtn') return startRun();
  if (b.id === 'finishBtn') {
    const all = state.run.items.every((i) => i.checked);
    archiveRun(); persist();
    if (all) return startRun();
    renderAll(); toast('Run saved to your log');
    return;
  }
  if (b.id === 'addObjBtn') { state.run = gen.addObjective(state, state.run); persist(); return renderAll(); }
  if (b.dataset.reroll) { state.run = gen.reroll(state, state.run, b.dataset.reroll); persist(); return renderAll(); }
  if (b.dataset.focus) { const l = locById[b.dataset.focus]; if (l) showOnMap(l); return; }
  if (b.dataset.taskMap) return showTaskOnMap(b.dataset.taskMap);
  if (b.dataset.marker) {
    const m = markerById.get(b.dataset.marker);
    if (!m) return;
    drawer.collapse();
    const fromTask = sheetSel?.type === 'task' ? sheetSel.taskId : null;
    openSheet({ type: 'marker', marker: m, noPan: true, fromTask });
    return requestAnimationFrame(() => { layoutInsets(); map.focusPoint(m.x, m.y); });
  }
  if (b.dataset.layerAll) {
    const list = map.categories().filter((c) => c.group === b.dataset.layerAll && c.count);
    const value = !list.every((c) => c.on);
    for (const c of list) map.setCategory(c.id, value);
    return openSheet({ type: 'layers' });
  }
  if (b.dataset.waypoint) return startRun({ waypointId: b.dataset.waypoint });
  if (b.dataset.regionRun) return startRun({ regionId: b.dataset.regionRun });
  if (b.dataset.questTask) return startRun({ taskId: b.dataset.questTask });
  if (b.dataset.kind) { ui.kind = b.dataset.kind; ui.limit = 60; return renderChecklist(); }
  if (b.id === 'moreBtn') { ui.limit += 60; return renderChecklist(); }
  if (b.dataset.set) {
    const v = b.dataset.val;
    state.settings[b.dataset.set] = ['objectives', 'nearbyMarkers'].includes(b.dataset.set) ? Number(v) : v;
    persist(); return renderSettings();
  }
  if (b.id === 'exportBtn') {
    const blob = new Blob([store.exportState(state)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `leonida-wanderer-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); URL.revokeObjectURL(a.href); return toast('Backup downloaded');
  }
  if (b.id === 'importBtn') return $('#importFile').click();
  if (b.id === 'resetBtn') {
    if (confirm('Clear every check-off, visited place and run? This cannot be undone.')) { state = store.reset(); persist(); renderAll(); toast('Progress cleared'); }
    return;
  }
  if (b.id === 'sheetClose') return closeSheet();
  if (b.id === 'zoomIn') return map.zoomIn();
  if (b.id === 'zoomOut') return map.zoomOut();
  if (b.id === 'zoomReset') { drawer.collapse(); return requestAnimationFrame(() => { layoutInsets(); map.reset(); }); }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.item) return onItemToggle(t.dataset.item, t.checked);
  if (t.dataset.task) {
    setTaskDone(t.dataset.task, t.checked);
    persist(); renderProgress(); renderPeek(); map.renderState(state, state.run);
    t.closest('.citem')?.classList.toggle('done', t.checked);
    if (ui.tab !== 'checklist') renderPanel();
    refreshSheet();
    return;
  }
  if (t.dataset.loc) {
    setVisited(t.dataset.loc, t.checked);
    syncRunChecks();
    persist(); renderProgress(); renderPeek(); map.renderState(state, state.run);
    t.closest('.citem')?.classList.toggle('done', t.checked);
    if (ui.tab === 'explore') renderExplore();
    return;
  }
  if (t.dataset.toggle) {
    state.settings[t.dataset.toggle] = t.checked;
    if (t.dataset.toggle === 'hideFound') map.setHideFound(t.checked);
    return persist();
  }
  if (t.dataset.found) {
    setFound(t.dataset.found, t.checked);
    persist(); renderProgress(); renderPeek(); map.renderState(state, state.run);
    renderPanel();
    refreshSheet();
    return;
  }
  if (t.dataset.layerCat) {
    if (map.setCategory(t.dataset.layerCat, t.checked) === 'zoom') toast('Zoom in to see them');
    return;
  }
  if (t.id === 'regionFilter') { ui.region = t.value; ui.limit = 60; return renderChecklist(); }
  if (t.id === 'statusFilter') { ui.status = t.value; ui.limit = 60; return renderChecklist(); }
  if (t.id === 'importFile' && t.files[0]) {
    t.files[0].text().then((txt) => {
      try { state = store.importState(txt); persist(); renderAll(); toast('Backup restored'); }
      catch (err) { toast(err.message); }
    });
  }
});

let searchTimer;
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search') return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    ui.q = e.target.value; ui.limit = 60;
    const pos = e.target.selectionStart;
    renderChecklist();
    const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
  }, 180);
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

// ---------- clock ----------
function tick() {
  $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
tick(); setInterval(tick, 15000);

const ICON = {
  reroll: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M12 2C8 2 5 5 5 9c0 5.5 7 13 7 13s7-7.5 7-13c0-4-3-7-7-7z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="9" r="2.5" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
};

// ---------- boot ----------
try { const t = localStorage.getItem('leonida-wanderer:tab'); if (t && KINDS && ['explore', 'checklist', 'log', 'settings'].includes(t)) ui.tab = t; } catch {}
switchTab(ui.tab);
renderAll();
requestAnimationFrame(() => {
  layoutInsets();
  if (state.run) map.focusRun(state.run);
});

// Tapping the peek strip (not its buttons) opens the drawer.
$('#peek').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (drawer.snap === 'peek') drawer.set('half');
});
