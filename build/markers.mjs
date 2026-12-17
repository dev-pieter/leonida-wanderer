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

mkdirSync(join(here, '../assets/data'), { recursive: true });
const out = JSON.stringify({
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
