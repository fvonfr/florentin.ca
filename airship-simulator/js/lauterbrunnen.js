// Lauterbrunnen, Switzerland, from real elevation data.
//
// Heights: swissALTI3D (swisstopo, 2 m) resampled by tools/prep_swiss.py to a 16 km core at 15.6 m
// and a detailed area around Lauterbrunnen village and Staubbach at 4 m; 128 km of surroundings at
// 250 m from EU-DEM. Aerial photos (SWISSIMAGE), land cover, buildings, roads, railways, lifts,
// streams and falls come from swisstopo and OpenStreetMap; tree positions and heights in the
// detailed area from the swissSURFACE3D surface model. See data/lauterbrunnen/README.md.
// Local axes: x east, z south, metres, origin 46.578 N 7.915 E.

import { WORLD, PLACE, LOWRES } from './config.js';
import { makeNoise2, fbm2, smoothstep, clamp, lerp } from './noise.js';

export const LAT0 = 46.578, LON0 = 7.915;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KZ = 110574;
export const toXZ = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KZ];

export const D = { ready: false };
const nA = makeNoise2(808), nB = makeNoise2(1291), nC = makeNoise2(3377);

async function decode(name) {
  const url = new URL(`../data/lauterbrunnen/${name}`, import.meta.url);
  const blob = await (await fetch(url)).blob();
  let bmp;
  try { bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
  catch (e) { bmp = await createImageBitmap(blob); }
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, px: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
}
function heights(img) {
  const n = img.w * img.h, out = new Float32Array(n), p = img.px;
  for (let i = 0; i < n; i++) out[i] = ((p[i * 4] << 16) | (p[i * 4 + 1] << 8) | p[i * 4 + 2]) / 10;
  return out;
}

const dataURL = (n) => new URL(`../data/lauterbrunnen/${n}`, import.meta.url);
export async function load() {
  const [core, far, sky, feat, demo, cover, osm, trees] = await Promise.all([decode('core.png'), decode('far.png'), decode('sky.png'),
    fetch(dataURL('features.json')).then((r) => r.json()), decode('demo.png'), decode('cover_core.png'),
    fetch(dataURL('osm.json')).then((r) => r.json()), fetch(dataURL('trees_demo.bin')).then((r) => r.arrayBuffer())]);
  D.core = heights(core); D.N = core.w; D.size = feat.size; D.cell = feat.size / (core.w - 1);
  D.far = heights(far); D.farN = far.w; D.farSize = feat.farSize; D.farCell = feat.farSize / (far.w - 1);
  D.demo = heights(demo); D.demoW = demo.w; D.demoH = demo.h; D.DEMO = osm.demo;
  D.cover = cover; D.osm = osm; D.treesBin = trees;
  // images for the GPU: aerial photos, land cover and the ground detail textures
  const sfx = LOWRES ? '_s' : '';
  const bmp = async (n) => createImageBitmap(await (await fetch(dataURL(n))).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const [oc, od, cd, tt, tn] = await Promise.all([bmp(`ortho_core${sfx}.jpg`), bmp(`ortho_demo${sfx}.jpg`), bmp('cover_demo.png'), decode(`tex/terrain${sfx}.jpg`), decode(`tex/terrain${sfx}_n.jpg`)]);
  D.img = { orthoC: oc, orthoD: od, coverD: cd, terrain: tt, terrainN: tn };
  D.sky = new Float32Array(sky.w * sky.h);
  for (let i = 0; i < D.sky.length; i++) D.sky[i] = sky.px[i * 4] / 255;
  D.rivers = feat.rivers; D.falls = feat.falls; D.field = feat.field;
  buildFeatures(feat);
  D.ready = true;
}

// ---------------------------------------------------------------- heights
function bil(arr, n, cell, half, x, z) {
  const fx = clamp((x + half) / cell, 0, n - 1.001), fz = clamp((z + half) / cell, 0, n - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * n + i;
  return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - tz) + (arr[k + n] * (1 - tx) + arr[k + n + 1] * tx) * tz;
}
export const inDemo = (x, z) => x >= D.DEMO.x0 && x <= D.DEMO.x1 && z >= D.DEMO.z0 && z <= D.DEMO.z1;
function demoH(x, z) {
  const c = D.DEMO.cell, W = D.demoW;
  const fx = clamp((x - D.DEMO.x0) / c, 0, W - 1.001), fz = clamp((z - D.DEMO.z0) / c, 0, D.demoH - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * W + i, a = D.demo;
  return (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - tz) + (a[k + W] * (1 - tx) + a[k + W + 1] * tx) * tz;
}
export function heightAt(x, z, out) {
  let h;
  if (D.demo && inDemo(x, z)) h = demoH(x, z);
  else if (Math.abs(x) <= D.size / 2 && Math.abs(z) <= D.size / 2) h = bil(D.core, D.N, D.cell, D.size / 2, x, z);
  else h = bil(D.far, D.farN, D.farCell, D.farSize / 2, x, z);
  // the launch field is levelled
  const F = D.field;
  if (F) {
    const df = Math.hypot(x - F.x, z - F.z);
    h = lerp(F.h, h, smoothstep(F.r, F.r + 90, df));
    if (out) out.df = df;
  }
  return h;
}
export const skyAt = (x, z) => (Math.abs(x) <= D.size / 2 && Math.abs(z) <= D.size / 2) ? bil(D.sky, D.N, D.cell, D.size / 2, x, z) : 1;
export const waterLevelAt = () => WORLD.waterLevel;   // the lakes of Thun and Brienz, far to the north

// ---------------------------------------------------------------- places (approximate, from public coordinates)
const LL = {
  church: [46.5937, 7.9087], station: [46.5985, 7.9089], wengenStation: [46.6052, 7.9211], wengenChurch: [46.6052, 7.9200],
  murrenChurch: [46.5605, 7.8925],
};
export const VILLAGES = [
  { name: 'Lauterbrunnen', ll: [46.5925, 7.9078], rx: 230, rz: 700, n: 150, hotel: 0.15 },
  { name: 'Wengen', ll: [46.6058, 7.9205], rx: 480, rz: 420, n: 190, hotel: 0.3 },
  { name: 'Mürren', ll: [46.5595, 7.8925], rx: 260, rz: 520, n: 130, hotel: 0.25 },
  { name: 'Gimmelwald', ll: [46.5463, 7.8915], rx: 170, rz: 160, n: 32, hotel: 0 },
  { name: 'Stechelberg', ll: [46.5440, 7.9030], rx: 160, rz: 330, n: 34, hotel: 0.05 },
  { name: 'Isenfluh', ll: [46.6182, 7.8915], rx: 150, rz: 140, n: 26, hotel: 0 },
  { name: 'Zweilütschinen', ll: [46.6317, 7.9015], rx: 200, rz: 220, n: 30, hotel: 0 },
  { name: 'Wengwald', ll: [46.5990, 7.9175], rx: 300, rz: 300, n: 40, hotel: 0 },
];
export const CHURCHES = [LL.church, LL.wengenChurch, LL.murrenChurch].map((ll) => toXZ(...ll));
for (const v of VILLAGES) [v.x, v.z] = toXZ(...v.ll);

// ---------------------------------------------------------------- derived features
export const LINES = { rail: [], road: [] };
function smoothLine(pts, it = 3) {
  for (let k = 0; k < it; k++) {
    const o = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    o.push(pts[pts.length - 1]);
    pts = o;
  }
  return pts;
}
function resample(pts, step) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = step - carry;
    while (t <= L) { out.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); t += step; }
    carry = L - (t - step);
  }
  return out;
}
function offsetLine(pts, d) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] - dz / L * d, p[1] + dx / L * d];
  });
}
function buildFeatures(feat) {
  // the Lütschine down the valley floor, traced from Stechelberg to the north edge
  let valley = feat.valley.map((p) => [p[0], p[1]]);
  valley = resample(smoothLine(resample(valley, 60), 3), 12);
  D.valley = valley;
  const [sx, sz] = toXZ(...LL.station);
  // valley road on the west bank, Zweilütschinen to Stechelberg
  LINES.road.push({ kind: 'road', w: 6, pts: offsetLine(valley.filter((p) => p[1] < 4050), -28) });
  // Bernese Oberland railway on the east bank, to Lauterbrunnen station
  const bob = offsetLine(valley.filter((p) => p[1] < sz + 30), 36);
  LINES.rail.push({ kind: 'rail', w: 4, name: 'BOB', pts: bob });
  // Wengernalp railway, climbing the east slope to Wengen (route approximate)
  const wab = [LL.station, [46.6010, 7.9098], [46.6045, 7.9108], [46.6090, 7.9122], [46.6122, 7.9146], [46.6124, 7.9172], [46.6100, 7.9192], [46.6072, 7.9204], LL.wengenStation].map((ll) => toXZ(...ll));
  LINES.rail.push({ kind: 'rail', w: 4, name: 'WAB', pts: resample(smoothLine(wab, 3), 8) });
  // Grütschalp to Mürren along the top of the west cliff (approximate)
  const blm = [[46.5850, 7.8975], [46.5790, 7.8972], [46.5730, 7.8955], [46.5670, 7.8940], [46.5622, 7.8935]].map((ll) => toXZ(...ll));
  LINES.rail.push({ kind: 'rail', w: 3, name: 'BLM', pts: resample(smoothLine(blm, 3), 8) });
  // road up to Isenfluh and the lanes in the villages are left out for now
  // the falls worth drawing: named ones, and unnamed drops of more than 80 m, inside the 16 km square
  D.falls = D.falls.filter((f) => Math.abs(f.x) < D.size / 2 - 100 && Math.abs(f.z) < D.size / 2 - 100 && (f.name || f.top - f.bottom > 80))
    .map((f) => ({ ...f, half: f.half * 1.4 + 1, name: f.name || '' }));
  // river mask on the core grid for land cover
  const N = D.N, cell = D.cell, half = D.size / 2;
  D.riverMask = new Uint8Array(N * N);
  for (const r of D.rivers) for (let i = 0; i < r.x.length; i++) {
    if (r.y[i] > 2450) continue;
    const rad = Math.max(r.w[i] * 0.5 + 4, cell * 0.6);
    const ci = Math.round((r.x[i] + half) / cell), cj = Math.round((r.z[i] + half) / cell), R = Math.ceil(rad / cell);
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const ii = ci + di, jj = cj + dj;
      if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
      if (Math.hypot(di, dj) * cell <= rad) D.riverMask[jj * N + ii] = Math.max(D.riverMask[jj * N + ii], r.w[i] > 8 ? 2 : 1);
    }
  }
}
export function lineMaskAt(x, z) {
  if (!D.riverMask || Math.abs(x) > D.size / 2 || Math.abs(z) > D.size / 2) return 0;
  const i = Math.round((x + D.size / 2) / D.cell), j = Math.round((z + D.size / 2) / D.cell);
  return D.riverMask[j * D.N + i];
}
export function villageAt(x, z) {
  let best = 0;
  for (const v of VILLAGES) {
    const u = (x - v.x) / v.rx, w = (z - v.z) / v.rz, d = u * u + w * w;
    if (d < 1.8) best = Math.max(best, 1 - d / 1.8);
  }
  return best;
}

