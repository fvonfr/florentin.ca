// Invented landscape: a meandering river and a lake in a wide valley, farm fields on the
// valley floor, forested hills, and rocky mountains with a little late snow on the peaks.
// Pure data: heightmap, land cover and tree positions. Used by both physics and rendering.

import { makeNoise2, fbm2, ridged2, smoothstep, lerp, clamp, mulberry32, hash2 } from './noise.js';
import { WORLD, PLACE } from './config.js';
import * as J from './jungle.js';
import * as L from './lauterbrunnen.js';

export const JUNGLE = PLACE === 'jungle';
export const LAUT = PLACE === 'lauterbrunnen';

export const COVER = { WATER: 0, FIELD: 1, FOREST: 2, ROCK: 3, SNOW: 4, SHORE: 5, MEADOW: 6 };

const nA = makeNoise2(1337), nB = makeNoise2(4242), nC = makeNoise2(777), nD = makeNoise2(99);
const WL = WORLD.waterLevel;

// River centreline x(z) and its slope
function alpineRiverX(z) {
  return 520 * Math.sin(z / 2300 + 0.4) + 300 * Math.sin(z / 930 + 1.7) + 120 * Math.sin(z / 410 + 0.3) - 150;
}
function riverDX(z) {
  return 520 / 2300 * Math.cos(z / 2300 + 0.4) + 300 / 930 * Math.cos(z / 930 + 1.7) + 120 / 410 * Math.cos(z / 410 + 0.3);
}
function valleyX(z) { return 420 * Math.sin(z / 2600 + 0.4) - 150; }
export function riverHalfWidth(z) { return 34 + 9 * Math.sin(z / 1700) + 5 * Math.sin(z / 530); }

export const riverX = JUNGLE ? J.riverX : LAUT ? (() => 0) : alpineRiverX;
const LAKE = { x: alpineRiverX(4700) + 260, z: 4700, rx: 950, rz: 560, rot: 0.35 };
// Takeoff field on a terrace east of the river
const ALPINE_FIELD = (() => {
  const z = -1500;
  return { x: alpineRiverX(z) + 430, z, r: 230 };
})();
export const FIELD = JUNGLE ? J.FIELD : LAUT ? L.FIELD : ALPINE_FIELD;
export const MAST = LAUT ? L.MAST : { x: FIELD.x - 40, z: FIELD.z + 20, height: 5.1 };
export const AIR_START = JUNGLE ? J.AIR_START : LAUT ? L.AIR_START
  : { x: alpineRiverX(FIELD.z + 600), z: FIELD.z + 600, heading: 180, agl: 150, text: 'Flying at 150 m over the river. Good luck.' };
// water surface over a point (one level in the valley; pools at several levels in the jungle)
export const waterLevelAt = JUNGLE ? J.waterLevelAt : () => WL;
export { L };

function lakeDist(x, z) {
  const dx = x - LAKE.x, dz = z - LAKE.z;
  const c = Math.cos(LAKE.rot), s = Math.sin(LAKE.rot);
  const u = (dx * c - dz * s) / LAKE.rx, v = (dx * s + dz * c) / LAKE.rz;
  const wob = 1 + 0.12 * nD(x / 400, z / 400);
  return (Math.sqrt(u * u + v * v) - wob) * Math.min(LAKE.rx, LAKE.rz); // m outside the shore (neg inside)
}

