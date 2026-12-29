// Lauterbrunnen's buildings, built from the OpenStreetMap footprints.
//
// Each footprint becomes a Bernese Oberland house: a masonry plinth, log or plank walls above,
// windows with shutters and window boxes, a shallow gabled roof with deep overhangs, a chimney,
// and a balcony on the gable end. Barns get dark vertical boards and small openings; hotels and
// apartment blocks plastered walls with rows of windows and balconies. Heights come from the
// swissSURFACE3D surface model where it was measured (the detailed area), otherwise from the
// building type and storeys. Textures are Poly Haven (CC0); windows, shutters and flowers are
// drawn in the shader so they cost nothing to load.

import * as THREE from '../lib/three.module.min.js';
import { addWorldShading } from './scene.js';
import { D } from './lauterbrunnen.js';
import { LOWRES } from './config.js';
import { mulberry32, clamp } from './noise.js';

const TEX = (n) => new URL(`../data/lauterbrunnen/tex/${n}`, import.meta.url);

async function loadArray(names, size, srgb) {
  const cv = document.createElement('canvas'); cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(size * size * 4 * names.length);
  await Promise.all(names.map(async (n, i) => {
    const bmp = await createImageBitmap(await (await fetch(TEX(n))).blob(), { colorSpaceConversion: 'none' });
    data.set(await new Promise((res) => {   // canvas work is serialised by the event loop
      ctx.clearRect(0, 0, size, size); ctx.drawImage(bmp, 0, 0, size, size);
      res(ctx.getImageData(0, 0, size, size).data);
    }), i * size * size * 4);
  }));
  const t = new THREE.DataArrayTexture(data, size, size, names.length);
  t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ footprint geometry helpers
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
// minimum-area bounding rectangle: centre, half sizes along its own axes, angle of the long axis
function obb(pts) {
  const h = hull(pts);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const q of h) { const u = q[0] * c + q[1] * s, v = -q[0] * s + q[1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const ar = (u1 - u0) * (v1 - v0);
    if (!best || ar < best.ar) best = { ar, ang, c, s, u0, u1, v0, v1 };
  }
  const { c, s, u0, u1, v0, v1 } = best;
  let cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, hu = (u1 - u0) / 2, hv = (v1 - v0) / 2, ang = best.ang;
  if (hv > hu) { [hu, hv] = [hv, hu]; ang += Math.PI / 2; }
  return { x: cu * c - cv * s, z: cu * s + cv * c, hl: hu, hw: hv, ang, ar: best.ar };
}

// ------------------------------------------------------------------ mesh builder
class Builder {
  constructor() { this.P = []; this.N = []; this.UV = []; this.A = []; this.B = []; this.I = []; }
  // a planar polygon (convex, in order) with per-vertex uv and attributes
  poly(verts, uvs, nrm, a, b) {
    const base = this.P.length / 3;
    if (!nrm) {
      const [p0, p1, p2] = verts, e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...n) || 1;
      nrm = [n[0] / l, n[1] / l, n[2] / l];
    }
    for (let i = 0; i < verts.length; i++) {
      this.P.push(...verts[i]); this.N.push(...nrm); this.UV.push(...uvs[i]); this.A.push(...a); this.B.push(...b);
    }
    for (let i = 1; i < verts.length - 1; i++) this.I.push(base, base + i, base + i + 1);
  }
  quad(p0, p1, p2, p3, uv, a, b) {
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
    const n = [e2[1] * e1[2] - e2[2] * e1[1], e2[2] * e1[0] - e2[0] * e1[2], e2[0] * e1[1] - e2[1] * e1[0]];
    const l = Math.hypot(...n) || 1;
    this.poly([p0, p1, p2, p3], uv, [-n[0] / l, -n[1] / l, -n[2] / l], a, b);
  }
  box(cx, cy, cz, sx, sy, sz, yaw, a, b) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x, y, z) => [cx + x * c - z * s, cy + y, cz + x * s + z * c];
    const X = sx / 2, Y = sy / 2, Z = sz / 2;
    const f = [
      [[-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z], sx], [[X, -Y, -Z], [-X, -Y, -Z], [-X, Y, -Z], [X, Y, -Z], sx],
      [[X, -Y, Z], [X, -Y, -Z], [X, Y, -Z], [X, Y, Z], sz], [[-X, -Y, -Z], [-X, -Y, Z], [-X, Y, Z], [-X, Y, -Z], sz],
      [[-X, Y, Z], [X, Y, Z], [X, Y, -Z], [-X, Y, -Z], sx], [[-X, -Y, -Z], [X, -Y, -Z], [X, -Y, Z], [-X, -Y, Z], sx],
    ];
    for (const [p0, p1, p2, p3, w] of f) this.quad(P(...p0), P(...p1), P(...p2), P(...p3), [[0, 0], [w, 0], [w, sy], [0, sy]], a, b);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.UV, 2));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(this.A, 4));
    g.setAttribute('aB', new THREE.Float32BufferAttribute(this.B, 4));
    g.setIndex(this.I);
    g.computeBoundingSphere();
    return g;
  }
}

