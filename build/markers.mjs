// Builds assets/data/markers.json: collectibles, activities and services from Open GTA 6 Map
// (https://github.com/fbritoferreira/gta6, CC BY 4.0), plus named natural features from GTADB
// (https://map.gtadb.org, CC BY 4.0).
//
//   curl -L -o build/.ogm/locations.json https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/data/locations.json
//   node build/markers.mjs
//
// Changes made to the data: regrouped into the app's categories, coordinates converted to app
// units, unused fields (screenshots, which are Rockstar's, and source links) dropped.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ogm = JSON.parse(readFileSync(join(here, '.ogm/locations.json'), 'utf8'));
const gtadb = JSON.parse(readFileSync(join(here, 'research/gtadb-index.json'), 'utf8'));

// Open GTA 6 Map units -> GTADB game metres -> app units (see build/map.mjs and build/build.mjs).
const { tx0, ty0, Z } = gtadb.tiles, k = 2 ** Z / 32, s = gtadb.world.metersPerUnit;
const ox = tx0 * 256 / k - 16384, oy = 16384 - ty0 * 256 / k;
const toApp = (mx, my) => {
  const gx = 32 * mx - 16384, gy = 16384 - 32 * my;
  return [+((gx - ox) / s).toFixed(3), +((oy - gy) / s).toFixed(3)];
};

// [kind, type or '*'] -> app category. First match wins.
const RULES = [
  ['flamingo', '*', 'flamingo'],
  ['package', '*', 'package'],
  ['meteorite', '*', 'meteorite'],
  ['card', '*', 'card'],
  ['doubloon', '*', 'doubloon'],
  ['treasure', '*', 'treasure'],
  ['underwater', '*', 'treasure'],
  ['other', 'Shipwreck', 'treasure'],
  ['magazine', '*', 'magazine'],
  ['watch', '*', 'watch'],
  ['waink', '*', 'waink'],
  ['other', 'Waink Noflusher', 'waink'],
  ['streetart', '*', 'streetart'],
  ['mural', '*', 'streetart'],
  ['easteregg', '*', 'easteregg'],
  ['other', 'Vice City Portal', 'easteregg'],
  ['bottle', '*', 'oddments'],
  ['bookswap', '*', 'oddments'],
  ['playlist', '*', 'oddments'],
  ['clothing', '*', 'clothingpk'],
  ['other', 'Clothing Souvenir', 'clothingpk'],
  ['other', 'Clothing Sportswear', 'clothingpk'],
  ['weapon', 'Unique Weapon', 'uniqueweapon'],
  ['weapon', '*', 'pickup'],
  ['other', 'Armor Spawn', 'pickup'],
  ['loot', '*', 'loot'],
  ['safe', '*', 'loot'],
  ['scoop', '*', 'loot'],
  ['stunt', '*', 'stunt'],
  ['bridge', '*', 'bridge'],
  ['knife', '*', 'knife'],
  ['basejump', '*', 'basejump'],
  ['race', '*', 'race'],
  ['drone', '*', 'race'],
  ['hunting', '*', 'hunting'],
  ['fishing', '*', 'fishing'],
  ['range', '*', 'range'],
  ['meditation', '*', 'meditation'],
  ['gang', '*', 'crime'],
  ['kittylab', '*', 'crime'],
  ['smash', '*', 'crime'],
  ['towatm', '*', 'crime'],
  ['hoop', '*', 'leisure'],
  ['arcade', '*', 'leisure'],
  ['leisure', '*', 'leisure'],
  ['event', '*', 'event'],
  ['other', 'Side Mission', 'sidemission'],
  ['other', 'Car Meet', 'carmeet'],
  ['vehicle', '*', 'vehicle'],
  ['other', 'Wyman Car', 'vehicle'],
  ['shop', 'Ammu-Nation', 'guns'],
  ['fence', '*', 'paynspray'],
  ['shop', 'Mod shop', 'cars'],
  ['shop', 'Car wash', 'cars'],
  ['shop', 'Vehicle rental', 'cars'],
  ['other', 'Car Dealership', 'cars'],
  ['safehouse', '*', 'safehouse'],
  ['shop', 'Gas station', 'gas'],
  ['shop', 'EV charger', 'gas'],
  ['shop', 'Clothes shop', 'style'],
  ['shop', 'Shoe shop', 'style'],
  ['shop', 'Hair salon', 'style'],
  ['shop', 'Tattoo parlour', 'style'],
  ['shop', 'Electronics', 'shop'],
  ['shop', 'Phone Store', 'shop'],
  ['store', '*', 'shop'],
  ['bank', '*', 'money'],
  ['shop', 'ATM', 'money'],
  ['payday', '*', 'money'],
  ['food', '*', 'food'],
  ['transport', 'Bus stop', 'bus'],
  ['transport', '*', 'transport'],
  ['civic', '*', 'civic'],
  ['building', '*', 'sight'],
];
const catOf = (l) => RULES.find(([kd, t]) => kd === l.kind && (t === '*' || t === l.type))?.[2];

