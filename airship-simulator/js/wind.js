// Terrain-shaped wind field.
//
// Mean wind: a log boundary layer whose roughness follows the land cover (water, fields,
// forest), speed-up over ridges and hilltops, shelter and turbulent wake in the lee of
// ridges, flow steered along the valley near the ground, and up/down flow over slopes.
// Gusts: "frozen" 3D turbulence carried along with the wind, so the nose and the tail of
// the ship meet different gusts. Midday sun adds patchy thermals over open ground.
// These are engineering approximations (EST), tuned to look and feel right, not CFD.

import { makeNoise3, makeNoise2, clamp, smoothstep } from './noise.js';
import { COVER, JUNGLE } from './terrain.js';
import { FALLS } from './jungle.js';

const Z0 = { [COVER.WATER]: 0.0003, [COVER.FIELD]: 0.04, [COVER.FOREST]: 0.9, [COVER.ROCK]: 0.12,
  [COVER.SNOW]: 0.005, [COVER.SHORE]: 0.01, [COVER.MEADOW]: 0.03 };
const DISP = { [COVER.FOREST]: 14 }; // displacement height over forest canopy, m

const KAPPA = 0.4, H_BL = 400;

export class WindField {
  constructor(terrain) {
    this.t = terrain;
    this.n = 128;
    this.cell = terrain.size / this.n;
    const nn = (this.n + 1) * (this.n + 1);
    this.speedup = new Float32Array(nn);
    this.shelter = new Float32Array(nn);
    this.gx = new Float32Array(nn); this.gz = new Float32Array(nn);   // local slope (150 m)
    this.vx = new Float32Array(nn); this.vz = new Float32Array(nn);   // valley-scale slope (700 m)
    this.z0 = new Float32Array(nn);
    this.disp = new Float32Array(nn);
    // waterfalls drag air down with them and blow it out across the pool where they land
    this.falls = JUNGLE ? FALLS.map((f) => {
      const H = f.top - f.bottom, o = 2.5 * Math.sqrt(2 * H / 9.81) + 3;
      return { ...f, H, bx: f.x + f.dir[0] * o, bz: f.z + f.dir[1] * o, R: f.half * 1.5 + 35, V: 1.2 + H / 22 };
    }) : [];
    this.nu = makeNoise3(11); this.nv = makeNoise3(23); this.nw = makeNoise3(37);
    this.nt = makeNoise2(51);
    this.speedKmh = 10; this.fromDeg = 270; this.gust = 1; this.sunFactor = 0;
    this._static();
    this.setWind(10, 270, 1);
  }

