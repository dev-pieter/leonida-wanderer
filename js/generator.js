// Builds a random-but-fair exploration run: a region, a waypoint inside it and
// a list of nearby objectives, biased toward what the player hasn't done yet.

// Chance of each kind showing up, independent of how many entries it has.
const KIND_WEIGHT = {
  mission: 2.4,
  activity: 2.2,
  collectible: 1.2,
  event: 1.0,
  vehicle: 0.6,
  wildlife: 0.5,
  trophy: 0.4,
};

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function weightedPick(items, weightOf) {
  const weights = items.map((it) => Math.max(0, weightOf(it)));
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return null;
  let r = Math.random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

export function createGenerator(data) {
  const locById = Object.fromEntries(data.locations.map((l) => [l.id, l]));
  const regionById = Object.fromEntries(data.regions.map((r) => [r.id, r]));
  const taskById = Object.fromEntries(data.tasks.map((t) => [t.id, t]));

  // For questlines only the next unfinished mission is eligible.
  function nextInQuestline(state) {
    const next = {};
    for (const t of data.tasks) {
      if (!t.questline || t.order == null) continue;
      if (state.done[t.id]) continue;
      const cur = next[t.questline];
      if (!cur || t.order < cur.order) next[t.questline] = t;
    }
    return next;
  }

  function characterOk(task, setting) {
    if (!task.character || task.character === 'any' || setting === 'any') return true;
    return task.character === setting;
  }

  function eligibleTasks(state) {
    const s = state.settings;
    const nextQ = nextInQuestline(state);
    return data.tasks.filter((t) => {
      if (t.kind === 'mission' && !s.includeMissions) return false;
      if (!characterOk(t, s.character)) return false;
      if (t.questline && t.order != null && nextQ[t.questline]?.id !== t.id) return false;
      if (state.done[t.id] && !t.repeatable) return false;
      return true;
    });
  }

  function taskRegions(t) {
    if (t.locationId && locById[t.locationId]) return [locById[t.locationId].region];
    return t.regions && t.regions.length ? t.regions : ['*'];
  }

  function recentlyOffered(state, n = 3) {
    const seen = new Set();
    const runs = [state.run, ...state.history].filter(Boolean).slice(0, n);
    for (const r of runs) for (const it of r.items) if (it.taskId) seen.add(it.taskId);
    return seen;
  }

  function recentWaypoints(state, n = 8) {
    return new Set([state.run, ...state.history].filter(Boolean).slice(0, n).map((r) => r.waypointId));
  }

  function recentRegions(state, n = 2) {
    return [state.run, ...state.history].filter(Boolean).slice(0, n).map((r) => r.regionId);
  }

  function chooseRegion(state, pool) {
    const recent = recentRegions(state);
    return weightedPick(data.regions, (r) => {
      const open = pool.filter((t) => taskRegions(t).includes(r.id)).length;
      const unvisited = data.locations.filter((l) => l.region === r.id && !state.visited[l.id]).length;
      let w = 1 + Math.sqrt(open) * 2 + unvisited * 0.6;
      if (recent.includes(r.id)) w *= 0.2;
      return w;
    });
  }

  function chooseWaypoint(state, region, pool) {
    const recent = recentWaypoints(state);
    const locs = data.locations.filter((l) => l.region === region.id);
    if (!locs.length) return pick(data.locations);
    return weightedPick(locs, (l) => {
      let w = 1;
      if (state.settings.preferUnvisited && !state.visited[l.id]) w *= 4;
      if (recent.has(l.id)) w *= 0.05;
      const anchored = pool.filter((t) => t.locationId === l.id).length;
      w *= 1 + anchored * 1.5;
      if (l.type === 'landmark' || l.type === 'venue') w *= 1.2;
      return w;
    });
  }

  function scoreTask(t, ctx) {
    const { state, region, waypoint, recent, celleBoost } = ctx;
    let w = 1;
    const regs = taskRegions(t);
    if (t.locationId && locById[t.locationId]) {
      const anchor = locById[t.locationId];
      const d = dist(anchor, waypoint);
      if (anchor.region !== region.id && d > 12) return 0; // too far to be part of this trip
      w *= 3 / (1 + d / 6); // close to the waypoint wins
      if (d > 25) w *= 0.3;
    } else if (regs.includes(region.id)) {
      w *= 1.2;
    } else if (regs.includes('*')) {
      if (ctx.anywhereUsed) return 0; // at most one "anywhere" objective per run
      w *= 0.25;
    } else {
      return 0; // other region, not anchored nearby
    }
    if (state.done[t.id]) w *= 0.15; // repeatables already tried once
    if (recent.has(t.id)) w *= 0.25;
    if (celleBoost && t.questline && /cellerica/i.test(t.questline)) w *= 3;
    if (t.priority) w *= t.priority;
    return w;
  }

  function pickTasks(state, region, waypoint, count, exclude = new Set(), kindsUsed = new Map()) {
    const pool = eligibleTasks(state).filter((t) => !exclude.has(t.id));
    const ctx = {
      anywhereUsed: [...exclude].some((id) => { const t = taskById[id]; return t && !t.locationId && taskRegions(t).includes('*'); }),
      state, region, waypoint,
      recent: recentlyOffered(state),
      celleBoost: state.settings.boostCellerica,
    };
    const picked = [];
    const usedQ = new Set();
    for (let i = 0; i < count; i++) {
      const cands = pool.filter((t) => !picked.includes(t) && !(t.questline && usedQ.has(t.questline)));
      // Score every candidate, then pick a kind (so big lists don't drown small ones), then a task.
      const byKind = new Map();
      for (const c of cands) {
        const w = scoreTask(c, ctx);
        if (w <= 0) continue;
        if (!byKind.has(c.kind)) byKind.set(c.kind, []);
        byKind.get(c.kind).push([c, w]);
      }
      const kinds = [...byKind.keys()];
      const kind = weightedPick(kinds, (k) => {
        const best = Math.max(...byKind.get(k).map(([, w]) => w));
        const used = kindsUsed.get(k) || 0;
        return (KIND_WEIGHT[k] ?? 1) * Math.min(2, 0.6 + best / 2) * Math.pow(0.12, used);
      });
      if (!kind) break;
      const entry = weightedPick(byKind.get(kind), ([, w]) => w);
      const t = entry[0];
      picked.push(t);
      if (taskRegions(t).includes('*') && !t.locationId) ctx.anywhereUsed = true;
      if (t.questline) usedQ.add(t.questline);
      kindsUsed.set(t.kind, (kindsUsed.get(t.kind) || 0) + 1);
    }
    return picked;
  }

  function taskItem(t) {
    return { key: `t:${t.id}:${Date.now().toString(36)}${rand(1e4)}`, type: 'task', taskId: t.id, checked: false };
  }

  function ambientItem(region, exclude = []) {
    const options = data.ambient.filter((a) =>
      (!a.regions || a.regions.includes(region.id)) && !exclude.includes(a.text));
    const a = pick(options.length ? options : data.ambient);
    return { key: `a:${Date.now().toString(36)}${rand(1e4)}`, type: 'ambient', text: a.text, checked: false };
  }

  function travelItem(waypoint) {
    return {
      key: `w:${waypoint.id}`,
      type: 'travel',
      locationId: waypoint.id,
      modifier: pick(data.travelModifiers),
      checked: false,
    };
  }

  // ---------- nearby map markers (collectibles and activities) ----------
  let markers = [];
  const MARKER_RANGE = 1500 / (data.meta.world.metersPerUnit || 225); // ~1.5 km in app units
  function setMarkers(list) { markers = list.filter((m) => m.track); }
  // Markers that belong to an objective already in the run shouldn't be offered again as "nearby".
  let markerLinks = new Map();
  function setMarkerLinks(l) { markerLinks = l; }
  const linkedIds = (taskIds) => new Set(taskIds.flatMap((id) => markerLinks.get(id)?.ids || []));
  function markerItem(m) {
    return { key: `m:${m.id}`, type: 'marker', markerId: m.id, checked: false };
  }
  // Up to n un-ticked markers near the waypoint, from different categories, nearer ones likelier.
  function pickMarkers(state, waypoint, n, exclude = new Set(), catsUsed = new Set()) {
    const found = state.found || {};
    const near = [];
    for (const m of markers) {
      if (found[m.id] || exclude.has(m.id)) continue;
      const d = Math.hypot(m.x - waypoint.x, m.y - waypoint.y);
      if (d <= MARKER_RANGE) near.push([m, d]);
    }
    const out = [];
    const cats = new Set(catsUsed);
    for (let i = 0; i < n; i++) {
      const pool = near.filter(([m]) => !cats.has(m.cat) && !out.includes(m));
      // Collectibles a bit more often than activities; random events and loot are filler.
      const c = weightedPick(pool, ([m, d]) => (m.track === 'found' ? 1.4 : 1) * (['event', 'loot', 'vehicle', 'pickup'].includes(m.cat) ? 0.35 : 1) * (1.2 - d / MARKER_RANGE));
      if (!c) break;
      out.push(c[0]);
      cats.add(c[0].cat);
    }
    return out;
  }

  function generate(state, opts = {}) {
    const pool = eligibleTasks(state);
    const forcedTask = opts.taskId && taskById[opts.taskId];
    if (forcedTask?.locationId && !opts.waypointId) opts = { ...opts, waypointId: forcedTask.locationId };
    if (forcedTask && !forcedTask.locationId && !opts.regionId) opts = { ...opts, regionId: taskRegions(forcedTask).find((r) => r !== '*') };
    const forcedLoc = opts.waypointId && locById[opts.waypointId];
    const region = forcedLoc ? regionById[forcedLoc.region]
      : (opts.regionId && regionById[opts.regionId]) || chooseRegion(state, pool);
    const waypoint = forcedLoc || chooseWaypoint(state, region, pool);
    const from = state.run?.waypointId || state.history[0]?.waypointId || null;
    const must = opts.taskId && taskById[opts.taskId];
    const kinds = new Map(must ? [[must.kind, 1]] : []);
    const exclude = new Set(must ? [must.id] : []);
    const tasks = [
      ...(must ? [must] : []),
      ...pickTasks(state, region, waypoint, state.settings.objectives - (must ? 1 : 0), exclude, kinds)
        .filter((t) => !(must?.questline && t.questline === must.questline)),
    ];
    return {
      id: `run-${Date.now().toString(36)}`,
      createdAt: Date.now(),
      regionId: region.id,
      waypointId: waypoint.id,
      fromId: from,
      items: [travelItem(waypoint), ...tasks.map(taskItem), ...pickMarkers(state, waypoint, state.settings.nearbyMarkers ?? 2, linkedIds(tasks.map((t) => t.id))).map(markerItem), ambientItem(region)],
    };
  }

  // Swap a single objective for a different one, keeping the rest of the run.
  function reroll(state, run, key) {
    const idx = run.items.findIndex((i) => i.key === key);
    if (idx < 0) return run;
    const item = run.items[idx];
    const region = regionById[run.regionId];
    const waypoint = locById[run.waypointId];
    let next;
    if (item.type === 'travel') {
      next = { ...item, modifier: pick(data.travelModifiers.filter((m) => m !== item.modifier)) };
    } else if (item.type === 'ambient') {
      next = ambientItem(region, run.items.filter((i) => i.type === 'ambient').map((i) => i.text));
    } else if (item.type === 'marker') {
      const used = new Set([...run.items.filter((i) => i.markerId).map((i) => i.markerId), ...linkedIds(run.items.filter((i) => i.taskId).map((i) => i.taskId))]);
      const [m] = pickMarkers(state, waypoint, 1, used, new Set());
      if (!m) return run;
      next = markerItem(m);
    } else {
      const exclude = new Set(run.items.filter((i) => i.taskId).map((i) => i.taskId));
      const kinds = new Map();
      for (const i of run.items) {
        const t = i.taskId && taskById[i.taskId];
        if (t && i.key !== key) kinds.set(t.kind, (kinds.get(t.kind) || 0) + 1);
      }
      const [t] = pickTasks(state, region, waypoint, 1, exclude, kinds);
      if (!t) return run;
      next = taskItem(t);
    }
    const items = run.items.slice();
    items[idx] = next;
    return { ...run, items };
  }

  function addObjective(state, run) {
    const region = regionById[run.regionId];
    const waypoint = locById[run.waypointId];
    const exclude = new Set(run.items.filter((i) => i.taskId).map((i) => i.taskId));
    const kinds = new Map();
    const [t] = pickTasks(state, region, waypoint, 1, exclude, kinds);
    if (!t) return run;
    const items = run.items.slice();
    items.splice(items.length - 1, 0, taskItem(t));
    return { ...run, items };
  }

  return { generate, reroll, addObjective, eligibleTasks, nextInQuestline, setMarkers, setMarkerLinks };
}
