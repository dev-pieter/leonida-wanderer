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

  function nearestLocation(p) {
    return data.locations.reduce((best, l) => (dist(l, p) < dist(best, p) ? l : best), data.locations[0]);
  }

  function chooseWaypoint(state, region, pool) {
    const recent = recentWaypoints(state);
    const locs = data.locations.filter((l) => l.region === region.id);
    if (!locs.length) return pick(data.locations);
    return weightedPick(locs, (l) => {
      let w = 1;
      if (state.settings.preferUnvisited && !state.visited[l.id]) w *= 4;
      if (recent.has(l.id)) w *= 0.05;
      // Places with plenty to do close by make better trips.
      let close = 0;
      for (const t of pool) {
        if (spots(t, state).some((p) => Math.abs(p.x - l.x) <= NEAR && Math.abs(p.y - l.y) <= NEAR && dist(p, l) <= NEAR)) close++;
        if (close >= 12) break;
      }
      w *= 0.2 + Math.min(close, 12) / 3;
      if (l.type === 'landmark' || l.type === 'venue') w *= 1.2;
      return w;
    });
  }

  // ---------- where an objective actually is ----------
  // A run is a trip: everything in it should be within reach of the waypoint. An objective's spot is
  // its nearest unfound map marker when it's linked to some (a vehicle, a set of collectibles, a
  // stunt jump anywhere on the island), otherwise the place it's tied to.
  const KM = 1000 / (data.meta.world.metersPerUnit || 225);
  const NEAR = 1.5 * KM;   // nearby: strongly preferred
  const REACH = 3 * KM;    // the edge of the trip
  const WIDE = 5 * KM;     // only when the area has run dry
  let markers = [];
  const MARKER_RANGE = NEAR;
  let markerById = new Map();
  let markerLinks = new Map();
  let linkedMarkers = new Map(); // taskId -> { mode, list: [marker] }
  function relink() {
    linkedMarkers = new Map();
    for (const [tid, l] of markerLinks) {
      const list = l.ids.map((id) => markerById.get(id)).filter(Boolean);
      if (list.length) linkedMarkers.set(tid, { mode: l.mode, list });
    }
  }
  function setMarkers(list) { markers = list.filter((m) => m.track); markerById = new Map(list.map((m) => [m.id, m])); relink(); }
  // Markers that belong to an objective already in the run shouldn't be offered again as "nearby".
  function setMarkerLinks(l) { markerLinks = l; relink(); }
  const linkedIds = (taskIds) => new Set(taskIds.flatMap((id) => markerLinks.get(id)?.ids || []));

  // Candidate spots for a task: unfound linked markers (any, for view-only links), else its place.
  // Spots only change when something gets found, so they're cached for the length of one public call.
  let spotCache = null;
  const cached = (fn) => (...args) => { spotCache = new Map(); try { return fn(...args); } finally { spotCache = null; } };
  function spots(t, state) {
    const hit = spotCache?.get(t.id);
    if (hit) return hit;
    const out = rawSpots(t, state);
    spotCache?.set(t.id, out);
    return out;
  }
  function rawSpots(t, state) {
    const l = linkedMarkers.get(t.id);
    if (l) {
      if (l.mode === 'v' || !state.found) return l.list;
      const open = l.list.filter((m) => !state.found[m.id]);
      return open.length ? open : l.list;
    }
    const loc = t.locationId && locById[t.locationId];
    return loc ? [loc] : [];
  }
  function nearestSpot(t, state, p) {
    let best = null, bd = Infinity;
    for (const s of spots(t, state)) { const d = dist(s, p); if (d < bd) { bd = d; best = s; } }
    return best ? { spot: best, d: bd } : null;
  }
  // "Loose" objectives have no spot on the map (a trophy, a region-wide mission); one per run at most.
  const isLoose = (t, state) => !spots(t, state).length;

  function scoreTask(t, ctx) {
    const { state, region, waypoint, recent, celleBoost, reach } = ctx;
    let w = 1;
    const near = nearestSpot(t, state, waypoint);
    if (near) {
      if (near.d > reach) return 0; // not part of this trip
      // Steep falloff: a few hundred metres beats a couple of kilometres by a wide margin.
      w *= 4 / (1 + (near.d / NEAR) ** 2);
      // Close but over the border into another area: possible, just less likely.
      const regs = taskRegions(t);
      if (!regs.includes('*') && !regs.includes(region.id)) w *= 0.1;
    } else {
      if (ctx.looseUsed) return 0;
      const regs = taskRegions(t);
      if (regs.includes(region.id)) w *= 0.35;
      else if (regs.includes('*')) w *= 0.15;
      else return 0;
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
      looseUsed: [...exclude].some((id) => taskById[id] && isLoose(taskById[id], state)),
      reach: REACH,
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
      // Nothing left within reach: look a little further rather than come up short.
      if (!byKind.size && ctx.reach < WIDE) { ctx.reach = WIDE; i--; continue; }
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
      if (isLoose(t, state)) ctx.looseUsed = true;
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
    if (forcedTask && !forcedTask.locationId && !opts.regionId && !opts.waypointId) {
      const from = locById[state.run?.waypointId];
      const all = spots(forcedTask, state);
      const s = from ? nearestSpot(forcedTask, state, from)?.spot : all[rand(all.length)];
      if (s) opts = { ...opts, waypointId: nearestLocation(s).id };
      else opts = { ...opts, regionId: taskRegions(forcedTask).find((r) => r !== '*') };
    }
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

  return { generate: cached(generate), reroll: cached(reroll), addObjective: cached(addObjective), eligibleTasks, nextInQuestline, setMarkers, setMarkerLinks };
}
