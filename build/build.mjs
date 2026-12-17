// Turns the research JSON into js/data.js (regions, locations, tasks, flavour).
// Run: node build/build.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), 'utf8'));
const loc = read('research/locations.json');
const comp = read('research/completion.json');
const act = existsSync(join(here, 'research/activities.json')) ? read('research/activities.json') : { activities: [], sideMissions: [] };
const flavor = read('flavor.json');
const overrides = existsSync(join(here, 'overrides.json')) ? read('overrides.json') : {};

const ASPECT = loc.map_meta?.aspect_w_over_h ?? 0.73;
const X = (x) => +(x * ASPECT).toFixed(2);

// ---------- regions ----------
const REGION_COLORS = {
  vice_city: '#FF4F9A',
  leonida_keys: '#2FD3C7',
  grassrivers: '#7DDC7A',
  port_gellhorn: '#FF9A3C',
  ambrosia: '#FFD23F',
  mount_kalaga: '#5AB8FF',
  leonard_coast: '#C792FF',
};
const SHORT_NAMES = {
  port_gellhorn: 'Port Gellhorn',
  leonard_coast: 'Leonard County',
  mount_kalaga: 'Mount Kalaga',
};
const regions = loc.regions.map((r) => ({
  id: r.id,
  name: SHORT_NAMES[r.id] || r.name,
  fullName: r.name,
  county: r.county,
  description: r.description,
  color: REGION_COLORS[r.id] || r.color_hint,
  polygons: [r.polygon, ...(r.islands || [])].map((p) => p.map(([x, y]) => [X(x), y])),
  labelAt: r.labelAt ? [X(r.labelAt[0]), r.labelAt[1]] : undefined,
}));
const regionIds = new Set(regions.map((r) => r.id));

function regionOf(str) {
  const s = String(str || '').toLowerCase();
  if (!s) return null;
  if (s.includes('vice') || s.includes('hamlet')) return 'vice_city';
  if (s.includes('keys') || s.includes('mariana')) return 'leonida_keys';
  if (s.includes('grassriver')) return 'grassrivers';
  if (s.includes('gellhorn') || s.includes('capri') || s.includes('belpoint')) return 'port_gellhorn';
  if (s.includes('ambrosia')) return 'ambrosia';
  if (s.includes('kalaga') || s.includes('lummox')) return 'mount_kalaga';
  if (s.includes('leonard') || s.includes('waning') || s.includes('belville') || s.includes('vinewood') || s.includes('millport')) return 'leonard_coast';
  return null;
}
const regionsOf = (list) => [...new Set((Array.isArray(list) ? list : [list]).map(regionOf).filter(Boolean))];