// ---------------------------------------------------------------- land cover
// From height, slope, exposure and a little noise: hay meadows on the valley floor and the
// terraces, mixed forest on the lower slopes, spruce and larch up to about 2000 m, alpine
// pasture, scree and bare rock above, snow and glaciers on the high north faces.
export function coverPx(x, z) {
  const C = D.cover, u = clamp((x + D.size / 2) / D.size, 0, 0.9999), v = clamp((z + D.size / 2) / D.size, 0, 0.9999);
  const k = (Math.floor(v * C.h) * C.w + Math.floor(u * C.w)) * 4;
  return [C.px[k], C.px[k + 1], C.px[k + 2]];
}
export function classify(COVER, x, z, h, sl, aspectN, patch, fine) {
  const rm = lineMaskAt(x, z);
  if (rm === 2) return [COVER.SHORE, 0];
  const df = D.field ? Math.hypot(x - D.field.x, z - D.field.z) : 1e9;
  if (df < D.field.r + 40) return [COVER.MEADOW, 0];
  const [f, r, b] = coverPx(x, z);
  if (b > 200) return [COVER.SNOW, 0];
  const snowLine = 2900 - 350 * aspectN + 120 * patch;
  if (h > snowLine && sl < 1.0) return [COVER.SNOW, 0];
  if (r > 100 || sl > 1.25) return [COVER.ROCK, 0];
  if (f > 60) return [COVER.FOREST, clamp(f / 255 * (0.85 + 0.25 * fine), 0.2, 1)];
  return [COVER.MEADOW, 0];
}

