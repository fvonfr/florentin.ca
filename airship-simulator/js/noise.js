// Small deterministic noise library (no dependencies).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix, iz, seed = 0) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makePerm(seed) {
  const rnd = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  return perm;
}

const GRAD2 = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

// 2D gradient (Perlin) noise, roughly in [-0.7, 0.7]
export function makeNoise2(seed) {
  const perm = makePerm(seed);
  return function (x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const g00 = GRAD2[perm[X + perm[Y]] & 7], g10 = GRAD2[perm[X + 1 + perm[Y]] & 7];
    const g01 = GRAD2[perm[X + perm[Y + 1]] & 7], g11 = GRAD2[perm[X + 1 + perm[Y + 1]] & 7];
    const n00 = g00[0] * xf + g00[1] * yf;
    const n10 = g10[0] * (xf - 1) + g10[1] * yf;
    const n01 = g01[0] * xf + g01[1] * (yf - 1);
    const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);
    const a = n00 + u * (n10 - n00);
    const b = n01 + u * (n11 - n01);
    return a + v * (b - a);
  };
}

// 3D value noise in [-1, 1], used for turbulence
export function makeNoise3(seed) {
  const perm = makePerm(seed);
  const vals = new Float32Array(256);
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  for (let i = 0; i < 256; i++) vals[i] = rnd() * 2 - 1;
  return function (x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const X = xi & 255, Y = yi & 255, Z = zi & 255;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
    const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
    const l = (a, b, t) => a + t * (b - a);
    return l(
      l(l(vals[perm[AA]], vals[perm[BA]], u), l(vals[perm[AB]], vals[perm[BB]], u), v),
      l(l(vals[perm[AA + 1]], vals[perm[BA + 1]], u), l(vals[perm[AB + 1]], vals[perm[BB + 1]], u), v),
      w);
  };
}

export function fbm2(n, x, y, oct = 5, lac = 2.0, gain = 0.5) {
  let s = 0, a = 1, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += a * n(x * f, y * f);
    norm += a; a *= gain; f *= lac;
  }
  return s / norm;
}

export function ridged2(n, x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1, w = 1;
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(n(x * f, y * f) * 1.4);
    r = r * r * w;
    w = Math.min(1, Math.max(0, r * 2));
    s += r * a;
    a *= 0.5; f *= 2.03;
  }
  return s; // ~0..1
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