// ---------- locations ----------
// Positions come from the GTADB community map (CC BY 4.0) where a landmark or district name matches;
// everything else is moved with an affine fit from our original estimates to those matches.
const gtadb = existsSync(join(here, 'research/gtadb-index.json')) ? read('research/gtadb-index.json') : null;
const normKey = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const AREA_TYPES = new Set(['district', 'town']);
function gtadbMatch(l) {
  if (!gtadb) return null;
  const raw = [l.name, l.name.replace(/\s*\(.*?\)\s*/g, ' '), l.name.replace(/^the /i, ''), ...(overrides.aliases?.[l.id] || [])];
  const keys = [...new Set(raw.map(normKey).filter(Boolean))];
  const order = AREA_TYPES.has(l.type) ? ['areas', 'names'] : ['names', 'areas'];
  for (const kind of order) for (const k of keys) {
    const hit = gtadb[kind][k];
    if (hit) return { x: hit.x, y: hit.y, via: `${kind}:${k}` };
  }
  return null;
}
function fitAffine(pairs) {
  // least squares for [x', y'] = A [x, y, 1]
  const solve = (getT) => {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    for (const p of pairs) {
      const r = [p.x, p.y, 1], t = getT(p);
      for (let i = 0; i < 3; i++) { v[i] += r[i] * t; for (let j = 0; j < 3; j++) M[i][j] += r[i] * r[j]; }
    }
    // Gaussian elimination
    for (let i = 0; i < 3; i++) {
      let piv = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      [M[i], M[piv]] = [M[piv], M[i]]; [v[i], v[piv]] = [v[piv], v[i]];
      for (let k = i + 1; k < 3; k++) { const f = M[k][i] / M[i][i]; for (let j = i; j < 3; j++) M[k][j] -= f * M[i][j]; v[k] -= f * v[i]; }
    }
    const x = [0, 0, 0];
    for (let i = 2; i >= 0; i--) { let s = v[i]; for (let j = i + 1; j < 3; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  };
  const ax = solve((p) => p.tx), ay = solve((p) => p.ty);
  return (x, y) => [ax[0] * x + ax[1] * y + ax[2], ay[0] * x + ay[1] * y + ay[2]];
}
const WORLD = gtadb ? gtadb.world : { w: +(100 * ASPECT).toFixed(2), h: 100 };
let placeFix = (x, y) => [X(x), y];
const matched = new Map();
if (gtadb) {
  for (const l of loc.locations) { const m = gtadbMatch(l); if (m) matched.set(l.id, m); }
  let pairs = loc.locations.filter((l) => matched.has(l.id)).map((l) => ({ id: l.id, x: l.x, y: l.y, tx: matched.get(l.id).x, ty: matched.get(l.id).y }));
  let f = fitAffine(pairs);
  const err = (p) => { const [x, y] = f(p.x, p.y); return Math.hypot(x - p.tx, y - p.ty); };
  const med = [...pairs.map(err)].sort((a, b) => a - b)[Math.floor(pairs.length / 2)];
  const good = pairs.filter((p) => err(p) < Math.max(3 * med, 4));
  f = fitAffine(good);
  placeFix = (x, y) => f(x, y).map((v) => +v.toFixed(3));
  const errs = good.map(err).sort((a, b) => a - b);
  console.log(`gtadb: ${matched.size}/${loc.locations.length} places matched; affine fit on ${good.length}, median error ${errs[errs.length >> 1].toFixed(2)} units`);
  const bad = pairs.filter((p) => !good.includes(p)).map((p) => `${p.id} (${err(p).toFixed(1)})`);
  if (bad.length) console.log('  far from our estimate (kept GTADB position):', bad.join(', '));
}
// Researched positions (build/research/positions.json) for places GTADB has no exact name for:
// in GTADB game metres, found via fuzzy GTADB matches, area centroids, or a local fit from the
// real-life place each one parodies. Low-confidence ones keep the "approximate" flag.
const researched = new Map();
if (gtadb && existsSync(join(here, 'research/positions.json'))) {
  const { tx0, ty0, Z } = gtadb.tiles, k = 2 ** Z / 32, s = WORLD.metersPerUnit;
  const ox = tx0 * 256 / k - 16384, oy = 16384 - ty0 * 256 / k;
  for (const p of read('research/positions.json')) {
    if (p.method === 'unresolved' || !Number.isFinite(p.gx) || !Number.isFinite(p.gy)) continue;
    researched.set(p.id, { x: (p.gx - ox) / s, y: (oy - p.gy) / s, confidence: p.confidence, method: p.method });
  }
  console.log(`researched positions: ${researched.size}`);
}
const locations = loc.locations
  .filter((l) => regionIds.has(l.region))
  .map((l) => {
    const m = matched.get(l.id) || researched.get(l.id);
    const [x, y] = m ? [m.x, m.y] : placeFix(l.x, l.y);
    const approx = !m || m.confidence === 'low';
    return {
      id: l.id, name: l.name, region: l.region, type: l.type,
      x: +(+x).toFixed(3), y: +(+y).toFixed(3), description: l.description,
      ...(approx ? { approx: true } : {}),
      ...(l.confidence === 'low' ? { confidence: 'low' } : {}),
    };
  });
for (const r of regions) {
  r.polygons = r.polygons.map((poly) => poly.map(([x, y]) => placeFix(x / ASPECT, y)));
  const pts = locations.filter((l) => l.region === r.id);
  if (pts.length) r.labelAt = [median(pts.map((p) => p.x)), median(pts.map((p) => p.y))];
}
function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }

// Match free text ("Ocean Beach, Vice City") to the most specific known location.
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const byNameLen = [...locations].sort((a, b) => b.name.length - a.name.length);
function matchLocation(...texts) {
  for (const t of texts) {
    const n = ` ${norm(t)} `;
    if (n.trim().length < 3) continue;
    for (const l of byNameLen) {
      const ln = norm(l.name);
      if (ln.length >= 4 && n.includes(` ${ln} `)) return l;
    }
  }
  return null;
}

// ---------- tasks ----------
const tasks = [];
const ids = new Set();
function addTask(t) {
  let id = t.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase().replace(/-+/g, '-').replace(/^-|-$/g, '');
  let n = 2;
  while (ids.has(id)) id = `${t.id}-${n++}`;
  ids.add(id);
  const clean = Object.fromEntries(Object.entries({ ...t, id }).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
  tasks.push(clean);
}
const slug = (s) => norm(s).replace(/ /g, '-');
const charOf = (c) => {
  const s = String(c || '').toLowerCase();
  if (s.includes('jason') && !s.includes('lucia')) return 'jason';
  if (s.includes('lucia') && !s.includes('jason')) return 'lucia';
  return 'any';
};
const lowConf = (c) => (c === 'low' ? 'low' : undefined);

// Side missions / questlines
for (const m of act.sideMissions || []) {
  if (/^(likely )?missed/i.test(m.postStory || '')) continue; // gone after the story
  const l = matchLocation(m.startLocation, m.region);
  addTask({
    id: `m-${slug(m.questline)}-${slug(m.name)}`,
    kind: 'mission',
    title: m.name,
    questline: m.questline,
    order: m.order ?? undefined,
    detail: m.description,
    howTo: [m.giver && `Given by ${m.giver}`, m.startLocation && `starts at ${m.startLocation}`, m.chapter && `available from ${m.chapter}`].filter(Boolean).join(', '),
    reward: m.reward,
    locationId: l?.id,
    regions: l ? undefined : regionsOf([m.region, m.startLocation]),
    where: !l && !regionOf(m.region) ? m.startLocation : undefined,
    character: charOf(m.character),
    confidence: lowConf(m.confidence),
  });
}

// Cellerica detail (if provided separately and not already in sideMissions)
if (act.cellerica?.missions?.length) {
  const have = new Set(tasks.filter((t) => /cellerica/i.test(t.questline || '')).map((t) => norm(t.title)));
  for (const m of act.cellerica.missions) {
    if (have.has(norm(m.name))) {
      const t = tasks.find((x) => norm(x.title) === norm(m.name));
      if (m.steps?.length) t.tips = m.steps.join(' ');
      continue;
    }
    const l = matchLocation(m.startLocation, m.region);
    addTask({
      id: `m-cellerica-${slug(m.name)}`,
      kind: 'mission',
      title: m.name,
      questline: "Andy's Cellerica",
      order: m.order,
      detail: m.steps?.join(' '),
      where: /phone/i.test(m.startLocation) ? 'Your phone (BuckMe app)' : undefined,
      howTo: m.startLocation,
      reward: m.reward,
      locationId: l?.id,
      regions: l ? undefined : regionsOf([m.region, m.startLocation]),
      character: 'lucia',
      priority: 1.5,
    });
  }
}

// Activities: one task per known venue so the generator can anchor them.
function matchAll(text) {
  const n = ` ${norm(text)} `;
  const found = [];
  for (const l of byNameLen) {
    const ln = norm(l.name);
    if (ln.length >= 4 && n.includes(` ${ln} `) && !found.some((f) => norm(f.name).includes(ln))) found.push(l);
  }
  // Drop a district/town when a specific venue right next to it was also named.
  const area = new Set(['district', 'town']);
  return found.filter((l) => !(area.has(l.type) && found.some((f) => !area.has(f.type) && Math.hypot(f.x - l.x, f.y - l.y) < 6)));
}
for (const a of act.activities || []) {
  const short = a.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const base = {
    kind: 'activity',
    howTo: a.howToStart,
    tips: a.tips,
    reward: a.trophy ? `Trophy: ${a.trophy}` : undefined,
    character: charOf(a.character),
    repeatable: !!a.repeatable,
    confidence: lowConf(a.confidence),
    group: short,
  };
  const spots = a.locations || [];
  let made = 0;
  for (const spot of spots) {
    if (/missed if skipped|chapter 1 only/i.test(spot)) continue;
    const venues = matchAll(spot);
    if (venues.length) {
      for (const v of venues) {
        addTask({ ...base, id: `a-${slug(short)}-${v.id}`, title: `${short} at ${v.name}`, locationId: v.id, detail: `${spot}. ${a.description || ''}`.trim() });
        made++;
      }
    } else if (spots.length > 1 && spot.length <= 80 && !/^\.\.\./.test(spot)) {
      const label = spot.replace(/^examples?:\s*/i, '');
      addTask({ ...base, id: `a-${slug(short)}-${slug(label).slice(0, 40)}`, title: `${short}: ${label}`, regions: regionsOf([spot, ...(a.regions || [])]).slice(0, regionOf(spot) ? 1 : 7), detail: a.description });
      made++;
    }
  }
  if (!made) {
    addTask({ ...base, id: `a-${slug(short)}`, title: short, regions: regionsOf(a.regions), where: spots.slice(0, 2).join('; ') || undefined, detail: a.description });
  }
}

// Collectibles: one hunt per collectible type per region.
for (const c of comp.collectibles) {
  const per = Object.entries(c.regions || {});
  const examples = c.examples || [];
  const shortName = c.name.replace(/\s*\(.*\)\s*/g, ' ').trim();
  const regionEntries = per.map(([r, n]) => [regionOf(r), n]).filter(([r]) => r);
  if (!regionEntries.length) {
    addTask({
      id: `c-${c.id}`, kind: 'collectible', title: `Find ${shortName}`,
      detail: [c.total && `${c.total} in total.`, c.reward && `Reward: ${c.reward}`].filter(Boolean).join(' '),
      tips: examples.slice(0, 3).map((e) => [e.district, e.hint].filter(Boolean).join(': ')).join(' / ') || undefined,
      confidence: lowConf(c.confidence),
    });
    continue;
  }
  for (const [r, n] of regionEntries) {
    const ex = examples.filter((e) => regionOf(e.region) === r);
    const anchor = ex.map((e) => matchLocation(e.district, e.hint)).find((l) => l && l.region === r);
    addTask({
      id: `c-${c.id}-${r}`, kind: 'collectible',
      title: `Find ${shortName} in ${regions.find((x) => x.id === r).name}`,
      detail: `${n ? `About ${n} here` : 'Some here'}${c.total ? ` of ${c.total} total` : ''}. ${c.reward ? `Reward: ${c.reward}` : ''}`.trim(),
      tips: ex.slice(0, 4).map((e) => [e.district, e.hint].filter(Boolean).join(': ')).join(' / ') || undefined,
      regions: [r],
      locationId: anchor?.id,
      group: shortName,
      confidence: lowConf(c.confidence),
    });
  }
}

// Random events
for (const e of comp.randomEvents) {
  const l = matchLocation(e.location, e.district);
  addTask({
    id: `e-${e.id}`, kind: 'event', title: e.name,
    detail: e.description,
    howTo: e.location,
    group: e.category,
    locationId: l?.id,
    regions: l ? undefined : regionsOf([...(e.regions || []), e.district, e.county]),
    confidence: lowConf(e.confidence),
  });
}

// Wildlife (skip the summary row)
for (const w of comp.wildlife.filter((w) => !w.name.startsWith('_'))) {
  const groupMatch = /^\[([^\]]+)\]\s*/.exec(w.notes || '');
  addTask({
    id: `w-${slug(w.name)}`, kind: 'wildlife', title: `Study a ${w.name}`,
    detail: (w.notes || '').replace(/^\[[^\]]+\]\s*/, ''),
    group: groupMatch?.[1],
    regions: regionsOf(w.regions || []),
  });
}

