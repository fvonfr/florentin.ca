// Ground and forest textures, drawn in the page at startup (no image files to download).
// Ground maps are "detail" maps: values around 0.5 mean "no change"; the terrain shader
// multiplies them onto the land-cover colour so the colours stay those of terrain.js.
import * as THREE from '../lib/three.module.min.js';
import { mulberry32 } from './noise.js';

// periodic value noise so the textures tile without seams
function periodicNoise(seed, period) {
  const r = mulberry32(seed);
  const v = new Float32Array(period * period);
  for (let i = 0; i < v.length; i++) v[i] = r();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
    const P = period, a = ((xi % P) + P) % P, b = ((yi % P) + P) % P, a1 = (a + 1) % P, b1 = (b + 1) % P;
    const c00 = v[b * P + a], c10 = v[b * P + a1], c01 = v[b1 * P + a], c11 = v[b1 * P + a1];
    return (c00 + (c10 - c00) * u) + ((c01 + (c11 - c01) * u) - (c00 + (c10 - c00) * u)) * w;
  };
}
function fbm(noises, x, y, S) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < noises.length; i++) { const f = noises[i].f; s += a * noises[i].n(x * f / S, y * f / S); n += a; a *= 0.55; }
  return s / n;
}
function octaves(seed, base, count) {
  const out = [];
  for (let i = 0; i < count; i++) { const f = base * 2 ** i; out.push({ f, n: periodicNoise(seed + i * 101, f) }); }
  return out;
}

function makeTexture(size, pixel) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = pixel(x, y), o = (y * size + x) * 4;
    d[o] = Math.max(0, Math.min(255, c[0] * 255)); d[o + 1] = Math.max(0, Math.min(255, c[1] * 255));
    d[o + 2] = Math.max(0, Math.min(255, c[2] * 255)); d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export function groundTextures() {
  const S = 256;
  // grass: clumps, darker tufts, a few dry yellow patches
  const gA = octaves(11, 4, 5), gB = octaves(12, 32, 2);
  const grass = makeTexture(S, (x, y) => {
    const n = fbm(gA, x, y, S), m = fbm(gB, x, y, S);
    const v = 0.36 + 0.28 * n + 0.10 * (m - 0.5);
    const dry = Math.max(0, n - 0.62) * 1.2;
    return [v + dry * 0.25, v + dry * 0.12, v * 0.92 - dry * 0.1];
  });
  // forest floor: needle litter, moss and shadowy hollows
  const fA = octaves(21, 4, 5), fB = octaves(22, 64, 1);
  const forest = makeTexture(S, (x, y) => {
    const n = fbm(fA, x, y, S), m = fB[0].n(x * 64 / S, y * 64 / S);
    const v = 0.30 + 0.34 * n + 0.08 * m;
    return [v * 1.02, v, v * 0.86];
  });
  // rock: strata bands, cracks, lichen
  const rA = octaves(31, 4, 5), rB = octaves(32, 8, 3);
  const rock = makeTexture(S, (x, y) => {
    const n = fbm(rA, x, y, S), m = fbm(rB, x, y, S);
    const band = 0.5 + 0.5 * Math.sin((y / S) * Math.PI * 2 * 2 + n * 5);
    const crack = Math.abs(m - 0.5) < 0.012 ? -0.09 : 0;
    const v = 0.34 + 0.22 * n + 0.04 * band + crack;
    const lichen = Math.max(0, m - 0.72) * 0.6;
    return [v + lichen * 0.05, v + lichen * 0.1, v - lichen * 0.08];
  });
  // snow: soft drifts and blue shadows
  const sA = octaves(41, 4, 4);
  const snow = makeTexture(S, (x, y) => {
    const n = fbm(sA, x, y, S);
    const v = 0.44 + 0.14 * n;
    return [v * 0.97, v * 0.99, v * 1.04];
  });
  return { grass, forest, rock, snow };
}

