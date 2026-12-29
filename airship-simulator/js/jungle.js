// Invented jungle with waterfalls: a high plateau (tepui-like) whose river drops off the
// escarpment into a gorge cut into a forested middle terrace, steps down through a chain of
// pools and cascades, and leaps off a second escarpment into a lagoon on the lowland, where it
// winds away south. Karst towers stand in the lowland; mountains frame the plateau.
// Pure data, like terrain.js: heights, water levels, land cover rules and tree choices.

import { makeNoise2, fbm2, ridged2, smoothstep, lerp, clamp } from './noise.js';
import { WORLD } from './config.js';

const WL = WORLD.waterLevel;
const nA = makeNoise2(2311), nB = makeNoise2(5150), nC = makeNoise2(919), nD = makeNoise2(4471);

// ---------------------------------------------------------------- the cascade
// The water runs south (+z) along x = pathX(z). Each lip is a cliff edge; north of it the
// water stands at the upper level, south of it at the lower one.
export function pathX(z) { return -100 + 120 * Math.sin(z / 700) + 60 * Math.sin(z / 310 + 1); }
function pathDX(z) { return 120 / 700 * Math.cos(z / 700) + 60 / 310 * Math.cos(z / 310 + 1); }

export const LIPS = [-1200, -960, -760, -520, -300, 0];
export const LEVELS = [652, 540, 508, 470, 452, 396, WL];
const FALL_HALF = [11, 26, 10, 32, 14, 17];         // half width of each fall at its lip, m
const CHANNEL = [9, 14, 9, 12, 10, 10];              // half width of the stream between pools
const WALL = [9, 30, 24, 24, 22, 30];                // height of the rock walls above each pool
const POOLS = [
  [{ zc: -1650, a: 210, b: 140 }, { zc: -2500, a: 170, b: 95 }],
  [{ zc: -1085, a: 105, b: 125 }],
  [{ zc: -865, a: 85, b: 75 }],
  [{ zc: -640, a: 105, b: 95 }],
  [{ zc: -410, a: 100, b: 150 }],
  [{ zc: -150, a: 135, b: 110 }],
];
export const FALL_NAMES = ['Great fall', 'Curtain fall', 'Slot fall', 'Wide step', 'Twin pool fall', 'Lagoon fall'];
const STREAM_TOP = -3050;                            // the plateau river starts here

export function stepIdx(z) { let k = 0; for (const l of LIPS) if (z >= l) k++; return k; }

// half width of the water at z on step k, and which side it bulges to
function waterHalf(z, k, side) {
  let w = CHANNEL[k];
  if (k < 6) w = lerp(w, FALL_HALF[k], smoothstep(LIPS[k] - 90, LIPS[k] - 14, z));
  for (const p of POOLS[k]) {
    const u = (z - p.zc) / p.a;
    if (Math.abs(u) < 1) w = Math.max(w, p.b * Math.sqrt(1 - u * u) * (1 + 0.16 * nD(z / 70 + k * 13, side * 3.1)));
  }
  return w;
}

// lowland lagoon under the last fall and the river leaving it
const LAGOON = { zc: 205, a: 210, b: 215 };
export function riverX(z) {
  const z0 = 330;
  return pathX(z0) + 300 * Math.sin((z - z0) / 900) + 120 * Math.sin((z - z0) / 350) + 60 * Math.sin((z - z0) / 170);
}
function riverDX(z) {
  const z0 = 330;
  return 300 / 900 * Math.cos((z - z0) / 900) + 120 / 350 * Math.cos((z - z0) / 350) + 60 / 170 * Math.cos((z - z0) / 170);
}
function lowWaterDist(x, z) {
  // metres outside the lagoon or river bank (negative inside)
  const lx = pathX(LAGOON.zc);
  const u = (z - LAGOON.zc) / LAGOON.a, v = (x - lx) / LAGOON.b;
  const wob = 1 + 0.1 * nD(x / 120, z / 120);
  let d = (Math.sqrt(u * u + v * v) - wob) * Math.min(LAGOON.a, LAGOON.b);
  if (z < LIPS[5] + 1) d = Math.max(d, 60);          // the lagoon ends at the foot of the cliff
  if (z > LAGOON.zc) {
    const rd = Math.abs(x - riverX(z)) / Math.sqrt(1 + riverDX(z) ** 2) - (22 + 6 * Math.sin(z / 600));
    d = Math.min(d, rd);
  }
  return d;
}

// ---------------------------------------------------------------- field
export const FIELD = { x: pathX(LAGOON.zc) + 660, z: 1150, r: 200 };
export const MAST = { x: FIELD.x - 40, z: FIELD.z + 20, height: 5.1 };
export const AIR_START = { x: pathX(560), z: 560, heading: 0, agl: 120, text: 'Flying at 120 m over the lagoon, heading for the falls.' };