// wall attribute aA: (wall length, style, seed, plinth top above base) ; aB: (floor height, shutter colour index, window boxes, 0)
// roof attribute aA: (layer, tint, seed, 0)
const STYLE = { CHALET: 0, BARN: 1, PLASTER: 2, CHURCH: 3 };

function kindOf(b, r) {
  const t = b.t;
  if (t === 'church' || t === 'chapel') return 'church';
  if (['barn', 'farm_auxiliary', 'shed', 'stable', 'cowshed', 'garage', 'garages', 'hut', 'roof', 'carport'].includes(t)) return 'barn';
  if (['hotel', 'apartments', 'school', 'commercial', 'retail', 'train_station', 'transportation', 'public', 'office', 'warehouse', 'industrial', 'service'].includes(t)) return 'big';
  if (t === 'cabin') return 'barn';
  return 'house';
}

export class Buildings {
  constructor(world) {
    this.world = world;
    const T = world.terrain, S = world.scene;
    this.ready = this._textures();
    this.wallMat = this._wallMaterial(); this.roofMat = this._roofMaterial();
    const chunks = new Map(), r = mulberry32(1234);
    this.chimneys = []; this.flagSpots = []; this.list = [];
    const half = D.size / 2;
    for (const b of D.osm.buildings) {
      const pts = b.p; if (pts.length < 3) continue;
      const a = Math.abs(area(pts));
      if (a < 9 || a > 6000) continue;
      const o = obb(pts);
      if (Math.abs(o.x) > half - 20 || Math.abs(o.z) > half - 20) continue;
      const ck = Math.floor(o.x / 1000) * 100 + Math.floor(o.z / 1000);
      let B = chunks.get(ck); if (!B) { B = { w: new Builder(), r: new Builder(), x: Math.floor(o.x / 1000), z: Math.floor(o.z / 1000) }; chunks.set(ck, B); }
      this._house(B, b, pts, o, a / (4 * o.hl * o.hw), T, r);
    }
    this.meshes = [];
    for (const B of chunks.values()) {
      for (const [bd, mat] of [[B.w, this.wallMat], [B.r, this.roofMat]]) {
        if (!bd.I.length) continue;
        const m = new THREE.Mesh(bd.geometry(), mat);
        m.castShadow = m.receiveShadow = true;
        S.add(m); this.meshes.push(m);
      }
    }
  }

  async _textures() {
    const sz = LOWRES ? 256 : 512;
    const [wa, wn, ra, rn] = await Promise.all([
      loadArray(['weathered_brown_planks.jpg', 'weathered_planks.jpg', 'white_plaster_02.jpg', 'wood_shutter.jpg'], sz, true),
      loadArray(['weathered_brown_planks_n.jpg', 'weathered_planks_n.jpg', 'white_plaster_02_n.jpg', 'wood_shutter_n.jpg'], sz, false),
      loadArray(['roof_slates_02.jpg', 'grey_roof_tiles.jpg', 'roof_tiles_14.jpg'], sz, true),
      loadArray(['roof_slates_02_n.jpg', 'grey_roof_tiles_n.jpg', 'roof_tiles_14_n.jpg'], sz, false)]);
    this.u.tWall.value = wa; this.u.tWallN.value = wn; this.u.tRoof.value = ra; this.u.tRoofN.value = rn; this.u.uReady.value = 1;
  }