// Atlas of four distant tree clumps (cut-outs), for the far forest
export function forestAtlas(jungle = false) {
  const W = 512, H = 128, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const r = mulberry32(99);
  const spruce = (x, base, h, w, shade) => {
    const tiers = 7;
    for (let k = 0; k < tiers; k++) {
      const t = k / tiers, y0 = base - h * (0.12 + 0.88 * t), ww = w * (1 - t * 0.85) * (0.9 + 0.2 * r());
      const g = Math.round(55 + 40 * t + shade), gg = Math.round(90 + 50 * t + shade);
      c.fillStyle = `rgb(${g * 0.55},${gg},${g * 0.5})`;
      c.beginPath(); c.moveTo(x - ww / 2, y0 + h * 0.16); c.lineTo(x, y0 - h * 0.1); c.lineTo(x + ww / 2, y0 + h * 0.16); c.closePath(); c.fill();
    }
    c.fillStyle = 'rgb(60,45,30)'; c.fillRect(x - 1, base - h * 0.12, 2, h * 0.12);
  };
  const blob = (x, base, h, w, shade) => {
    c.fillStyle = 'rgb(70,50,35)'; c.fillRect(x - 1.5, base - h * 0.35, 3, h * 0.35);
    for (let k = 0; k < 12; k++) {
      const a = r() * Math.PI * 2, d = r() * w * 0.3;
      const cx = x + Math.cos(a) * d, cy = base - h * 0.6 + Math.sin(a) * d * 0.8;
      const rr = w * (0.18 + 0.12 * r());
      const g = Math.round(100 + 50 * (1 - (cy - (base - h)) / h) + shade);
      c.fillStyle = `rgb(${g * 0.6},${g},${g * 0.45})`;
      c.beginPath(); c.arc(cx, cy, rr, 0, Math.PI * 2); c.fill();
    }
  };
  const rainforest = (x, base, h, w, shade) => {   // broad, lumpy crowns on pale trunks
    c.fillStyle = 'rgb(120,110,90)'; c.fillRect(x - 1.2, base - h * 0.55, 2.4, h * 0.55);
    for (let k = 0; k < 16; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * w * 0.45;
      const cx = x + Math.cos(a) * d, cy = base - h * 0.72 + Math.sin(a) * d * 0.35;
      const rr = w * (0.16 + 0.1 * r());
      const g = Math.round(70 + 60 * (1 - (cy - (base - h)) / (h * 0.6)) + shade);
      c.fillStyle = `rgb(${Math.round(g * 0.5)},${g},${Math.round(g * 0.3)})`;
      c.beginPath(); c.ellipse(cx, cy, rr, rr * 0.8, 0, 0, Math.PI * 2); c.fill();
    }
  };
  if (jungle) {
    for (let v = 0; v < 4; v++) {
      const x0 = v * 128;
      c.save(); c.beginPath(); c.rect(x0, 0, 128, 128); c.clip();
      const n = 3 + Math.floor(r() * 3), items = [];
      for (let k = 0; k < n; k++) items.push({ x: x0 + 24 + r() * 80, h: 64 + r() * 60, w: 46 + r() * 30, s: (r() - 0.5) * 34 });
      items.sort((a, b) => b.h - a.h);
      for (const it of items) rainforest(it.x, 126, it.h, it.w, it.s);
      c.restore();
    }
  }
  for (let v = 0; v < (jungle ? 0 : 4); v++) {
    const x0 = v * 128;
    c.save(); c.beginPath(); c.rect(x0, 0, 128, 128); c.clip();
    const n = 4 + Math.floor(r() * 3);
    const items = [];
    for (let k = 0; k < n; k++) items.push({ x: x0 + 20 + r() * 88, h: 70 + r() * 52, w: 26 + r() * 18, s: (r() - 0.5) * 30 });
    items.sort((a, b) => b.h - a.h);
    for (const it of items) (v < 3 || r() < 0.4 ? spruce : blob)(it.x, 126, it.h, it.w, it.s);
    c.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}