// ---------------------------------------------------------------- escarpments
function rimZ(x) {          // upper escarpment, with an alcove around the great fall
  const dx = x - pathX(LIPS[0]);
  return LIPS[0] + 260 * smoothstep(70, 430, Math.abs(dx)) + 140 * (1 - Math.cos(dx / 950)) + (35 * nB(x / 260, 3.3) + 800 * nB(x / 1300, 8.1)) * smoothstep(40, 700, Math.abs(dx));
}
function rim2Z(x) {         // lower escarpment, the same around the lagoon fall
  const dx = x - pathX(LIPS[5]);
  return LIPS[5] + 230 * smoothstep(90, 430, Math.abs(dx)) + 110 * (1 - Math.cos(dx / 820)) + (30 * nB(x / 230, 7.7) + 700 * nB(x / 1200, -4.4)) * smoothstep(40, 700, Math.abs(dx));
}

function karst(x, z, amp) {   // rounded, steep-sided karst towers
  const k = fbm2(nC, x / 270, z / 270, 2);
  return amp * Math.pow(smoothstep(0.1, 0.45, k), 1.3);
}

function baseHeight(x, z, out) {
  const df = Math.hypot(x - FIELD.x, z - FIELD.z);
  const lw = lowWaterDist(x, z);
  // lowland
  const calm = smoothstep(380, 900, df) * smoothstep(60, 320, lw);
  let low = WL + 6 + 9 * (0.5 + fbm2(nA, x / 260, z / 260, 3)) * smoothstep(30, 200, lw) + karst(x, z, 150) * calm
    + smoothstep(2700, 3900, z) * (140 + 420 * ridged2(nB, x / 1600 + 3, z / 1600, 5));
  // middle terrace, descending south
  const r1 = rimZ(x), r2 = rim2Z(x);
  const tt = clamp((z - r1) / Math.max(200, r2 - r1), 0, 1);
  const terr = lerp(565, 432, tt) + 22 * fbm2(nA, x / 330 + 4, z / 330, 4) + karst(x + 900, z - 400, 75);
  // plateau, with mountains rising behind it to the north
  const mt = smoothstep(-1900, -3500, z);
  const plat = 674 + 14 * fbm2(nA, x / 520 - 6, z / 520, 4) + karst(x - 1300, z, 55) * (1 - mt)
    + mt * (240 + 820 * ridged2(nB, x / 1900 - 11, z / 1900 + 2, 6));
  let h = lerp(terr, low, smoothstep(r2 - 6, r2 + 26, z));
  h = lerp(plat, h, smoothstep(r1 - 6, r1 + 24, z));
  // mountains framing east and west
  const side = smoothstep(2200, 3800, Math.abs(x));
  h += side * (180 + 650 * ridged2(nB, x / 1700 + 21, z / 1700 - 9, 5));
  if (out) { out.df = df; out.lw = lw; out.zone = z < r1 ? 2 : z < r2 ? 1 : 0; }
  return h;
}

// ---------------------------------------------------------------- height
export function heightAt(x, z, out) {
  const o = out || {};
  let h = baseHeight(x, z, o);
  o.e = 1e9; o.L = WL;
  // the gorge, pools and falls
  if (z > STREAM_TOP && z < LIPS[5]) {
    const k = stepIdx(z), L = LEVELS[k];
    const d = (x - pathX(z)) / Math.sqrt(1 + pathDX(z) ** 2);
    const w = waterHalf(z, k, Math.sign(d));
    const e = Math.abs(d) - w;
    const startFade = smoothstep(STREAM_TOP, STREAM_TOP + 250, z);
    if (e < 0) {
      const inPool = w > CHANNEL[k] + 8;
      let depth = (inPool ? 1.6 + 7 * (1 - (d / w) ** 2) : 0.7 + 1.4 * (1 - (d / w) ** 2));
      if (k < 6) depth = lerp(depth, 0.15, smoothstep(LIPS[k] - 26, LIPS[k] - 8, z));   // rock sill at the lip
      if (k > 0) depth += 4 * (1 - smoothstep(LIPS[k - 1], LIPS[k - 1] + 70, z));     // plunge pool
      const bed = L - depth;
      h = lerp(h, bed, startFade);
    } else {
      const wall = L + 0.6 + WALL[k] * smoothstep(0, 45, e) + 4 * nA(x / 40, z / 40) * smoothstep(5, 30, e);
      const hc = Math.max(h, wall);
      h = lerp(h, lerp(hc, h, smoothstep(150, 280, e)), startFade);
    }
    o.e = e * startFade + (1 - startFade) * 1e3; o.L = L; o.k = k;
  }
  // lagoon and river on the lowland
  const lw = o.lw;
  if (lw < 45) {
    const bed = WL - 0.6 - 3.5 * clamp(-lw / 30, 0, 1);
    h = lerp(bed, Math.max(h, WL + 1.2), smoothstep(-2, 45, lw));
    if (lw < o.e) { o.e = lw; o.L = WL; o.k = 6; }
  }
  // takeoff field
  h = lerp(WORLD.fieldHeight, h, smoothstep(FIELD.r, FIELD.r + 170, o.df));
  o.rise = o.zone;
  return h;
}