// Special and standout vehicles
for (const v of comp.specialVehicles) {
  const l = matchLocation(v.location);
  addTask({
    id: `v-${slug(v.name)}`, kind: 'vehicle', title: `Get the ${v.name}`,
    detail: v.location, tips: v.notes,
    group: /standout set: ([^.;]+)/i.exec(v.notes || '')?.[1] || 'Special vehicles',
    locationId: l?.id,
    regions: l ? undefined : regionsOf([v.region, v.location]),
  });
}

// Trophies tied to side content
for (const t of comp.trophies.filter((t) => t.category !== 'story')) {
  addTask({
    id: `tr-${slug(t.name)}`, kind: 'trophy', title: t.name, detail: t.description,
    group: t.category, confidence: lowConf(t.confidence),
  });
}

// Manual fixes
for (const [id, patch] of Object.entries(overrides.tasks || {})) {
  const t = tasks.find((x) => x.id === id);
  if (t) Object.assign(t, patch);
}

// ---------- report + write ----------
const byKind = tasks.reduce((m, t) => ((m[t.kind] = (m[t.kind] || 0) + 1), m), {});
const anchored = tasks.filter((t) => t.locationId).length;
const regionless = tasks.filter((t) => !t.locationId && !(t.regions || []).length).length;
console.log('regions', regions.length, 'locations', locations.length, 'tasks', tasks.length, byKind);
console.log('anchored to a location', anchored, 'anywhere', regionless);