// Analytic height (m MSL) and a mask of how much of the cell is "valley floor" (for land cover)
export function heightAt(x, z, out) {
  return JUNGLE ? J.heightAt(x, z, out) : LAUT ? L.heightAt(x, z, out) : alpineHeightAt(x, z, out);
}
function alpineHeightAt(x, z, out) {
  const rx = alpineRiverX(z);
  const d = Math.abs(x - rx) / Math.sqrt(1 + riverDX(z) ** 2);
  const w = riverHalfWidth(z);
  const dv = Math.abs(x - valleyX(z));
  const ld = lakeDist(x, z);

  const floor = 301.5 + 4 * fbm2(nA, x / 700, z / 700, 3);
  const rise = smoothstep(380, 2900, dv);
  const M = ridged2(nB, x / 2300 + 11.3, z / 2300 - 4.1, 6);
  const hills = 28 * fbm2(nC, x / 380, z / 380, 4) * smoothstep(60, 420, Math.min(d, Math.max(ld, 0) + 60));
  let h = floor + hills
    + Math.pow(rise, 1.35) * (140 + 980 * M)
    + rise * 110 * fbm2(nA, x / 900 + 5, z / 900 - 7, 4);
  // keep the lake basin low
  const lakeFlat = 1 - smoothstep(0, 500, ld);
  h = lerp(h, floor, lakeFlat * 0.85);

  // river channel and lake bed
  const bank = Math.min(d - w, ld);
  if (bank < 45) {
    const bed = WL - 0.6 - 2.8 * clamp(-bank / 25, 0, 1);
    h = lerp(bed, Math.max(h, WL + 1.2), smoothstep(-2, 45, bank));
  }

  // takeoff field: flat terrace
  const df = Math.hypot(x - FIELD.x, z - FIELD.z);
  h = lerp(WORLD.fieldHeight, h, smoothstep(FIELD.r, FIELD.r + 180, df));

  if (out) { out.d = d; out.w = w; out.ld = ld; out.df = df; out.rise = rise; }
  return h;
}

// ------------------------------------------------------------------ grid
export class Terrain {
  constructor(onProgress) {
    this.N = WORLD.grid;
    this.size = WORLD.size;
    this.half = this.size / 2;
    this.cell = this.size / this.N;
    const n1 = this.N + 1;
    this.h = new Float32Array(n1 * n1);
    this.cover = new Uint8Array(n1 * n1);
    this.forest = new Float32Array(n1 * n1); // tree density 0..1
    this._build(onProgress);
    this.tiles = new Map();
  }