  // Direction-independent fields
  _static() {
    const t = this.t, n1 = this.n + 1, c = this.cell, h = t.half;
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
      const x = -h + i * c, z = -h + j * c, k = j * n1 + i;
      const h1 = t.smoothHeight(x, z, 700), h3 = t.smoothHeight(x, z, 1900);
      this.speedup[k] = clamp(2.2 * (h1 - h3) / 900, -0.55, 0.9);
      const e = 150;
      this.gx[k] = (t.smoothHeight(x + e, z, 150) - t.smoothHeight(x - e, z, 150)) / (2 * e);
      this.gz[k] = (t.smoothHeight(x, z + e, 150) - t.smoothHeight(x, z - e, 150)) / (2 * e);
      const E = 600;
      this.vx[k] = (t.smoothHeight(x + E, z, 600) - t.smoothHeight(x - E, z, 600)) / (2 * E);
      this.vz[k] = (t.smoothHeight(x, z + E, 600) - t.smoothHeight(x, z - E, 600)) / (2 * E);
      // mean roughness over the cell
      let zs = 0, ds = 0, m = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const cv = t.coverAt(x + a * c / 3, z + b * c / 3);
        zs += Math.log(Z0[cv]); ds += (DISP[cv] || 0); m++;
      }
      this.z0[k] = Math.exp(zs / m); this.disp[k] = ds / m;
    }
  }

  // Wind setting: speed at 50 m over open fields, and the direction it blows FROM
  setWind(speedKmh, fromDeg, gust) {
    const dirChanged = fromDeg !== this.fromDeg || !this._sheltered;
    this.speedKmh = speedKmh; this.fromDeg = fromDeg; this.gust = gust;
    const a = fromDeg * Math.PI / 180;
    // unit vector the wind blows TOWARD (x east, z south). From north (0) blows toward +z.
    this.dir = [-Math.sin(a), Math.cos(a)];
    this.Uref = speedKmh / 3.6;
    this.Ubl = this.Uref * Math.log(H_BL / 0.04) / Math.log(50 / 0.04);
    if (dirChanged) this._shelterField();
  }

  _shelterField() {
    const t = this.t, n1 = this.n + 1, c = this.cell, h = t.half;
    const [dx, dz] = this.dir;
    const tan = Math.tan(9 * Math.PI / 180);
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
      const x = -h + i * c, z = -h + j * c;
      const here = t.surface(x, z);
      let sh = 0;
      for (let s = 120; s <= 1100; s += 90) {
        const hu = t.surface(x - dx * s, z - dz * s) - s * tan;
        if (hu - here > sh) sh = hu - here;
      }
      this.shelter[j * n1 + i] = sh;
    }
    this._sheltered = true;
  }

  _bil(arr, x, z) {
    const n1 = this.n + 1, h = this.t.half;
    const fx = clamp((x + h) / this.cell, 0, this.n - 1e-3), fz = clamp((z + h) / this.cell, 0, this.n - 1e-3);
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * n1 + i;
    return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - tz) + (arr[k + n1] * (1 - tx) + arr[k + n1 + 1] * tx) * tz;
  }

  // Wind vector (m/s, world axes) at a point and time. diag (optional) receives details.
  at(x, y, z, time, diag) {
    const ground = this.t.surface(x, z);
    const agl = Math.max(0.3, y - ground);
    const z0 = this._bil(this.z0, x, z), disp = this._bil(this.disp, x, z);
    const ze = Math.max(agl - disp, z0 * 3);
    const ustar = KAPPA * this.Ubl / Math.log(H_BL / z0);
    let U = ze < H_BL ? ustar / KAPPA * Math.log(ze / z0) : this.Ubl;
    U = Math.min(U, this.Ubl * 1.05);
    const S = 1 + this._bil(this.speedup, x, z) * Math.exp(-agl / 350);
    const shelter = this._bil(this.shelter, x, z);
    const lee = clamp((shelter - agl) / 150, 0, 1);
    U *= S * (1 - 0.62 * lee);

    // steer along the valley near the ground
    let [dx, dz] = this.dir;
    const vgx = this._bil(this.vx, x, z), vgz = this._bil(this.vz, x, z);
    const vm = Math.hypot(vgx, vgz);
    if (vm > 1e-4) {
      const gx = vgx / vm, gz = vgz / vm;
      const cst = clamp(vm * 2.5, 0, 0.6) * Math.exp(-agl / 250);
      const along = dx * gx + dz * gz;
      dx -= cst * along * gx; dz -= cst * along * gz;
      const m = Math.hypot(dx, dz) || 1;
      const keep = 1 - 0.3 * cst * Math.abs(along);
      dx = dx / m * keep; dz = dz / m * keep;
    }
    let wx = U * dx, wz = U * dz;
    // flow follows the slopes (up the windward side, down the lee)
    let wy = (wx * this._bil(this.gx, x, z) + wz * this._bil(this.gz, x, z)) * Math.exp(-agl / 220);
    wy -= 0.25 * lee * U * Math.exp(-agl / 120); // rotor sink in the lee

    // spray wind from the falls: outflow and turbulence over the pool, downdraft by the curtain
    let fallTI = 0;
    for (const f of this.falls) {
      const ax = x - f.bx, az = z - f.bz, r = Math.hypot(ax, az);
      if (r > f.R * 3) continue;
      const above = y - f.bottom;
      if (above < -3 || above > f.H + 40) continue;
      const v = f.V * Math.exp(-r / f.R) * Math.exp(-Math.max(0, above) / 30);
      wx += v * ax / (r + 4); wz += v * az / (r + 4);
      const along = (x - f.x) * f.dir[0] + (z - f.z) * f.dir[1], across = -(x - f.x) * f.dir[1] + (z - f.z) * f.dir[0];
      if (along > -4 && along < 40 && Math.abs(across) < f.half + 20 && y < f.top + 8) {
        wy -= 0.7 * f.V * Math.exp(-Math.abs(along - 8) / 12) * smoothstep(f.half + 20, f.half, Math.abs(across));
      }
      fallTI += 0.5 * v;
    }

    // turbulence, frozen and carried with the mean wind
    const g = this.gust;
    const roughTI = 0.07 + 0.13 * clamp(Math.log(z0 / 0.0003) / Math.log(0.9 / 0.0003), 0, 1);
    const sigma = (roughTI * (1 + 2.2 * lee) * (1 + 0.5 * Math.exp(-agl / 80)) * Math.max(U, 1.0) + 0.25) * g + fallTI * (0.5 + 0.5 * g);
    const px = (x - this.dir[0] * this.Uref * time) / 70, py = y / 50, pz = (z - this.dir[1] * this.Uref * time) / 70;
    const ev = time * 0.04;
    const turb = (n, o) => 0.8 * n(px + o, py + ev, pz) + 0.5 * n(px * 3.1 + o, py * 3.1 - ev, pz * 3.1);
    const near = Math.min(1, agl / 25);
    wx += 2.2 * sigma * turb(this.nu, 0);
    wz += 2.2 * sigma * turb(this.nv, 17.3);
    wy += 1.3 * sigma * turb(this.nw, 41.1) * near;

    // thermals over open, sunlit ground around midday
    if (this.sunFactor > 0.05) {
      const cv = this.t.coverAt(x, z);
      const land = cv === COVER.WATER ? -0.3 : cv === COVER.FOREST ? 0.6 : 1.0;
      const tn = this.nt((x - this.dir[0] * this.Uref * time) / 380, (z - this.dir[1] * this.Uref * time) / 380 + time * 0.0007);
      const core = smoothstep(0.18, 0.45, tn);
      const hf = smoothstep(5, 120, agl) * Math.exp(-agl / 1400);
      wy += (2.0 * core - 0.35) * land * hf * this.sunFactor * g;
    }
    if (diag) { diag.lee = lee; diag.speedup = S; diag.sigma = sigma; diag.agl = agl; diag.meanU = U; }
    return [wx, wy, wz];
  }
}
