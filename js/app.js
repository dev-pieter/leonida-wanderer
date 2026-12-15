import DATA from './data.js';
import * as store from './store.js';
import { createGenerator } from './generator.js';
import { createMap } from './map.js';
import { createMap3D, webglAvailable } from './map3d.js';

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

const map = DATA.meta.map && webglAvailable()
  ? createMap3D($('#map'), DATA, { onSelect: openSheet })
  : createMap($('#map'), DATA, { onSelect: openSheet });
if (!map.toggleTilt) $('#tiltBtn').hidden = true;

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
  const t = taskById[item.taskId];
  if (!t) return '';
  const more = [t.detail, t.howTo && `How to start: ${t.howTo}`, t.tips && `Tip: ${t.tips}`, t.reward && `Reward: ${t.reward}`].filter(Boolean);
  return `
    <li class="obj ${item.checked ? 'checked' : ''}" style="${kc(t.kind)}">
      <input type="checkbox" class="check" data-item="${item.key}" ${item.checked ? 'checked' : ''} aria-label="Done: ${esc(t.title)}">
      <div>
        <div class="obj-kind">${KINDS[t.kind] || t.kind}${t.questline ? `, ${esc(t.questline)}` : ''}</div>
        <div class="obj-title">${esc(t.title)}</div>
        <div class="obj-sub">${esc(taskWhere(t))}${t.character && t.character !== 'any' ? `. ${t.character === 'jason' ? 'Jason' : 'Lucia'} only` : ''}</div>
      </div>
      <div class="obj-actions">
        ${t.locationId ? `<button class="icon-btn" data-focus="${t.locationId}" aria-label="Show on map" title="Show on map">${ICON.pin}</button>` : ''}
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
  renderAll();
  map.focusRun(state.run);
  closeSheet();
  if (ui.tab !== 'explore') switchTab('explore');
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
        <div class="cmeta"><span class="tag" style="${kc(t.kind)}">${KINDS[t.kind]}</span> in ${esc(taskWhere(t))}${t.locationId ? `. <button class="clink" data-focus="${t.locationId}">Show on map</button>` : ''}</div>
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
    ${runs.length ? `<ul class="log-list">${runs.map((r) => `
      <li class="log-item">
        <h4>${esc(locById[r.waypointId]?.name || 'Unknown')}, ${esc(regionById[r.regionId]?.name || '')}</h4>
        <p>${fmt(r.createdAt)}. ${r.checked}/${r.items.length} objectives done.</p>
      </li>`).join('')}</ul>` : '<p class="cdetail">Finished runs show up here. Start one from the Explore tab.</p>'}`;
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
    Map tiles and landmark positions: <a href="https://map.gtadb.org" target="_blank" rel="noopener">GTADB.org</a> and contributors, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Tiles are stitched and downscaled here, and the 3D relief is an approximation derived from them, not GTADB's elevation data.
    Content compiled ${esc(DATA.meta?.compiled || '')} from community guides${DATA.meta?.sources?.length ? `: ${DATA.meta.sources.slice(0, 12).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u).hostname.replace('www.', ''))}</a>`).join(', ')}` : ''}.</p>`;
}

// ---------- sheet (map selection) ----------
function openSheet(sel) {
  const body = $('#sheetBody');
  if (sel.type === 'location') {
    const l = sel.location;
    const r = regionById[l.region];
    const here = DATA.tasks.filter((t) => t.locationId === l.id);
    const visited = !!state.visited[l.id];
    body.innerHTML = `
      <span class="run-region" style="--rc:${r?.color}">${esc(r?.name)}</span>
      <h3 id="sheetTitle">${esc(l.name)}</h3>
      <p>${esc(l.description || '')}${l.approx ? ' <span class="confidence-low">Map position is approximate.</span>' : ''}</p>
      <div class="btn-row">
        <button class="btn btn-go" style="font-size:20px;padding:12px" data-waypoint="${l.id}">Explore from here</button>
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
      <div class="btn-row"><button class="btn btn-go" style="font-size:20px;padding:12px" data-region-run="${r.id}">Explore ${esc(r.name)}</button></div>`;
  }
  $('#sheet').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; }

// ---------- tabs ----------
function switchTab(tab) {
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
  renderPanel();
  map.renderState(state, state.run);
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('tab')) return switchTab(b.dataset.tab);
  if (b.id === 'startBtn') return startRun();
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
  if (b.dataset.focus) { const l = locById[b.dataset.focus]; if (l) { map.focusLocation(l); openSheet({ type: 'location', location: l }); } return; }
  if (b.dataset.waypoint) return startRun({ waypointId: b.dataset.waypoint });
  if (b.dataset.regionRun) return startRun({ regionId: b.dataset.regionRun });
  if (b.dataset.questTask) return startRun({ taskId: b.dataset.questTask });
  if (b.dataset.kind) { ui.kind = b.dataset.kind; ui.limit = 60; return renderChecklist(); }
  if (b.id === 'moreBtn') { ui.limit += 60; return renderChecklist(); }
  if (b.dataset.set) {
    const v = b.dataset.val;
    state.settings[b.dataset.set] = b.dataset.set === 'objectives' ? Number(v) : v;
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
  if (b.id === 'zoomReset') return map.reset();
  if (b.id === 'tiltBtn') { const on = map.toggleTilt(); b.setAttribute('aria-pressed', String(on)); return; }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.item) return onItemToggle(t.dataset.item, t.checked);
  if (t.dataset.task) {
    setTaskDone(t.dataset.task, t.checked);
    const it = state.run?.items.find((i) => i.taskId === t.dataset.task);
    if (it) it.checked = t.checked;
    persist(); renderProgress(); map.renderState(state, state.run);
    t.closest('.citem')?.classList.toggle('done', t.checked);
    if (ui.tab !== 'checklist') renderPanel();
    return;
  }
  if (t.dataset.loc) {
    setVisited(t.dataset.loc, t.checked);
    const it = state.run?.items.find((i) => i.type === 'travel' && i.locationId === t.dataset.loc);
    if (it) it.checked = t.checked;
    persist(); renderProgress(); map.renderState(state, state.run);
    t.closest('.citem')?.classList.toggle('done', t.checked);
    if (ui.tab === 'explore') renderExplore();
    return;
  }
  if (t.dataset.toggle) { state.settings[t.dataset.toggle] = t.checked; return persist(); }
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
if (state.run) requestAnimationFrame(() => map.focusRun(state.run));