  _build(onProgress) {
    const n1 = this.N + 1, tmp = {};
    for (let j = 0; j < n1; j++) {
      const z = -this.half + j * this.cell;
      for (let i = 0; i < n1; i++) {
        const x = -this.half + i * this.cell;
        this.h[j * n1 + i] = heightAt(x, z, tmp);
      }
      if (onProgress && (j & 63) === 0) onProgress(0.7 * j / n1);
    }
    for (let j = 0; j < n1; j++) {
      const z = -this.half + j * this.cell;
      for (let i = 0; i < n1; i++) {
        const x = -this.half + i * this.cell;
        const k = j * n1 + i;
        const h = this.h[k];
        heightAt(x, z, tmp);
        const sl = this.slopeIdx(i, j);
        const patch = fbm2(nD, x / 520, z / 520, 3);
        const fine = nC(x / 90, z / 90);
        let c, dens = 0;
        if (JUNGLE) {
          [c, dens] = J.classify(COVER, h, tmp, sl, patch, fine, J.waterLevelAt(x, z));
          this.cover[k] = c; this.forest[k] = dens;
          continue;
        }
        if (LAUT) {
          const i0 = Math.max(0, i - 1), i1 = Math.min(this.N, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(this.N, j + 1);
          const dz = (this.h[j1 * n1 + i] - this.h[j0 * n1 + i]) / ((j1 - j0) * this.cell);
          const dx = (this.h[j * n1 + i1] - this.h[j * n1 + i0]) / ((i1 - i0) * this.cell);
          const aspectN = 0.5 + 0.5 * clamp(dz / Math.max(Math.hypot(dx, dz), 0.08), -1, 1);
          [c, dens] = L.classify(COVER, x, z, h, sl, aspectN, patch, fine);
          this.cover[k] = c; this.forest[k] = dens;
          continue;
        }
        if (h < WL + 0.15) c = COVER.WATER;
        else if (h < WL + 1.6 && Math.min(tmp.d - tmp.w, tmp.ld) < 40) c = COVER.SHORE;
        else if (tmp.df < FIELD.r + 60) c = COVER.MEADOW;
        else if (h > 1270 + 80 * patch && sl < 1.1) c = COVER.SNOW;
        else if (sl > 1.05 + 0.25 * fine || h > 1230 + 120 * patch) c = COVER.ROCK;
        else if (tmp.rise < 0.22 && sl < 0.16 && patch + 0.15 * fine > -0.12) c = (patch > 0.05 ? COVER.FIELD : COVER.MEADOW);
        else {
          c = COVER.FOREST;
          dens = clamp(0.55 + 0.6 * patch + 0.25 * fine, 0.15, 1) * (1 - smoothstep(1050, 1200, h));
          if (sl > 0.6) dens *= 0.5;
        }
        this.cover[k] = c;
        this.forest[k] = dens;
      }
      if (onProgress && (j & 63) === 0) onProgress(0.7 + 0.3 * j / n1);
    }
  }

  slopeIdx(i, j) {
    const n1 = this.N + 1;
    const i0 = Math.max(0, i - 1), i1 = Math.min(this.N, i + 1);
    const j0 = Math.max(0, j - 1), j1 = Math.min(this.N, j + 1);
    const dx = (this.h[j * n1 + i1] - this.h[j * n1 + i0]) / ((i1 - i0) * this.cell);
    const dz = (this.h[j1 * n1 + i] - this.h[j0 * n1 + i]) / ((j1 - j0) * this.cell);
    return Math.hypot(dx, dz); // rise over run
  }

  inside(x, z) { return Math.abs(x) < this.half - 1 && Math.abs(z) < this.half - 1; }

  // Bilinear height, m MSL
  height(x, z) {
    if (!this.inside(x, z) || (LAUT && L.inDemo(x, z))) return heightAt(x, z);
    const n1 = this.N + 1;
    const fx = (x + this.half) / this.cell, fz = (z + this.half) / this.cell;
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const k = j * n1 + i;
    const a = this.h[k], b = this.h[k + 1], c = this.h[k + n1], d = this.h[k + n1 + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }

  // Ground height including water surface
  surface(x, z) { return Math.max(this.height(x, z), waterLevelAt(x, z)); }

  coverAt(x, z) {
    if (!this.inside(x, z)) return COVER.FOREST;
    const n1 = this.N + 1;
    const i = Math.round((x + this.half) / this.cell), j = Math.round((z + this.half) / this.cell);
    return this.cover[j * n1 + i];
  }
  forestAt(x, z) {
    if (!this.inside(x, z)) return 0.6;
    const n1 = this.N + 1;
    const i = Math.round((x + this.half) / this.cell), j = Math.round((z + this.half) / this.cell);
    return this.forest[j * n1 + i];
  }

  // 0..1: is this point in the sun, or in the shadow of the mountains? (for solar power)
  sunlit(x, y, z, sv) {
    if (sv[1] < -0.03) return 0;
    let t = 22, sh = 1;
    for (let i = 0; i < 20; i++) {
      const qx = x + sv[0] * t, qy = y + sv[1] * t, qz = z + sv[2] * t;
      if (!this.inside(qx, qz) || qy > 4600) break;
      sh = Math.min(sh, clamp((qy - this.height(qx, qz)) / (0.07 * t + 6) + 0.5, 0, 1));
      t *= 1.36;
    }
    return sh;
  }

  // Box-smoothed height over a radius (used for terrain-shaped wind)
  smoothHeight(x, z, r) {
    let s = 0;
    const o = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [0.7 * r, 0.7 * r], [-0.7 * r, 0.7 * r], [0.7 * r, -0.7 * r], [-0.7 * r, -0.7 * r]];
    for (const [a, b] of o) s += this.surface(x + a, z + b);
    return s / o.length;
  }

  // ------------------------------------------------------------ trees
  // Trees are generated per 250 m tile, deterministically, on demand.
  static TILE = 250;
  treeTile(ix, iz) {
    const key = ix * 100000 + iz;
    let t = this.tiles.get(key);
    if (t) return t;
    const T = Terrain.TILE, spacing = JUNGLE ? 11 : 8.5;
    const rnd = mulberry32((ix * 73856093) ^ (iz * 19349663) ^ 0x5bd1e995);
    const list = [];
    const x0 = ix * T, z0 = iz * T;
    for (let a = 0; a < T; a += spacing) {
      for (let b = 0; b < T; b += spacing) {
        const x = x0 + a + rnd() * spacing, z = z0 + b + rnd() * spacing;
        if (!this.inside(x, z)) { rnd(); rnd(); rnd(); continue; }
        const r0 = rnd(), r1 = rnd(), r2 = rnd();
        if (LAUT) {
          const cov = this.coverAt(x, z), y = this.height(x, z);
          const pk = L.pickTree(COVER, cov, x, y, z, r1, r2, this.forestAt(x, z));
          if (r0 >= pk.p) continue;
          const t = pk.make();
          if (t.h < 3) continue;
          list.push({ x, y, z, s: r2, ...t });
          continue;
        }
        if (JUNGLE) {
          const cov = this.coverAt(x, z), y = this.height(x, z), wl = waterLevelAt(x, z);
          if (y < wl + 0.6) continue;
          const near = this.coverAt(x + 14, z) === COVER.WATER || this.coverAt(x - 14, z) === COVER.WATER
            || this.coverAt(x, z + 14) === COVER.WATER || this.coverAt(x, z - 14) === COVER.WATER;
          const pk = J.pickTree(COVER, cov, x, y, z, r1, r2, this.forestAt(x, z), wl, near);
          if (r0 >= pk.p) continue;
          const t = pk.make();
          if (t.h < 4) continue;
          list.push({ x, y, z, s: r2, ...t });
          continue;
        }
        let p = this.forestAt(x, z);
        const cov = this.coverAt(x, z);
        if (cov === COVER.FIELD || cov === COVER.MEADOW) {
          // a few lone trees and hedgerows, none on the takeoff field
          const df = Math.hypot(x - FIELD.x, z - FIELD.z);
          const hedge = Math.abs(nA(x / 160, z / 160)) < 0.018 ? 0.5 : 0.004;
          p = df < FIELD.r + 70 ? 0 : hedge;
        } else if (cov === COVER.SHORE) p = 0.06;
        if (r0 >= p) continue;
        const y = this.height(x, z);
        if (y < WL + 0.8) continue;
        const conifer = (cov === COVER.FOREST) ? (r1 < 0.72 + 0.2 * (y - 400) / 700) : r1 < 0.25;
        const hgt = (conifer ? 13 : 11) + r2 * (conifer ? 13 : 9) - Math.max(0, (y - 850) / 40);
        if (hgt < 4) continue;
        list.push({ x, y, z, h: hgt, r: conifer ? hgt * 0.19 : hgt * 0.33, conifer, kind: conifer ? 'conifer' : 'decid', s: r2 });
      }
    }
    t = list;
    this.tiles.set(key, t);
    if (this.tiles.size > 900) { // simple cache trim
      const first = this.tiles.keys().next().value;
      this.tiles.delete(first);
    }
    return t;
  }

  // Trees near a point (for collisions)
  treesNear(x, z, r) {
    if (this.treeSource) return this.treeSource(x, z, r);
    const T = Terrain.TILE;
    const out = [];
    const i0 = Math.floor((x - r) / T), i1 = Math.floor((x + r) / T);
    const j0 = Math.floor((z - r) / T), j1 = Math.floor((z + r) / T);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      for (const t of this.treeTile(i, j)) {
        const dx = t.x - x, dz = t.z - z;
        if (dx * dx + dz * dz < (r + t.r) * (r + t.r)) out.push(t);
      }
    }
    return out;
  }
}

export { hash2 };
