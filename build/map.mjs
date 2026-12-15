// Builds the 3D map assets from the GTADB community map (CC BY 4.0, https://map.gtadb.org).
//
//   git clone --filter=blob:none --no-checkout --depth 1 https://github.com/rolux/gtadb.org.git build/.gtadb
//   git -C build/.gtadb sparse-checkout set --no-cone /map/data/6/ /maps/tiles/6/day/3/ /LICENSE-DATA
//   git -C build/.gtadb checkout main
//   node build/map.mjs            (needs: npm i sharp)
//
// Outputs:
//   assets/map/leonida-4k.jpg, leonida-2k.jpg  stitched "day" tiles (zoom 3), resized
//   assets/map/height.png                       approximate relief (see below)
//   build/research/gtadb-index.json             landmark + area positions in app coordinates
//
// Changes made to the GTADB data: tiles are stitched and downscaled; the relief is our own
// estimate derived from the shaded render (GTADB's elevation model isn't in the repository).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const GTADB = process.env.GTADB || join(here, '.gtadb');
const OUT = join(here, '../assets/map');
mkdirSync(OUT, { recursive: true });

const Z = 3;
const tileDir = join(GTADB, 'maps/tiles/6/day', String(Z));
const files = readdirSync(tileDir).filter((f) => f.endsWith('.jpg'));
const co = files.map((f) => f.slice(0, -4).split(',').map(Number)); // z,y,x
const tx0 = Math.min(...co.map((c) => c[2])), tx1 = Math.max(...co.map((c) => c[2]));
const ty0 = Math.min(...co.map((c) => c[1])), ty1 = Math.max(...co.map((c) => c[1]));
const W = (tx1 - tx0 + 1) * 256, H = (ty1 - ty0 + 1) * 256;
console.log(`stitching ${files.length} tiles -> ${W}x${H}`);

const full = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 47, g: 144, b: 176 } } })
  .composite(files.map((f, i) => ({ input: join(tileDir, f), left: (co[i][2] - tx0) * 256, top: (co[i][1] - ty0) * 256 })))
  .removeAlpha().raw().toBuffer({ resolveWithObject: true })
  .then(({ data, info }) => { if (info.channels !== 3) throw new Error(`expected 3 channels, got ${info.channels}`); return data; });
const base = () => sharp(full, { raw: { width: W, height: H, channels: 3 } });
await base().resize({ height: 4096 }).jpeg({ quality: 80, mozjpeg: true }).toFile(join(OUT, 'leonida-4k.jpg'));
await base().resize({ height: 2048 }).jpeg({ quality: 78, mozjpeg: true }).toFile(join(OUT, 'leonida-2k.jpg'));

// ---------- approximate relief ----------
// Leonida is mostly flat; hills are in the north (Mount Kalaga). The render's hillshading shows up as
// local light/dark variation in vegetated areas, so we use that (weighted toward the north) as relief.
const HW = 396, HH = 512;
const { data } = await base().resize(HW, HH).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const lum = new Float32Array(HW * HH), land = new Uint8Array(HW * HH), green = new Uint8Array(HW * HH);
for (let i = 0; i < HW * HH; i++) {
  const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
  lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
  land[i] = b - r > 50 ? 0 : 1;
  green[i] = g > r + 8 && g > b + 4 && lum[i] < 200 ? 1 : 0;
}
const rel = new Float32Array(HW * HH);
const R = 3;
let max = 0;
for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
  let s = 0, s2 = 0, n = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const xx = Math.min(HW - 1, Math.max(0, x + dx)), yy = Math.min(HH - 1, Math.max(0, y + dy));
    const j = yy * HW + xx;
    if (!green[j]) continue;
    s += lum[j]; s2 += lum[j] * lum[j]; n++;
  }
  const north = Math.min(1, Math.max(0, (0.52 - y / HH) / 0.22));
  const i = y * HW + x;
  rel[i] = land[i] && n > 8 ? Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) * (0.15 + 0.85 * north) : 0;
  max = Math.max(max, rel[i]);
}
const hbuf = Buffer.alloc(HW * HH);
for (let i = 0; i < HW * HH; i++) hbuf[i] = Math.min(255, Math.round((rel[i] / max) * 230 + land[i] * 25));
await sharp(hbuf, { raw: { width: HW, height: HH, channels: 1 } }).blur(4).toColourspace('b-w').png().toFile(join(OUT, 'height.png'));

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
writeFileSync(join(here, 'research/gtadb-index.json'), JSON.stringify({
  source: 'https://map.gtadb.org (CC BY 4.0)',
  world: { w: +(W / H * 100).toFixed(3), h: 100, metersPerUnit: (H / k) / 100 },
  names, areas,
}));
console.log(`index: ${Object.keys(names).length} names, ${Object.keys(areas).length} areas; world ${W / H * 100} x 100, ${(H / k / 100).toFixed(1)} m per unit`);