  _house(B, b, pts, o, rect, T, r) {
    const kind = kindOf(b, r);
    const seed = r();
    // ground under the footprint
    let gmin = 1e9, gmax = -1e9, gs = 0;
    const samp = [...pts, [o.x, o.z]];
    for (const [x, z] of samp) { const h = T.height(x, z); gmin = Math.min(gmin, h); gmax = Math.max(gmax, h); gs += h; }
    const gmean = gs / samp.length;
    const W = o.hw * 2, Lg = o.hl * 2;
    const pitch = kind === 'barn' ? 0.48 : kind === 'church' ? 0.9 : kind === 'big' ? 0.42 : 0.42;   // rise over half width
    let rise = o.hw * pitch;
    let eave;
    const lv = b.lv;
    if (b.hs) eave = b.hs - rise * 0.9 - (gmax - gmean) * 0.3;
    else if (b.h) eave = b.h - rise;
    else if (lv) eave = lv * 2.75 + 0.8;
    else eave = kind === 'barn' ? (W > 9 ? 4.6 : 3.0) : kind === 'big' ? 10 + seed * 4 : kind === 'church' ? 9 : 5.6 + seed * 1.2;
    eave = clamp(eave, kind === 'barn' ? 2.3 : 3.0, 40);
    if (kind === 'house' && W > 14) rise = Math.min(rise, 4.2);
    const y0 = gmin - 0.6, yE = gmax + eave * 0.85 + (gmean - gmin) * 0.0;
    const style = kind === 'barn' ? STYLE.BARN : kind === 'big' ? (seed < 0.35 ? STYLE.CHALET : STYLE.PLASTER) : kind === 'church' ? STYLE.CHURCH : (seed < 0.12 ? STYLE.PLASTER : STYLE.CHALET);
    const plinth = (gmax - y0) + (kind === 'barn' ? 0.6 : style === STYLE.CHALET ? 1.6 + seed * 1.2 : 0.8);
    const shutter = Math.floor(r() * 4), boxes = kind === 'house' || style === STYLE.CHALET ? (r() < 0.6 ? 1 : 0) : 0;
    const fh = 2.7;
    const rectish = rect > 0.72 || kind === 'barn';
    const c = Math.cos(o.ang), s = Math.sin(o.ang);
    const L = (u, v, y) => [o.x + u * c - v * s, y, o.z + u * s + v * c];    // u along the ridge, v across
    const wallA = (len) => [len, style, seed, plinth];
    const wallB = [fh, shutter, boxes, 0];
    this.list.push({ x: o.x, z: o.z, y: yE, ang: o.ang, hl: o.hl, hw: o.hw, kind });
    if (rectish) {
      const hl = o.hl, hw = o.hw, h = yE - y0;
      // long walls (eaves sides) and gable ends
      const walls = [[[hl, -hw], [-hl, -hw]], [[-hl, hw], [hl, hw]]];
      for (const [[u0, v0], [u1, v1]] of walls) {
        const len = Math.hypot(u1 - u0, v1 - v0);
        B.w.quad(L(u0, v0, y0), L(u1, v1, y0), L(u1, v1, yE), L(u0, v0, yE), [[0, 0], [len, 0], [len, h], [0, h]], wallA(len), wallB);
      }
      for (const [u, sgn] of [[hl, 1], [-hl, -1]]) {
        const v0 = hw * sgn, v1 = -hw * sgn, len = 2 * hw;
        B.w.quad(L(u, v0, y0), L(u, v1, y0), L(u, v1, yE), L(u, v0, yE), [[0, 0], [len, 0], [len, h], [0, h]], wallA(len), wallB);
        // gable triangle
        B.w.poly([L(u, v0, yE), L(u, v1, yE), L(u, 0, yE + rise)], [[0, h], [len, h], [hw, h + rise]], [c * sgn, 0, s * sgn], wallA(len), wallB);
      }
      // roof: deep overhangs, a fascia board along the edges
      const oe = kind === 'barn' ? 0.7 : 1.1, og = kind === 'barn' ? 0.6 : 1.4, th = 0.28;
      const layer = kind === 'church' ? 2 : kind === 'barn' ? (seed < 0.5 ? 0 : 1) : (seed < 0.45 ? 0 : seed < 0.8 ? 1 : 2);
      const roofA = [layer, 0.75 + r() * 0.5, seed, 0];
      const k = rise / hw, yO = yE - oe * k;
      for (const sv of [-1, 1]) {
        const a0 = L(-hl - og, sv * (hw + oe), yO), a1 = L(hl + og, sv * (hw + oe), yO), a2 = L(hl + og, 0, yE + rise), a3 = L(-hl - og, 0, yE + rise);
        const sl = Math.hypot(hw + oe, rise + oe * k);
        if (sv < 0) B.r.quad(a0, a1, a2, a3, [[0, 0], [2 * (hl + og), 0], [2 * (hl + og), sl], [0, sl]], roofA, [0, 0, 0, 0]);
        else B.r.quad(a1, a0, a3, a2, [[0, 0], [2 * (hl + og), 0], [2 * (hl + og), sl], [0, sl]], roofA, [0, 0, 0, 0]);
        // fascia along the eave and the underside of the overhang
        B.r.quad(L(hl + og, sv * (hw + oe), yO - th), L(-hl - og, sv * (hw + oe), yO - th), L(-hl - og, sv * (hw + oe), yO), L(hl + og, sv * (hw + oe), yO), [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], [3, 0.35, seed, 1], [0, 0, 0, 0]);
        const b0 = L(-hl - og, sv * (hw + oe), yO - th), b1 = L(hl + og, sv * (hw + oe), yO - th), b2 = L(hl + og, 0, yE + rise - th), b3 = L(-hl - og, 0, yE + rise - th);
        if (sv < 0) B.r.quad(b1, b0, b3, b2, [[0, 0], [1, 0], [1, 1], [0, 1]], [3, 0.3, seed, 1], [0, 0, 0, 0]);
        else B.r.quad(b0, b1, b2, b3, [[0, 0], [1, 0], [1, 1], [0, 1]], [3, 0.3, seed, 1], [0, 0, 0, 0]);
        // barge boards on the gables
        for (const su of [-1, 1]) {
          const u = su * (hl + og);
          const p0 = L(u, sv * (hw + oe), yO - th), p1 = L(u, 0, yE + rise - th), p2 = L(u, 0, yE + rise), p3 = L(u, sv * (hw + oe), yO);
          if (su * sv > 0) B.r.quad(p0, p1, p2, p3, [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], [3, 0.35, seed, 1], [0, 0, 0, 0]);
          else B.r.quad(p1, p0, p3, p2, [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], [3, 0.35, seed, 1], [0, 0, 0, 0]);
        }
      }
      // chimney on houses
      if (kind === 'house' || kind === 'big') {
        const cu = (seed - 0.5) * hl * 0.8, cv = hw * 0.35, ch = 1.6;
        const [cx, , cz] = L(cu, cv, 0);
        const yb = yE + rise * (1 - 0.35) - 0.4;
        B.w.box(cx, yb + ch / 2, cz, 0.7, ch, 0.7, o.ang, [1, STYLE.PLASTER, seed, 99], [fh, 0, 0, 0]);
        B.r.box(cx, yb + ch + 0.08, cz, 0.95, 0.16, 0.95, o.ang, [2, 0.6, seed, 0], [0, 0, 0, 0]);
        this.chimneys.push([cx, yb + ch + 0.3, cz]);
      }
      // balcony on the gable end facing downhill, at the first upper floor
      if ((style === STYLE.CHALET && kind !== 'barn' && W > 6.5) || kind === 'big') {
        const floors = Math.max(1, Math.floor((yE - (y0 + plinth)) / fh));
        const nb = kind === 'big' ? floors : 1;
        const hu = T.height(...L(hl + 4, 0, 0).filter((_, i) => i !== 1)), hd = T.height(...L(-hl - 4, 0, 0).filter((_, i) => i !== 1));
        const su = hu < hd ? 1 : -1;
        for (let f = 0; f < nb; f++) {
          const yb = y0 + plinth + fh * (f + (kind === 'big' ? 1 : 1)) - 0.05;
          if (yb > yE - 1) break;
          const [bx, , bz] = L(su * (hl + 0.65), 0, 0);
          B.w.box(bx, yb, bz, 1.3, 0.16, 2 * hw - 0.6, o.ang, [1.3, STYLE.CHALET, seed, 99], [fh, 0, 0, 0]);
          // railing: a board panel with sawn openings (drawn in the shader)
          const [rx, , rz] = L(su * (hl + 1.28), 0, 0);
          B.w.box(rx, yb + 0.55, rz, 0.06, 0.95, 2 * hw - 0.6, o.ang, [2 * hw, 4, seed, 99], [fh, 0, 0, 0]);
        }
      }
    } else {
      // irregular footprint: walls round the outline, and a hipped roof toward the middle
      let P = pts.slice(); if (area(P) < 0) P.reverse();
      const h = yE - y0, cx = P.reduce((a, p) => a + p[0], 0) / P.length, cz = P.reduce((a, p) => a + p[1], 0) / P.length;
      for (let i = 0; i < P.length; i++) {
        const p = P[i], q = P[(i + 1) % P.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (len < 0.3) continue;
        B.w.quad([q[0], y0, q[1]], [p[0], y0, p[1]], [p[0], yE, p[1]], [q[0], yE, q[1]], [[0, 0], [len, 0], [len, h], [0, h]], wallA(len), wallB);
      }
      const layer = seed < 0.5 ? 1 : 2, roofA = [layer, 0.8 + r() * 0.4, seed, 0];
      const ov = 0.8, top = 0.25, rh = Math.min(o.hw, 9) * 0.45;
      for (let i = 0; i < P.length; i++) {
        const p = P[i], q = P[(i + 1) % P.length];
        const ex = (pp) => { const dx = pp[0] - cx, dz = pp[1] - cz, l = Math.hypot(dx, dz) || 1; return [pp[0] + dx / l * ov, yE - 0.3, pp[1] + dz / l * ov]; };
        const tp = (pp) => [cx + (pp[0] - cx) * top, yE + rh, cz + (pp[1] - cz) * top];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        B.r.quad(ex(q), ex(p), tp(p), tp(q), [[0, 0], [len, 0], [len * top, rh * 1.4], [0, rh * 1.4]], roofA, [0, 0, 0, 0]);
      }
      const tops = P.map((pp) => [cx + (pp[0] - cx) * top, yE + rh, cz + (pp[1] - cz) * top]).reverse();
      B.r.poly(tops, tops.map((t) => [t[0], t[2]]), null, roofA, [0, 0, 0, 0]);
    }
    if (kind === 'church') this._steeple(B, o, y0, yE, rise, seed, L);
    if (kind === 'big' && seed > 0.5) this.flagSpots.push(L(o.hl + 3, o.hw + 2, gmax));
  }

  _steeple(B, o, y0, yE, rise, seed, L) {
    // a square tower at one end of the nave with a tall pointed spire
    const ts = Math.min(5.6, o.hw * 1.6), tu = o.hl - ts / 2;
    const [tx, , tz] = L(tu, 0, 0), th = yE + rise + 9 - y0;
    B.w.box(tx, y0 + th / 2, tz, ts, th, ts, o.ang, [ts, STYLE.CHURCH, seed, 2], [2.7, 0, 0, 0]);
    const yt = y0 + th, sh = 15;
    const c = Math.cos(o.ang), s = Math.sin(o.ang), e = ts / 2 + 0.3;
    const corner = (a, b) => [tx + a * c - b * s, yt, tz + a * s + b * c];
    const apex = [tx, yt + sh, tz];
    const cs = [corner(-e, -e), corner(e, -e), corner(e, e), corner(-e, e)];
    for (let i = 0; i < 4; i++) {
      const p = cs[i], q = cs[(i + 1) % 4], l = 2 * e;
      B.r.poly([q, p, apex], [[0, 0], [l, 0], [e, sh]], (() => { const mx = (p[0] + q[0]) / 2 - tx, mz = (p[2] + q[2]) / 2 - tz, ll = Math.hypot(mx, mz); return [mx / ll * 0.95, 0.3, mz / ll * 0.95]; })(), [2, 0.55, seed, 0], [0, 0, 0, 0]);
    }
  }

  _wallMaterial() {
    this.u = this.u || { tWall: { value: null }, tWallN: { value: null }, tRoof: { value: null }, tRoofN: { value: null }, uReady: { value: 0 } };
    const u = this.u;
    const m = addWorldShading(new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 }), {});
    const inner = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      inner(sh);
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute vec4 aA, aB; varying vec4 vA, vB; varying vec2 vUv2;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvA = aA; vB = aB; vUv2 = uv;');
      sh.fragmentShader = WALL_FS_HEAD + sh.fragmentShader
        .replace('#include <map_fragment>', WALL_FS)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = wRough;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
        .replace('#include <normal_fragment_maps>', `{
          vec3 wN = normalize(transpose(mat3(viewMatrix)) * normal);
          vec3 tW = normalize(cross(vec3(0.0, 1.0, 0.0), wN) + vec3(1e-4, 0.0, 0.0));
          vec3 pert = (tW * (wn4g.r * 2.0 - 1.0) - vec3(0.0, 1.0, 0.0) * (wn4g.g * 2.0 - 1.0)) * 0.6 * (1.0 - glass);
          normal = normalize(normal + mat3(viewMatrix) * pert);
        }`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // window glass reflects the sky
          reflectedLight.indirectSpecular *= 1.0 + 2.5 * glass;`);
    };
    m.customProgramCacheKey = () => 'swissWall';
    return m;
  }
  _roofMaterial() {
    this.u = this.u || { tWall: { value: null }, tWallN: { value: null }, tRoof: { value: null }, tRoofN: { value: null }, uReady: { value: 0 } };
    const u = this.u;
    const m = addWorldShading(new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide }), {});
    const inner = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      inner(sh);
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute vec4 aA, aB; varying vec4 vA; varying vec2 vUv2;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvA = aA; vUv2 = uv;');
      sh.fragmentShader = `uniform highp sampler2DArray tRoof, tRoofN, tWall; uniform float uReady; varying vec4 vA; varying vec2 vUv2;\n` + sh.fragmentShader
        .replace('#include <map_fragment>', `
          vec3 rc; vec3 rn = vec3(0.0, 0.0, 1.0); float rr = 0.75;
          if (vA.w > 0.5) {         // fascia, barge boards and soffit: weathered wood
            rc = uReady > 0.5 ? texture(tWall, vec3(vUv2 * vec2(0.5, 4.0), 0.0)).rgb * 0.8 : vec3(0.3, 0.2, 0.12);
          } else {
            vec2 ruv = vUv2 / vec2(2.4, 2.4);
            rc = uReady > 0.5 ? texture(tRoof, vec3(ruv, vA.x)).rgb : vec3(0.25, 0.22, 0.2);
            vec4 nn = uReady > 0.5 ? texture(tRoofN, vec3(ruv, vA.x)) : vec4(0.5, 0.5, 0.7, 1.0);
            rn = vec3(nn.rg * 2.0 - 1.0, 1.0); rr = nn.b;
            rc *= vA.y * (vA.x < 0.5 ? vec3(0.62, 0.55, 0.48) : vA.x < 1.5 ? vec3(0.7, 0.68, 0.66) : vec3(0.85, 0.8, 0.78));
            // moss, lichen and weathering, more toward the eaves
            float wz = vnoise(vWPos.xz * 0.6) * 0.6 + vnoise(vWPos.xz * 2.3) * 0.4;
            rc = mix(rc, rc * vec3(0.8, 0.85, 0.65), smoothstep(0.55, 0.8, wz) * 0.6);
            if (vA.x > 1.5 && vA.z > 0.85) rc *= vec3(1.45, 0.75, 0.6);    // a few red tile roofs
          }
          diffuseColor.rgb *= rc;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rr;')
        .replace('#include <normal_fragment_maps>', `if (gl_FrontFacing) { vec3 tg = normalize(dFdx(vWPos)); normal = normalize(normal + (viewMatrix * vec4(tg * rn.x * 0.5, 0.0)).xyz * 0.6); }`);
    };
    m.customProgramCacheKey = () => 'swissRoof';
    return m;
  }
}