// tree choice: spruce and fir everywhere, larch higher up and on sunny slopes, beech and maple low
export function pickTree(COVER, cov, x, y, z, r1, r2, dens) {
  let p = dens;
  if (cov === COVER.MEADOW) {
    const df = D.field ? Math.hypot(x - D.field.x, z - D.field.z) : 1e9;
    p = df < D.field.r + 60 ? 0 : (Math.abs(nA(x / 140, z / 140)) < 0.02 ? 0.35 : 0.006);   // hedgerows and lone trees
  } else if (cov === COVER.SHORE) p = 0.25;
  else if (cov !== COVER.FOREST) p = 0;
  return { p, make: () => {
    const lowBroad = y < 1250 ? 0.45 * (1 - smoothstep(950, 1250, y)) : 0;
    if (r1 < lowBroad || cov === COVER.SHORE) {
      const h = 13 + r2 * 12;
      return { h, r: h * 0.3, conifer: false, kind: 'decid' };
    }
    const larch = y > 1450 && r1 > 0.72 - 0.25 * smoothstep(1500, 1950, y);
    const h = (larch ? 15 : 18) + r2 * (larch ? 10 : 18) - Math.max(0, (y - 1600) / 22);
    return { h, r: larch ? h * 0.17 : h * 0.18, conifer: true, kind: larch ? 'larch' : 'conifer' };
  } };
}

export const FIELD = { x: 0, z: 0, r: 85 };
export const MAST = { x: 0, z: 0, height: 5.1 };
export const AIR_START = { x: -430, z: -3100, heading: 172, agl: 260, text: 'Flying at 260 m above Lauterbrunnen, heading up the valley toward Staubbach Falls and the Jungfrau.' };

if (PLACE === 'lauterbrunnen') {
  await load();
  Object.assign(FIELD, { x: D.field.x, z: D.field.z, r: D.field.r });
  Object.assign(MAST, { x: D.field.x - 30, z: D.field.z + 15 });
  WORLD.fieldHeight = D.field.h;
}