// Compact rows: [id, cat, x, y, name, type, description, area, flags]
const rows = [];
const unmapped = {};
for (const l of ogm) {
  const cat = catOf(l);
  if (!cat) { unmapped[`${l.kind}|${l.type}`] = (unmapped[`${l.kind}|${l.type}`] || 0) + 1; continue; }
  if (!Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
  const [x, y] = toApp(l.x, l.y);
  const name = String(l.name || '').trim();
  const type = String(l.type || '').trim();
  const desc = String(l.description || '').trim();
  rows.push([`o:${l.id}`, cat, x, y, name === type ? '' : name, type, desc, l.area || '', l.edition === 'ultimate' ? 1 : 0]);
}
// Named natural features from GTADB (lakes, hills, rivers), which Open GTA 6 Map doesn't cover.
for (const p of gtadb.pois || []) {
  if (p.cat !== 'nature' || !p.name) continue;
  rows.push([`g:${p.id}`, 'nature', p.x, p.y, p.name, 'Nature', '', p.area || '', 0]);
}

// ---------- links: app objectives -> map markers ----------
// Modes: 's' = the same single thing (duplicate reports allowed; any found = done, ticking marks all),
//        'a' = a set (done when all are found; ticking marks all), 'v' = view only (no syncing).
const { default: DATA } = await import('../js/data.js');
const TRACK = new Set(['flamingo', 'package', 'meteorite', 'card', 'waink', 'doubloon', 'treasure', 'magazine', 'watch', 'streetart',
  'easteregg', 'oddments', 'clothingpk', 'uniqueweapon', 'pickup', 'loot', 'stunt', 'bridge', 'knife', 'basejump', 'race', 'hunting',
  'fishing', 'range', 'meditation', 'crime', 'leisure', 'event', 'sidemission', 'carmeet', 'vehicle']);
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’`]/g, "'").replace(/'s\b/g, 's').replace(/'/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set('the a an of in on at and to for your you with from by vs'.split(' '));
const toks = (t) => norm(t).split(' ').filter((w) => w && !STOP.has(w));
const locById = Object.fromEntries(DATA.locations.map((l) => [l.id, l]));
const regionByName = Object.fromEntries(DATA.regions.map((r) => [norm(r.name), r.id]));
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const KM = 1000 / DATA.meta.world.metersPerUnit;
// Region of a marker = region of the nearest app place.
const regionOf = rows.map((r) => {
  let best = null, bd = Infinity;
  for (const l of DATA.locations) { const d = near(l, { x: r[2], y: r[3] }); if (d < bd) { bd = d; best = l; } }
  return best?.region;
});
const idx = rows.map((r, i) => ({ i, cat: r[1], x: r[2], y: r[3], name: r[4], type: r[5], desc: r[6], region: regionOf[i] }));
const ofCat = (cat, types) => idx.filter((m) => m.cat === cat && (!types || types.includes(m.type)));
const links = {};
const link = (t, mode, list) => {
  if (!list.length) return false;
  const m = list.some((x) => TRACK.has(x.cat)) ? mode : 'v';
  links[t.id] = [m, [...new Set(list.map((x) => x.i))]];
  return true;
};

// 1. One thing, by name: vehicles, random events, side-mission starts.
function byName(t, title, pool, { strict = false } = {}) {
  const tk = toks(title.replace(/\(.*?\)/g, ''));
  if (!tk.length) return [];
  let best = [], bestScore = 0;
  for (const m of pool) {
    const mk = toks((m.name || m.type).replace(/\(.*?\)/g, ''));
    const set = new Set(mk);
    const common = tk.filter((w) => set.has(w)).length;
    if (!common) continue;
    let score = common / Math.max(tk.length, mk.length);
    // Every word of the objective appears in the marker (e.g. "Class Act Comet" in "Pfister Class Act Comet"):
    // count the maker's name as noise.
    if (common === tk.length) score = Math.max(score, tk.length / Math.max(tk.length, mk.length - 1));
    const ok = score >= 0.6 || (!strict && score >= 0.5 && common >= 2 && set.has(tk[0]));
    if (!ok) continue;
    if (score > bestScore + 1e-9) { best = [m]; bestScore = score; } else if (Math.abs(score - bestScore) < 1e-9) best.push(m);
  }
  return best;
}
const vehicles = ofCat('vehicle');
const happenings = idx.filter((m) => ['event', 'sidemission', 'easteregg'].includes(m.cat));
for (const t of DATA.tasks) {
  if (t.kind === 'vehicle') {
    const name = t.title.replace(/^Get the /, '');
    const tk = toks(name);
    // All words present; keep the markers with the fewest extra words (duplicates of the same car).
    const cands = vehicles.filter((m) => { const n = new Set(toks((m.name || '').replace(/\(.*?\)/g, ''))); return tk.every((w) => n.has(w)); });
    if (cands.length) {
      const extra = (m) => toks((m.name || '').replace(/\(.*?\)/g, '')).filter((w) => !tk.includes(w)).length;
      const min = Math.min(...cands.map(extra));
      link(t, 's', cands.filter((m) => extra(m) === min));
    }
  } else if (t.kind === 'event') {
    link(t, 's', byName(t, t.title, happenings));
  } else if (t.kind === 'mission') {
    link(t, 's', byName(t, t.title, happenings, { strict: true }));
  }
}

// 2. Sets: "Find <collectible> in <region>".
const COLLECT = [
  ['Find Collectible Card Sets', 'card'], ['Find WAiNK Locations', 'waink'], ["Find Kenton's Treasures", 'treasure', ['Treasure']],
  ['Find Underwater Discoveries', 'treasure', ['Underwater discovery']], ['Find Meditation Spots', 'meditation'],
  ['Find Cocaine Flamingos', 'flamingo'], ['Find Magazines, Books & Comics', 'magazine'], ['Find Stunt Jumps', 'stunt'],
  ['Find Under the Bridge', 'bridge'], ['Find Knife Flights', 'knife'], ['Find Base Jumps', 'basejump'],
  ['Find Luxury Watches', 'watch'], ['Find SCOOP Containers', 'loot', ['Scoop Container']], ['Find Meteorite fragments', 'meteorite'],
  ['Find Gold Doubloons', 'doubloon'], ['Find Ahol Street Art', 'streetart', ['Ahol Street Art']], ['Find 1010 Murals', 'streetart', ['1010 mural']],
  ['Find Messages in a Bottle', 'oddments', ['Message in a bottle']], ['Find Towable ATMs', 'crime', ['Towable ATM']],
  ['Find Yellow Loot Boxes', 'loot', ['Yellow Loot Box']], ['Find Standout Vehicles', 'vehicle', ['Standout vehicle']],
];
// 3. Activities: "<activity> at <place>", "<activity>: <detail>" or just "<activity>".
const ACTIVITY = [
  ['Clothing & Shoe Shopping', 'style', ['Clothes shop', 'Shoe shop']], ["Pay 'n' Spray", 'paynspray', ["Pay 'n' Spray"]],
  ['Top Fun Drone Time Trials', 'race', ['Drone race']], ['Nightclubs, Bars & Dancing', 'food', ['Bar', 'Nightclub']],
  ['Tattoo Parlours', 'style', ['Tattoo parlour']], ['Meditation Spots', 'meditation'], ['Barbers, Hair Salons, Nails & Makeup', 'style', ['Hair salon']],
  ['Garage Property Purchases', 'safehouse', ['Garage']], ['Vehicle Mod Shops', 'cars', ['Mod shop']], ['Street & Off-road Races', 'race', ['Race']],
  ['Gyms & Workouts', 'leisure', ['Gym']], ['Mini Golf', 'leisure', ['Mini golf']], ['Race Challenges', 'race', ['Race']], ['Fishing', 'fishing'],
  ['Hunting', 'hunting'], ['Scuba Diving, Wreck & Treasure Diving', 'treasure'], ['Fencing & Vehicle Theft for Profit', 'paynspray', ['Fence']],
  ['Golf', 'leisure', ['Golf']], ['Shooting Ranges', 'range'], ['Pool', 'leisure', ['Pool']], ['Video & Arcade Games', 'leisure', ['Arcade']],
  ['Basketball Hoops', 'leisure', ['Basketball hoop']], ['Stunt Jumps', 'stunt'], ['Under the Bridge Flights', 'bridge'], ['Knife Flights', 'knife'],
  ['Base Jumps / Skydiving', 'basejump'], ['Ammu-Nation & Unique Weapons', 'guns'], ["Smash 'n' Grabs", 'crime', ["Smash 'n' Grab"]],
  ['Illegal Operations', 'crime', ['Gang operation', 'Gang compound', 'Kitty Litter Lab']], ['WAiNK Scanning', 'waink'], ['Collectible Cards', 'card'],
  ['Magazines, Books & Comics', 'magazine'], ['Cocaine Flamingos', 'flamingo'],
];
const WHOLE = new Set(['Stunt Jumps', 'Under the Bridge Flights', 'Knife Flights', 'Base Jumps / Skydiving', 'Ammu-Nation & Unique Weapons',
  "Smash 'n' Grabs", 'Illegal Operations', 'Magazines, Books & Comics', 'Cocaine Flamingos']);
for (const t of DATA.tasks) {
  if (links[t.id]) continue;
  if (t.kind === 'collectible') {
    const rule = COLLECT.find(([p]) => t.title.startsWith(p));
    if (!rule) continue;
    const rest = t.title.slice(rule[0].length).replace(/^ in /, '').trim();
    const rid = rest && regionByName[norm(rest)];
    link(t, 'a', ofCat(rule[1], rule[2]).filter((m) => !rid || m.region === rid));
  } else if (t.kind === 'activity') {
    const rule = ACTIVITY.find(([p]) => t.title === p || t.title.startsWith(`${p} at `) || t.title.startsWith(`${p}:`));
    if (!rule) continue;
    const pool = ofCat(rule[1], rule[2]);
    const loc = locById[t.locationId];
    if (t.title.startsWith(`${rule[0]} at `) && loc) {
      // Markers named after the place, else within ~1.2 km of it, else the nearest within 3 km.
      const lt = toks(loc.name.replace(/\(.*?\)/g, ''));
      let hits = pool.filter((m) => { const n = new Set(toks(`${m.name} ${m.desc}`)); return lt.length && lt.every((w) => n.has(w)); });
      if (!hits.length) hits = pool.filter((m) => near(m, loc) <= 1.2 * KM);
      if (!hits.length) {
        const n = pool.map((m) => [m, near(m, loc)]).sort((a, b) => a[1] - b[1])[0];
        if (n && n[1] <= 3 * KM) hits = [n[0]];
      }
      link(t, 'a', hits);
    } else if (WHOLE.has(rule[0]) && t.title === rule[0]) {
      link(t, 'a', pool);
    }
  } else if (t.kind === 'wildlife') {
    // Hunting and fishing spots whose description mentions the species: where to look, not the animal itself.
    const sp = norm(t.title.replace(/^Study an? /, ''));
    if (sp.length < 4) continue;
    const re = new RegExp(`\\b${sp.replace(/ /g, '\\s')}(e?s)?\\b`);
    link(t, 'v', idx.filter((m) => (m.cat === 'hunting' || m.cat === 'fishing') && re.test(norm(`${m.name} ${m.desc}`))));
  }
}
{
  const by = {};
  for (const t of DATA.tasks) { const k = t.kind; by[k] ||= [0, 0]; by[k][1]++; if (links[t.id]) by[k][0]++; }
  console.log('links (linked/total):', Object.fromEntries(Object.entries(by).map(([k, [a, b]]) => [k, `${a}/${b}`])));
}

mkdirSync(join(here, '../assets/data'), { recursive: true });
const out = JSON.stringify({
  links,
  sources: [
    { name: 'Open GTA 6 Map', url: 'https://github.com/fbritoferreira/gta6', license: 'CC BY 4.0' },
    { name: 'GTADB.org', url: 'https://map.gtadb.org', license: 'CC BY 4.0' },
  ],
  compiled: new Date().toISOString().slice(0, 10),
  rows,
});
writeFileSync(join(here, '../assets/data/markers.json'), out);
const counts = {};
for (const r of rows) counts[r[1]] = (counts[r[1]] || 0) + 1;
console.log(`markers: ${rows.length} (${(out.length / 1024).toFixed(0)} KB)`, counts);
if (Object.keys(unmapped).length) console.log('unmapped:', unmapped);