const WALL_FS_HEAD = `
uniform highp sampler2DArray tWall, tWallN; uniform float uReady;
varying vec4 vA, vB; varying vec2 vUv2;
float wRough; vec4 wn4g; float glass;
float box1(vec2 p, vec2 lo, vec2 hi){ vec2 a = step(lo, p) * step(p, hi); return a.x * a.y; }
`;
// windows, shutters, doors and flowers on a wall; uv is in metres (x along the wall, y above its base)
const WALL_FS = `
  float wl = vA.x; int style = int(vA.y + 0.5); float seed = vA.z; float plinth = vA.w; float fh = vB.x;
  vec2 uv = vUv2;
  float layer = style == 1 ? 1.0 : style == 2 || style == 3 ? 2.0 : 0.0;
  if (style == 4) layer = 0.0;
  bool lower = uv.y < plinth && plinth < 50.0;
  if (lower && style != 1) layer = 2.0;
  vec2 tuv = layer == 1.0 ? uv / vec2(2.0, 2.0) : layer == 0.0 ? uv / vec2(2.2, 2.2) : uv / 2.8;
  vec3 wc = uReady > 0.5 ? texture(tWall, vec3(tuv, layer)).rgb : vec3(0.4, 0.28, 0.18);
  vec4 wn4 = uReady > 0.5 ? texture(tWallN, vec3(tuv, layer)) : vec4(0.5, 0.5, 1.0, 0.8);
  wRough = wn4.b; glass = 0.0;
  // plaster tints: white, cream, a few pastel; the stone plinth a little grey
  if (layer == 2.0) { wc = mix(wc, vec3(dot(wc, vec3(0.333))), 0.6); wc *= style == 2 ? mix(vec3(1.25, 1.22, 1.15), vec3(1.2, 1.1, 0.95), step(0.6, fract(seed * 7.0))) : vec3(1.1, 1.08, 1.04); }
  if (layer == 0.0) wc *= mix(vec3(1.0), vec3(0.75, 0.62, 0.5), fract(seed * 13.0) * 0.8);   // older logs are darker
  wn4g = wn4;
  // railing panels: boards with sawn openings
  if (style == 4) {
    float o = box1(vec2(fract(uv.x / 0.32), uv.y), vec2(0.35, 0.18), vec2(0.65, 0.75));
    if (o > 0.5) discard;
  }
  if (plinth < 50.0 && style != 4) {
    float baseY = max(plinth, 0.0);
    float camD = length(vWPos - cameraPosition);
    float detail = 1.0 - smoothstep(250.0, 600.0, camD);
    if (detail > 0.001) {
      // floors above the plinth; ground floor windows inside it for houses
      float y = uv.y - baseY, fl = floor(y / fh), fy = y - fl * fh;
      float sp = style == 1 ? 6.0 : style == 2 ? 2.6 : 2.4;
      float nwin = floor((wl - 1.0) / sp);
      float x0 = (wl - nwin * sp) * 0.5;
      float wx = uv.x - x0, wi = floor(wx / sp), fx = wx - wi * sp - sp * 0.5;
      float ok = step(0.0, wi) * step(wi, nwin - 1.0) * step(0.0, y);
      float hwW = style == 1 ? 0.35 : 0.5, hwH = style == 1 ? 0.35 : 0.65, wy = fh * 0.52;
      float win = ok * box1(vec2(fx, fy), vec2(-hwW, wy - hwH), vec2(hwW, wy + hwH));
      float frame = ok * box1(vec2(fx, fy), vec2(-hwW - 0.08, wy - hwH - 0.08), vec2(hwW + 0.08, wy + hwH + 0.08)) * (1.0 - win);
      float bar = win * (step(abs(fx), 0.03) + step(abs(fy - wy - 0.1), 0.03));
      // shutters either side
      float sh = (style == 0 || style == 2) ? ok * (box1(vec2(fx, fy), vec2(-hwW - 0.58, wy - hwH), vec2(-hwW - 0.1, wy + hwH)) + box1(vec2(fx, fy), vec2(hwW + 0.1, wy - hwH), vec2(hwW + 0.58, wy + hwH))) : 0.0;
      // window boxes with geraniums on the upper floors
      float bx = vB.z > 0.5 && fl >= 0.0 ? ok * box1(vec2(fx, fy), vec2(-hwW - 0.1, wy - hwH - 0.32), vec2(hwW + 0.1, wy - hwH - 0.08)) : 0.0;
      float flower = vB.z > 0.5 ? ok * box1(vec2(fx, fy), vec2(-hwW - 0.15, wy - hwH - 0.1), vec2(hwW + 0.15, wy - hwH + 0.25)) * step(0.45, vnoise(vec2(fx, fy) * 18.0 + seed * 50.0)) : 0.0;
      // a door in the middle of the ground floor on the long walls of houses and barns
      float door = (style == 1 ? box1(uv, vec2(wl * 0.5 - 1.6, 0.0), vec2(wl * 0.5 + 1.6, min(3.2, baseY + 2.6))) : box1(uv, vec2(wl * 0.5 - 0.55, max(baseY - 2.3, 0.0)), vec2(wl * 0.5 + 0.55, max(baseY, 2.2)))) * step(5.0, wl);
      vec3 shc = vB.y < 0.5 ? vec3(0.12, 0.28, 0.14) : vB.y < 1.5 ? vec3(0.45, 0.1, 0.07) : vB.y < 2.5 ? vec3(0.32, 0.2, 0.11) : vec3(0.85, 0.8, 0.7);
      vec3 col = wc;
      col = mix(col, vec3(0.92, 0.9, 0.86), frame * (style == 1 ? 0.2 : 0.85) * detail);
      col = mix(col, vec3(0.04, 0.05, 0.06), win * detail);
      col = mix(col, vec3(0.85, 0.84, 0.8), bar * detail);
      col = mix(col, shc * (0.85 + 0.3 * step(0.5, fract((fx + 2.0) * 3.0))), sh * detail * step(0.5, vnoise(vec2(wi, fl) + seed * 9.0) + 0.3));
      col = mix(col, vec3(0.28, 0.18, 0.1), bx * detail);
      col = mix(col, mix(vec3(0.75, 0.05, 0.08), vec3(0.85, 0.2, 0.45), step(0.5, fract(seed * 31.0))), flower * detail);
      col = mix(col, style == 1 ? wc * 0.55 : vec3(0.22, 0.13, 0.07), door * detail);
      glass = win * detail * (1.0 - bar);
      wRough = mix(wRough, 0.08, glass);
      wc = col;
    }
  }
  if (style == 3) wc = vec3(0.92, 0.91, 0.87) * (0.95 + 0.1 * vnoise(uv * 3.0));
  diffuseColor.rgb *= wc;
`;