const sources = [...new Set([...(loc.sources || []), ...(comp.sources || []), ...(act.sources || [])])]
  .filter((u) => /^https?:\/\//.test(u));

const data = {
  meta: {
    compiled: new Date().toISOString().slice(0, 10), world: WORLD, sources,
    map: gtadb ? (() => {
      // App units -> GTADB game metres (x east, y north), which the tile map uses directly.
      const { tx0, ty0, Z } = gtadb.tiles, H = 100 / WORLD.h, k = 2 ** Z / 32, s = WORLD.metersPerUnit;
      return {
        tiles: 'assets/tiles/{z}/{z},{y},{x}.jpg', maxNativeZoom: 5,
        toGame: { sx: s, ox: tx0 * 256 / k - 16384, sy: -s, oy: 16384 - ty0 * 256 / k },
        credit: 'Map tiles and landmark positions: GTADB.org contributors (CC BY 4.0)',
      };
    })() : null,
  },
  regions, locations, tasks,
  travelModifiers: flavor.travelModifiers,
  ambient: flavor.ambient,
  completion: comp.completionCategories,
  cellerica: act.cellerica || null,
};
writeFileSync(join(here, '../js/data.js'), `// Generated by build/build.mjs. Do not edit by hand.\nexport default ${JSON.stringify(data)};\n`);
console.log('wrote js/data.js', (JSON.stringify(data).length / 1024).toFixed(0), 'KB');