// Water level over a point: the pool's level in the gorge, the lowland level elsewhere.
export function waterLevelAt(x, z) {
  if (z > STREAM_TOP && z < LIPS[5]) {
    const k = stepIdx(z);
    const d = (x - pathX(z)) / Math.sqrt(1 + pathDX(z) ** 2);
    if (Math.abs(d) < waterHalf(z, k, Math.sign(d)) + 50) return LEVELS[k];
  }
  return WL;
}
// Which pool a point belongs to (0..5), or -1 for the lowland water
export function poolIdAt(x, z) {
  if (z > STREAM_TOP + 120 && z < LIPS[5]) {
    const k = stepIdx(z);
    const d = (x - pathX(z)) / Math.sqrt(1 + pathDX(z) ** 2);
    if (Math.abs(d) < waterHalf(z, k, Math.sign(d)) + 30) return k;
  }
  return -1;
}
export const POOL_BOX = { x0: -800, x1: 600, z0: STREAM_TOP, z1: LIPS[5] };

// Each fall: where it leaves the lip, which way it flows, its width and drop
export const FALLS = LIPS.map((lz, k) => {
  const z = lz - 2, x = pathX(z), dx = pathDX(z), l = Math.hypot(dx, 1);
  return { k, name: FALL_NAMES[k], x, z, dir: [dx / l, 1 / l], half: FALL_HALF[k] * 0.92, top: LEVELS[k], bottom: LEVELS[k + 1] };
});
// pool centres, for picking which water surface the reflection uses
export const POOL_CENTRES = POOLS.flatMap((ps, k) => ps.map((p) => ({ x: pathX(p.zc), z: p.zc, L: LEVELS[k], r: Math.max(p.a, p.b) })))
  .concat([{ x: pathX(LAGOON.zc), z: LAGOON.zc, L: WL, r: 260 }]);

// ---------------------------------------------------------------- land cover and trees
export function classify(COVER, h, t, sl, patch, fine, wl) {
  if (h < wl + 0.15) return [COVER.WATER, 0];
  if (t.e < 9 && h < t.L + 2.5) return [COVER.SHORE, 0];
  if (t.df < FIELD.r + 50) return [COVER.MEADOW, 0];
  if (sl > 0.95 + 0.3 * fine) return [COVER.ROCK, 0];
  if (t.zone === 0 && sl < 0.07 && h < WL + 14 && t.df > 300 && t.df < 1600 && patch > 0.22) return [COVER.FIELD, 0];
  let dens = clamp(0.82 + 0.35 * patch + 0.15 * fine, 0.45, 1);
  if (sl > 0.6) dens *= 0.65;
  if (h > 1250) dens *= 1 - smoothstep(1250, 1500, h);
  return [COVER.FOREST, dens];
}

// tree choice: canopy broadleaf, tall emergents with umbrella crowns, palms near water and in the lowland
export function pickTree(COVER, cov, x, y, z, r1, r2, dens, wl, nearWater) {
  let p = dens;
  if (cov === COVER.FIELD) p = 0.02;
  else if (cov === COVER.MEADOW) p = Math.hypot(x - FIELD.x, z - FIELD.z) < FIELD.r + 60 ? 0 : 0.05;
  else if (cov === COVER.SHORE) p = 0.35;
  return { p, make: () => {
    const lowland = y < WL + 30;
    if ((nearWater && r1 < 0.55) || (lowland && r1 < 0.16) || cov === COVER.SHORE || cov === COVER.FIELD || cov === COVER.MEADOW) {
      const h = 9 + r2 * 11;
      return { h, r: 3.6, conifer: false, kind: 'palm' };
    }
    if (r1 > 0.93) {
      const h = 34 + r2 * 14 - Math.max(0, (y - 900) / 25);
      return { h, r: h * 0.3, conifer: false, kind: 'emergent' };
    }
    const h = 19 + r2 * 11 - Math.max(0, (y - 900) / 30);
    return { h, r: h * 0.34, conifer: false, kind: 'canopy' };
  } };
}
