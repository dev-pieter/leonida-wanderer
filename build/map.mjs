// Builds the map assets from the GTADB community map (CC BY 4.0, https://map.gtadb.org).
//
//   git clone --filter=blob:none --no-checkout --depth 1 https://github.com/rolux/gtadb.org.git build/.gtadb
//   git -C build/.gtadb sparse-checkout set --no-cone /map/data/6/ /LICENSE-DATA /maps/tiles/6/day/0/ \
//     /maps/tiles/6/day/1/ /maps/tiles/6/day/2/ /maps/tiles/6/day/3/ /maps/tiles/6/day/4/ /maps/tiles/6/day/5/
//   git -C build/.gtadb checkout main
//   node build/map.mjs
//
// Outputs:
//   assets/tiles/{z}/{z},{y},{x}.jpg   GTADB "day" tiles, zoom 0-5, unchanged
//   build/research/gtadb-index.json    landmark, area and service positions in app coordinates
import { readdirSync, readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const GTADB = process.env.GTADB || join(here, '.gtadb');

const Z = 3;
const tileDir = join(GTADB, 'maps/tiles/6/day', String(Z));
const files = readdirSync(tileDir).filter((f) => f.endsWith('.jpg'));
const co = files.map((f) => f.slice(0, -4).split(',').map(Number)); // z,y,x
const tx0 = Math.min(...co.map((c) => c[2])), tx1 = Math.max(...co.map((c) => c[2]));
const ty0 = Math.min(...co.map((c) => c[1])), ty1 = Math.max(...co.map((c) => c[1]));
const W = (tx1 - tx0 + 1) * 256, H = (ty1 - ty0 + 1) * 256;

// Copy the tile pyramid (zoom 0-5) for the 2D map. Zoom 6 is ~4x the size of 0-5 combined, so the
// app over-zooms zoom 5 instead.
const TILES = join(here, '../assets/tiles');
for (let z = 0; z <= 5; z++) {
  const src = join(GTADB, 'maps/tiles/6/day', String(z));
  rmSync(join(TILES, String(z)), { recursive: true, force: true });
  cpSync(src, join(TILES, String(z)), { recursive: true });
}
console.log('tiles copied to assets/tiles');

// ---------- coordinates ----------
// GTADB game coords -> pixel at zoom Z: px = (x + 16384) * 2^Z / 32, py = (16384 - y) * 2^Z / 32.
// App coords: texture pixels scaled so the texture height = 100 units.
const k = 2 ** Z / 32;
const toApp = ([gx, gy]) => [
  +(((gx + 16384) * k - tx0 * 256) / H * 100).toFixed(3),
  +(((16384 - gy) * k - ty0 * 256) / H * 100).toFixed(3),
];
const landmarks = JSON.parse(readFileSync(join(GTADB, 'map/data/6/landmarks.json'), 'utf8'));
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const names = {}, areaPts = {};
for (const [id, v] of Object.entries(landmarks)) {
  const [label, coords, , , , , tags] = v;
  if (!Array.isArray(coords) || coords.length < 2) continue;
  if ((tags || []).some((t) => t === 'demolished' || t === 'unconfirmed')) continue;
  const p = toApp(coords);
  const parts = label.split(', ').map((s) => s.trim()).filter(Boolean);
  const key = norm(parts[0]);
  if (key && !names[key]) names[key] = { x: p[0], y: p[1], label, id, tags };
  for (const a of parts.slice(1)) (areaPts[norm(a)] ||= []).push(p);
}
const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const areas = Object.fromEntries(Object.entries(areaPts).filter(([, pts]) => pts.length >= 2).map(([a, pts]) => [a, {
  x: median(pts.map((p) => p[0])), y: median(pts.map((p) => p[1])), n: pts.length,
}]));
// ---------- services and sights ----------
// GTADB tags businesses with "#type" tags. Group them into the categories the map can filter on.
const CATEGORY = {
  guns: ['#guns'],
  paynspray: ['#paynspray', "#pay'n'spray"],
  modshop: ['#modshop'],
  safehouse: ['#safehouse'],
  gas: ['#gas'],
  clothes: ['#casual', '#formal', '#shoes', '#thrift', '#sportswear', '#clothing'],
  style: ['#hair', '#tattoos'],
  food: ['#food', '#fastfood', '#streetfood', '#deli', '#ice', '#juice', '#drivethru'],
  drinks: ['#bar', '#beer', '#drinks', '#nightclub', '#stripclub'],
  shop: ['#convenience', '#liquor', '#electronics', '#jewels', '#diamonds', '#souvenirs', '#pawn', '#fence', '#pharmacy', '#bargain', '#loans', '#bank'],
  fun: ['#racetrack', '#tennis', '#golf', '#gym', '#volleyball', '#ferriswheel'],
  transit: ['#airport', '#airbase', '#train', '#metro', '#metromover'],
  sight: ['#curiosity', '#curiosities', '#sculpture', '#landmark', '#landmarks', '#blimp', 'landmark'],
  nature: ['natural'],
  civic: ['#police', '#hospital', '#jail'],
};
const tagToCat = {};
for (const [cat, tags] of Object.entries(CATEGORY)) for (const t of tags) tagToCat[t] ||= cat;
const SUBTYPE = {
  '#bank': 'Bank', '#loans': 'Payday loans', '#convenience': 'Convenience store', '#liquor': 'Liquor store',
  '#electronics': 'Electronics', '#jewels': 'Jeweller', '#diamonds': 'Jeweller', '#souvenirs': 'Gift shop',
  '#pawn': 'Pawn shop', '#fence': 'Fence', '#pharmacy': 'Pharmacy', '#bargain': 'Discount store',
  '#hair': 'Barber', '#tattoos': 'Tattoo parlour', '#bar': 'Bar', '#beer': 'Bar', '#nightclub': 'Nightclub',
  '#stripclub': 'Strip club', '#food': 'Restaurant', '#fastfood': 'Fast food', '#streetfood': 'Street food',
  '#deli': 'Deli', '#ice': 'Ice cream', '#juice': 'Juice bar', '#drivethru': 'Drive-thru', '#racetrack': 'Racetrack',
  '#tennis': 'Tennis', '#golf': 'Golf', '#gym': 'Gym', '#volleyball': 'Beach volleyball', '#ferriswheel': 'Ferris wheel',
  '#airport': 'Airport', '#airbase': 'Air base', '#train': 'Train station', '#metro': 'Metro station',
  '#metromover': 'Metromover station', '#police': 'Police station', '#hospital': 'Hospital', '#jail': 'Prison',
  '#casual': 'Clothes', '#formal': 'Formal wear', '#shoes': 'Shoes', '#thrift': 'Thrift store', '#sportswear': 'Sportswear',
  '#clothing': 'Clothes', '#guns': 'Gun store', '#paynspray': "Pay 'n' Spray", "#pay'n'spray": "Pay 'n' Spray",
  '#modshop': 'Mod shop', '#safehouse': 'Safehouse', '#gas': 'Gas station', '#curiosity': 'Curiosity',
  '#curiosities': 'Curiosity', '#sculpture': 'Sculpture', '#landmark': 'Landmark', '#landmarks': 'Landmark',
  '#blimp': 'Blimp', landmark: 'Landmark', natural: 'Nature',
};
const pois = [];
for (const [id, v] of Object.entries(landmarks)) {
  const [label, coords, , rlAddress, , , tags = []] = v;
  if (!Array.isArray(coords) || coords.length < 2) continue;
  if (tags.some((t) => t === 'demolished' || t === 'closed' || t === 'unconfirmed' || t === 'construction')) continue;
  const tag = tags.find((t) => tagToCat[t] && t.startsWith('#')) || tags.find((t) => tagToCat[t]);
  if (!tag) continue;
  const cat = tagToCat[tag];
  const parts = label.split(', ').map((s) => s.trim()).filter(Boolean);
  let name = (parts[0] || '').replace(/^"(.*)"$/, '$1').replace(/\?$/, '').trim();
  if (!name || name === '?') name = '';
  if ((cat === 'nature' || cat === 'sight') && !name) continue; // unnamed hills and statues aren't useful
  const [x, y] = toApp(coords);
  pois.push({
    id, cat, sub: SUBTYPE[tag] || '', name, area: parts.slice(1).join(', '), x, y,
    ...(tags.includes('enterable') ? { enterable: 1 } : {}),
    ...(rlAddress ? { rl: String(rlAddress).split(',')[0] } : {}),
  });
}
console.log(`pois: ${pois.length}`, Object.fromEntries(Object.keys(CATEGORY).map((c) => [c, pois.filter((p) => p.cat === c).length])));

writeFileSync(join(here, 'research/gtadb-index.json'), JSON.stringify({
  source: 'https://map.gtadb.org (CC BY 4.0)',
  world: { w: +(W / H * 100).toFixed(3), h: 100, metersPerUnit: (H / k) / 100 },
  names, areas, pois,
  tiles: { tx0, ty0, Z },
}));
console.log(`index: ${Object.keys(names).length} names, ${Object.keys(areas).length} areas; world ${W / H * 100} x 100, ${(H / k / 100).toFixed(1)} m per unit`);
