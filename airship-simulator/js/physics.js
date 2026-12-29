// Six-degree-of-freedom flight model of a non-rigid airship. Pure JavaScript, no rendering,
// so it can be run and tested in Node (see tests/physics_test.mjs).
//
// Body axes: x forward (nose), y up, z right. World axes: x east, y up, z south.
// Reference point O is the envelope centroid (centre of buoyancy).
//
// What is modelled:
//  - buoyancy of the displaced envelope volume; weight of every mass item at its own place,
//    including the lifting gas and the air in the two ballonets (so the CG sits low and the
//    ship swings like a pendulum)
//  - added (virtual) mass and inertia of the air the hull pushes aside (Lamb's coefficients
//    for a prolate spheroid), with the full rigid-body and added-mass coupling terms in
//    Fossen's form; the destabilising Munk moment comes out of those terms
//  - axial drag from the study's CDV; cross-flow drag on ten hull slices, each in its own
//    local wind, so gust gradients along the hull turn the ship; hull viscous normal force
//  - four fins with elevator and rudder, low-aspect-ratio lift that blends into flat-plate
//    drag at high angles; gondola drag
//  - two tilting props: momentum-theory thrust from electric power, airspeed into the prop
//  - hydrogen as a real gas: pressure height, automatic venting, ballonet filling, superheat
//    from the sun with its time lag, adiabatic cooling in a climb, manual valve, water ballast
//  - battery, six solar panels (each with its own angle to the sun), pedal generator, hotel load
//  - ground contact on the wheel, skids, props, envelope and fins; trees; the mooring mast

import { G, R_AIR, R_H2, GAMMA_H2, pressure, airTempK, clearSky } from './atmos.js';
import { clamp } from './noise.js';

// ---------------------------------------------------------------- small vector helpers
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export function qRotate(q, v) {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
export function qRotateInv(q, v) { return qRotate([q[0], -q[1], -q[2], -q[3]], v); }
function qMul(a, b) {
  return [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
}
function qNorm(q) { const n = Math.hypot(...q); return q.map((c) => c / n); }
export function qFromAxisAngle(ax, ang) { const s = Math.sin(ang / 2); return [Math.cos(ang / 2), ax[0] * s, ax[1] * s, ax[2] * s]; }

// Solve 6x6 linear system (Gaussian elimination with partial pivoting)
function solve6(M, b) {
  const n = 6, A = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

// Lamb's added-mass coefficients for a prolate spheroid
export function lambCoefficients(fineness) {
  const e = Math.sqrt(1 - 1 / (fineness * fineness));
  const L = Math.log((1 + e) / (1 - e));
  const a0 = 2 * (1 - e * e) / (e ** 3) * (0.5 * L - e);
  const b0 = 1 / (e * e) - (1 - e * e) / (2 * e ** 3) * L;
  const k1 = a0 / (2 - a0), k2 = b0 / (2 - b0);
  const kr = (e ** 4) * (b0 - a0) / ((2 - e * e) * (2 * e * e - (2 - e * e) * (b0 - a0)));
  return { k1, k2, kr };
}

const D2R = Math.PI / 180;

export class Airship {
  constructor(def, terrain, wind) {
    this.def = def; this.terrain = terrain; this.wind = wind;
    this.a = def.length / 2; this.b = def.diameter / 2;
    this.lamb = lambCoefficients(def.fineness);
    // envelope shell inertia per kg, by sampling the surface (area weighted)
    let Ix = 0, It = 0, A = 0;
    for (let i = 0; i < 80; i++) {
      const x = -this.a + (i + 0.5) * (2 * this.a / 80);
      const r = this.b * Math.sqrt(Math.max(0, 1 - (x / this.a) ** 2));
      const drdx = -this.b * this.b * x / (this.a * this.a * Math.max(r, 1e-3));
      const dA = 2 * Math.PI * r * Math.sqrt(1 + drdx * drdx);
      Ix += dA * r * r; It += dA * (x * x + r * r / 2); A += dA;
    }
    this.shellIx = Ix / A; this.shellIt = It / A;
    // hull slices for cross-flow drag
    this.slices = [];
    const N = 10, dx = 2 * this.a / N;
    for (let i = 0; i < N; i++) {
      const x = -this.a + (i + 0.5) * dx;
      this.slices.push({ x, r: this.b * Math.sqrt(1 - (x / this.a) ** 2), dx });
    }
    // aft body slices carry the viscous normal force; weight them so their centre is near hullLinearX
    this.aftX = -0.15 * this.a;
    this.aftArea = this.slices.filter((s) => s.x < this.aftX).reduce((t, s) => t + s.r * s.dx, 0);
    const f = def.fins;
    this.finList = [
      { r: [f.x, f.radius, 0], n: [0, 0, 1], kind: 'rudder' },
      { r: [f.x, -f.radius, 0], n: [0, 0, 1], kind: 'rudder' },
      { r: [f.x, 0, f.radius], n: [0, 1, 0], kind: 'elevator' },
      { r: [f.x, 0, -f.radius], n: [0, 1, 0], kind: 'elevator' },
    ];
    this._contactPoints();
    this.panelNormals = [];
    for (let k = 0; k < 6; k++) {
      const phi = (-def.power.panelArc + k * (2 * def.power.panelArc / 5)) * D2R;
      this.panelNormals.push([0, Math.cos(phi), Math.sin(phi)]);
    }
    this.events = [];
  }

  _contactPoints() {
    const d = this.def, g = d.gondolaPos, pr = d.props;
    const pts = [];
    pts.push({ r: [g[0], g[1] - d.wheelBelowGondola, 0], kind: 'wheel', k: 9000, c: 2200 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      pts.push({ r: [g[0] + 0.95 * sx, g[1] - 0.85, 0.45 * sz], kind: 'skid', k: 9000, c: 2000 });
    for (const s of [-1, 1]) pts.push({ r: [g[0], pr.y - pr.diameter / 2, s * pr.z], kind: 'prop', k: 6000, c: 1500 });
    for (const s of [-1, 1]) pts.push({ r: [g[0], pr.y, s * (pr.z + pr.diameter / 2)], kind: 'prop', k: 6000, c: 1500 });
    for (const xf of [-0.92, -0.65, -0.3, 0.05, 0.4, 0.7, 0.93]) {
      const x = xf * this.a, r = this.b * Math.sqrt(1 - xf * xf);
      for (let k = 0; k < 8; k++) {
        const t = k / 8 * 2 * Math.PI;
        pts.push({ r: [x, r * Math.cos(t), r * Math.sin(t)], kind: 'envelope', k: 2600, c: 900 });
      }
    }
    pts.push({ r: [this.a, 0, 0], kind: 'envelope', k: 2600, c: 900 });
    const f = d.fins, tip = f.radius + 0.62;
    for (const [y, z] of [[tip, 0], [-tip, 0], [0, tip], [0, -tip]]) pts.push({ r: [f.x - 0.35, y, z], kind: 'fin', k: 3000, c: 900 });
    this.contacts = pts;
  }

  // ---------------------------------------------------------------- setup
  reset(opt) {
    const d = this.def, T = this.terrain;
    this.hour = opt.hour;
    this.time = opt.time || 0;
    this.moored = opt.mode === 'mast';
    this.mast = opt.mast;
    const heading = (opt.heading ?? 0) * D2R;
    this.q = qFromAxisAngle([0, 1, 0], Math.PI / 2 - heading);
    const fwd = qRotate(this.q, [1, 0, 0]);
    const rideH = -d.gondolaPos[1] + d.wheelBelowGondola;
    let pos;
    if (this.moored) {
      const mx = opt.mast.x, mz = opt.mast.z;
      const gy = T.height(mx, mz);
      this.mastTop = [mx, gy + rideH, mz];
      pos = [mx - fwd[0] * this.a, gy + rideH, mz - fwd[2] * this.a];
    } else {
      pos = [opt.x, T.surface(opt.x, opt.z) + (opt.agl || 150), opt.z];
    }
    this.pos = pos;
    this.nu = [0, 0, 0, 0, 0, 0];
    if (!this.moored) {
      const sp = (opt.speedKmh ?? 15) / 3.6;
      this.nu[0] = sp;
    }

    // controls state (actual, after servo/actuator lag)
    this.elev = 0; this.rud = 0; this.tilt = 0; this.thr = [0, 0];
    this.elevTrim = 0; this.ballonetSplit = 0.5; this.pilotShift = 0;
    this.ballast = d.waterBallast;
    this.pedalLevel = 0; this.stamina = 1;
    this.soc = d.power.batteryWh * d.power.usable;
    this.ventedKg = 0; this.ventedAutoKg = 0; this.dumpedKg = 0;

    // gas: fill to the study's takeoff gas fraction at the current height, start at its sun-driven superheat
    const h = pos[1];
    const p = pressure(h), Ta = airTempK(h, this.hour);
    const env = opt.env || { sunEl: 40, dni: 800, dhi: 100, shade: 1 };
    this.Tg = Ta + this._superheatEq(env, 0);
    // filled to the study's mark (full at 300 m above the field with 10 K superheat), corrected for today's superheat
    const Vg = d.takeoffGasFraction * d.volume * (this.Tg / Ta) * (this.moored ? 1 : pressure(T.height(this.mast.x, this.mast.z) + rideH) / p);
    const Vgas = Math.min(Vg, d.volume);
    this.mH2 = d.purity * p * Vgas / (R_H2 * this.Tg);
    this.mAc = (1 - d.purity) * p * Vgas / (R_AIR * this.Tg);
    this.pPrev = p;

    // weigh off: set the useful load so the ship is `heaviness` kg heavy
    this.useful = 0;
    const mp = this._massProps(p, Ta);
    const rho = p / (R_AIR * Ta);
    const target = (opt.heaviness ?? 2);
    this.useful = Math.max(0, target + rho * mp.Vdisp - mp.m);
    this.weighOffShort = Math.max(0, -(target + rho * mp.Vdisp - mp.m));
    this.events.length = 0;
    this.state = {};
    this.contactInfo = {};
  }

  _superheatEq(env, airspeed) {
    const el = env.sunEl;
    if (el <= 0) return -1.0;
    const s = Math.sin(el * D2R);
    const I = env.dni * (0.6 * s + 0.4 * Math.cos(el * D2R)) + env.dhi;
    const ref = clearSky(68.2), sr = Math.sin(68.2 * D2R);
    const Iref = ref.dni * (0.6 * sr + 0.4 * Math.cos(68.2 * D2R)) + ref.dhi;
    return this.def.superheatNoon * (I * env.shade / Iref) / (1 + airspeed / 5) - 0.6;
  }

  // Mass items with positions (body axes), total mass, CG, inertia about O, displaced volume
  _massProps(p, Ta) {
    const d = this.def, g = d.gondolaPos;
    const items = [];
    let shellM = 0;
    for (const it of d.masses) {
      if (it.shell) { shellM += it.m; continue; }
      const m = it.id === 'useful' ? this.useful : it.m;
      items.push([m, it.gondola ? [g[0], g[1], 0] : it.at]);
    }
    items.push([d.pilotMass, [g[0] + this.pilotShift * d.pilotShiftMax, g[1] + 0.55, 0]]);
    items.push([this.ballast, [g[0] - 0.4, g[1] - 0.45, 0]]);
    // gas and ballonet air
    const Rm = this.mH2 * R_H2 + this.mAc * R_AIR;
    let Vgas = Rm * this.Tg / p;
    let Vb = d.volume - Vgas;
    const VbMax = d.ballonetMaxFraction * d.volume;
    const soft = Vb > VbMax ? (Vb - VbMax) / d.volume : 0;
    const VbEff = Math.min(Math.max(Vb, 0), VbMax);
    const rhoA = p / (R_AIR * Ta);
    const mB = rhoA * VbEff;
    const mGas = this.mH2 + this.mAc;
    items.push([mGas, [0, VbEff > 0 ? 0.25 * VbEff / VbMax : 0, 0]]);
    const bf = this.ballonetSplit;
    items.push([mB * bf, d.ballonets.fore]);
    items.push([mB * (1 - bf), d.ballonets.aft]);

    let m = shellM, cg = [0, 0, 0];
    const I = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    I[0][0] += shellM * this.shellIx; I[1][1] += shellM * this.shellIt; I[2][2] += shellM * this.shellIt;
    // gas as a solid spheroid
    I[0][0] += mGas * 0.4 * this.b * this.b; I[1][1] += mGas * (this.a ** 2 + this.b ** 2) / 5; I[2][2] += mGas * (this.a ** 2 + this.b ** 2) / 5;
    for (const [mi, r] of items) {
      m += mi; cg = add(cg, mul(r, mi));
      if (mi === mGas) continue;
      const [x, y, z] = r;
      I[0][0] += mi * (y * y + z * z); I[1][1] += mi * (x * x + z * z); I[2][2] += mi * (x * x + y * y);
      I[0][1] -= mi * x * y; I[0][2] -= mi * x * z; I[1][2] -= mi * y * z;
    }
    I[1][0] = I[0][1]; I[2][0] = I[0][2]; I[2][1] = I[1][2];
    cg = mul(cg, 1 / m);
    return { m, cg, I, items, Vgas, Vb, VbMax, soft, Vdisp: Vgas + VbEff, mGas, mB };
  }

  _windBody(rBody, time) {
    const pw = add(this.pos, qRotate(this.q, rBody));
    return qRotateInv(this.q, this.wind.at(pw[0], pw[1], pw[2], time));
  }

  // ---------------------------------------------------------------- step
  step(dt, ctrl, env) {
    const d = this.def, P = d.power, pr = d.props;
    this.time += dt;
    this.hour = env.hour;
    const h = this.pos[1];
    const p = pressure(h), Ta = airTempK(h, this.hour);
    const rho = p / (R_AIR * Ta);
    const nu1 = this.nu.slice(0, 3), nu2 = this.nu.slice(3, 6);
    const st = this.state;
    const events = this.events;

    // ---- actuators (servo and pilot rates)
    const fm = d.fins.maxDeflect;
    const toward = (cur, tgt, rate) => cur + clamp(tgt - cur, -rate * dt, rate * dt);
    this.elevTrim = clamp(this.elevTrim + (ctrl.trimRate || 0) * 0.25 * dt, -1, 1);
    this.elev = toward(this.elev, clamp(ctrl.elevator + this.elevTrim, -1, 1) * fm, d.fins.servoRate);
    this.rud = toward(this.rud, ctrl.rudder * fm, d.fins.servoRate);
    this.tilt = toward(this.tilt, clamp(ctrl.tilt, pr.tiltMin, pr.tiltMax), pr.tiltRate);
    const thrCmd = [clamp(ctrl.throttle - ctrl.diff * 0.6, -1, 1), clamp(ctrl.throttle + ctrl.diff * 0.6, -1, 1)]; // [left, right]
    for (let i = 0; i < 2; i++) this.thr[i] = toward(this.thr[i], thrCmd[i], 2.5);
    this.ballonetSplit = clamp(this.ballonetSplit + (ctrl.ballonetRate || 0) * 0.08 * dt, 0.1, 0.9);
    this.pilotShift = clamp(this.pilotShift + (ctrl.shiftRate || 0) * 0.8 * dt, -1, 1);
    this.pedalLevel = ctrl.pedalLevel | 0;

    // ---- gas
    const airspeedPrev = st.airspeed || 0;
    const shEq = this._superheatEq(env, airspeedPrev);
    const tau = d.superheatTau / (1 + airspeedPrev / 4);
    this.Tg += this.Tg * (GAMMA_H2 - 1) / GAMMA_H2 * (p - this.pPrev) / p; // adiabatic
    this.Tg += (Ta + shEq - this.Tg) * (dt / tau);
    this.pPrev = p;
    let Rm = this.mH2 * R_H2 + this.mAc * R_AIR;
    let Vgas = Rm * this.Tg / p;
    st.pressureHeight = false;
    if (Vgas > d.volume) { // automatic valve: gas expands past full
      const f = d.volume / Vgas;
      const lost = (this.mH2 + this.mAc) * (1 - f);
      this.mH2 *= f; this.mAc *= f; this.ventedAutoKg += lost;
      st.pressureHeight = true;
    }
    st.venting = false;
    if (ctrl.vent && this.mH2 > 0.5) {
      const f = Math.max(0, 1 - d.gasValveRate * dt / Math.min(Vgas, d.volume));
      this.ventedKg += (this.mH2 + this.mAc) * (1 - f);
      this.mH2 *= f; this.mAc *= f; st.venting = true;
    }
    st.dumping = false;
    if (ctrl.dump && this.ballast > 0) {
      const dm = Math.min(this.ballast, d.ballastDumpRate * dt);
      this.ballast -= dm; this.dumpedKg += dm; st.dumping = true;
    }

    const mp = this._massProps(p, Ta);
    const softness = clamp(mp.soft / 0.05, 0, 1); // envelope losing shape
    const m = mp.m, rg = mp.cg;

    // ---- winds at nose, centre, tail and gondola (body axes)
    const t = this.time;
    const wN = this._windBody([this.a, 0, 0], t), wC = this._windBody([0, 0, 0], t), wT = this._windBody([-this.a, 0, 0], t);
    const wG = this._windBody(d.gondolaPos, t);
    const windAtX = (x) => x >= 0 ? add(mul(wC, 1 - x / this.a), mul(wN, x / this.a)) : add(mul(wC, 1 + x / this.a), mul(wT, -x / this.a));
    const velAt = (r) => add(nu1, cross(nu2, r));     // inertial velocity of a body point, body axes
    const relAt = (r, w) => sub(velAt(r), w);          // velocity relative to the air

    let F = [0, 0, 0], Mo = [0, 0, 0];
    const dbg = this.debug ? (this.dbgM = {}) : null;
    let src = '';
    const apply = (f, r) => { F = add(F, f); const m = cross(r, f); Mo = add(Mo, m); if (dbg) dbg[src] = add(dbg[src] || [0, 0, 0], m); };

    src = 'gravity';
    // gravity and buoyancy
    const gB = qRotateInv(this.q, [0, -G, 0]);
    apply(mul(gB, m), rg);
    const fb = qRotateInv(this.q, [0, rho * G * mp.Vdisp, 0]);
    apply(fb, [0, 0, 0]);

    src = 'axial';
    // axial drag (study CDV)
    const S = Math.pow(d.volume, 2 / 3);
    const vc = relAt([0, 0, 0], wC);
    const cdv = d.cdv * (1 + 1.5 * softness);
    apply([-0.5 * rho * cdv * S * Math.abs(vc[0]) * vc[0], 0, 0], [0, 0, 0]);
    src = 'hull';
    // hull slices: viscous normal force (linear in cross-flow, on the aft body where the flow
    // separates) and cross-flow drag (quadratic), each slice in its own local wind
    const linK = 0.5 * rho * S * d.hullLinearCN * Math.abs(vc[0]) / this.aftArea;
    for (const s of this.slices) {
      const r = [s.x, 0, 0];
      const v = relAt(r, windAtX(s.x));
      const vp = Math.hypot(v[1], v[2]);
      const k = -0.5 * rho * d.crossflowCd * 2 * s.r * s.dx * vp - (s.x < this.aftX ? linK * s.r * s.dx : 0);
      apply([0, k * v[1], k * v[2]], r);
    }
    src = 'fins';
    // fins
    const fins = d.fins;
    st.finAlpha = [];
    for (const fn of this.finList) {
      const v = relAt(fn.r, windAtX(fn.r[0]));
      const an = -dot(v, fn.n), ac = -v[0];
      const q = 0.5 * rho * (an * an + ac * ac);
      const al = Math.atan2(an, Math.abs(ac) + 1e-6);
      const defl = (fn.kind === 'elevator' ? -this.elev : -this.rud) * D2R;
      const sa = Math.sin(al), ca = Math.cos(al);
      let CN = fins.clAlpha * sa * ca + 1.1 * sa * Math.abs(sa);
      CN += fins.clAlpha * fins.flapTau * defl * ca * ca * Math.sign(v[0] || 1); // flap works the other way in reverse flow
      const eff = 1 - 0.6 * softness;
      if (dbg) (dbg.finDetail = dbg.finDetail || []).push({ kind: fn.kind, v: v.map((x) => +x.toFixed(2)), an: +an.toFixed(2), ac: +ac.toFixed(2), al: +(al / D2R).toFixed(1), defl: +(defl / D2R).toFixed(0), CN: +CN.toFixed(2), F: +(q * fins.area * CN * eff).toFixed(1) });
      apply(mul(fn.n, q * fins.area * CN * eff), fn.r);
      st.finAlpha.push(al / D2R);
    }
    src = 'gondola';
    // gondola drag (lateral and vertical)
    const vg = relAt(d.gondolaPos, wG);
    const vgp = Math.hypot(vg[1], vg[2]);
    apply([0, -0.5 * rho * d.gondolaCdA * vgp * vg[1], -0.5 * rho * d.gondolaCdA * vgp * vg[2]], d.gondolaPos);

    // ---- power and props
    const sunW = env.sunVec;
    let solarW = 0;
    if (env.sunEl > -2) {
      for (const n of this.panelNormals) {
        const nw = qRotate(this.q, n);
        const I = env.dni * env.shade * Math.max(0, dot(nw, sunW)) + env.dhi * (0.35 + 0.65 * env.shade) * (1 + nw[1]) / 2;
        solarW += (P.solarArea / 6) * I / 1000 * P.solarWPerM2 * P.solarDerate;
      }
    }
    // pedalling and stamina
    let crank = P.pedalLevels[this.pedalLevel] || 0;
    if (this.stamina <= 0.02 && crank > 75) crank = 75;
    if (crank > 100) this.stamina -= (crank - 100) / 50 * dt / 300;
    else if (crank < 80) this.stamina += dt / 600;
    this.stamina = clamp(this.stamina, 0, 1);
    const pedalW = crank * P.pedalEta;

    src = 'props';
    const A = Math.PI * pr.diameter ** 2 / 4;
    const dirB = [Math.cos(this.tilt * D2R), Math.sin(this.tilt * D2R), 0];
    const wantW = this.thr.map((x) => (x >= 0 ? x : -x * pr.reverseFrac) * pr.maxElecW);
    const supplyW = solarW + pedalW;
    const available = (this.soc > 0 ? P.maxDischargeW : 0) + supplyW - P.hotelW;
    const scale = clamp(available / Math.max(1, wantW[0] + wantW[1]), 0, 1);
    st.props = [];
    let motorW = 0;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const r = [d.gondolaPos[0], pr.y, side * pr.z];
      const Pe = wantW[i] * scale;
      motorW += Pe;
      const Ps = Pe * pr.etaMotor;
      const v = relAt(r, wG);
      const Va = Math.max(0, dot(v, dirB) * (this.thr[i] >= 0 ? 1 : -1));
      const fig = this.thr[i] >= 0 ? pr.staticFoM + (pr.propFig - pr.staticFoM) * Math.min(1, Va / 4) : 0.5;
      const Pid = fig * Ps;
      // solve Pid = T (Va + vi),  vi = -Va/2 + sqrt(Va^2/4 + T/(2 rho A))
      let lo = 0, hi = Math.pow(Pid * Math.sqrt(2 * rho * A), 2 / 3) * 1.01 + 1e-6;
      for (let it = 0; it < 28; it++) {
        const T = (lo + hi) / 2;
        const vi = -Va / 2 + Math.sqrt(Va * Va / 4 + T / (2 * rho * A));
        if (T * (Va + vi) > Pid) hi = T; else lo = T;
      }
      const T = lo * (this.thr[i] >= 0 ? 1 : -1);
      apply(mul(dirB, T), r);
      const rpm = pr.rpmAtMax * Math.cbrt(Ps / (pr.maxElecW * pr.etaMotor)) * (this.thr[i] >= 0 ? 1 : -1);
      st.props.push({ thrust: T, elecW: Pe, rpm, throttle: this.thr[i] });
    }
    // battery
    let net = solarW + pedalW - motorW - P.hotelW;
    let curtail = 0;
    const socMax = P.batteryWh * P.usable;
    if (net > 0) {
      const charge = Math.min(net, P.maxChargeW, (socMax - this.soc) * 3600 / dt);
      curtail = net - charge; net = charge;
    }
    this.soc = clamp(this.soc + net * dt / 3600, 0, socMax);

    src = 'contacts';
    // ---- contacts
    let groundContact = 0;
    st.onGround = false; st.contactKinds = {};
    const nearTrees = this.terrain.treesNear(this.pos[0], this.pos[2], this.a + 6);
    for (const c of this.contacts) {
      const pw = add(this.pos, qRotate(this.q, c.r));
      const surf = this.terrain.surface(pw[0], pw[2]);
      const vw = qRotate(this.q, velAt(c.r));
      const pen = surf - pw[1];
      if (pen > 0) {
        const water = this.terrain.height(pw[0], pw[2]) < surf - 0.05;
        const Fn = Math.max(0, c.k * pen - c.c * vw[1]);
        let fw = [0, Fn, 0];
        // friction
        const vt = [vw[0], 0, vw[2]];
        const vtl = Math.hypot(vt[0], vt[2]);
        if (vtl > 1e-3) {
          if (c.kind === 'wheel' && !water) {
            const fx = qRotate(this.q, [1, 0, 0]); const fl = Math.hypot(fx[0], fx[2]) || 1;
            const ax = [fx[0] / fl, 0, fx[2] / fl];
            const vRoll = dot(vt, ax);
            const vLat = sub(vt, mul(ax, vRoll));
            const fr = add(mul(ax, -0.04 * Fn * Math.tanh(vRoll / 0.3)), mul(vLat, -0.7 * Fn / Math.max(len(vLat), 0.25)));
            fw = add(fw, fr);
          } else {
            const mu = water ? 0.15 : c.kind === 'envelope' ? 0.5 : 0.6;
            fw = add(fw, mul(vt, -mu * Fn / Math.max(vtl, 0.3)));
          }
        }
        apply(qRotateInv(this.q, fw), c.r);
        groundContact += Fn;
        st.contactKinds[water ? 'water' : c.kind] = (st.contactKinds[water ? 'water' : c.kind] || 0) + Fn;
        if (c.kind === 'wheel' || c.kind === 'skid') st.onGround = true;
      }
      // trees
      for (const tr of nearTrees) {
        const hy = pw[1] - tr.y;
        if (hy < 0 || hy > tr.h) continue;
        let cr;
        if (tr.conifer) cr = tr.r * 1.1 * Math.min(1, (tr.h - hy) / (tr.h * 0.8));
        else { const u = (hy - tr.h * 0.62) / (tr.h * 0.42); cr = Math.abs(u) < 1 ? tr.r * Math.sqrt(1 - u * u) : 0.2; }
        const dx = pw[0] - tr.x, dz = pw[2] - tr.z;
        const dd = Math.hypot(dx, dz);
        if (dd < cr) {
          const pen2 = cr - dd;
          const nx = dd > 1e-3 ? dx / dd : 1, nz = dd > 1e-3 ? dz / dd : 0;
          const vw = qRotate(this.q, velAt(c.r));
          const fn = 1400 * pen2;
          const fw = [nx * fn - 500 * vw[0], -250 * vw[1], nz * fn - 500 * vw[2]];
          apply(qRotateInv(this.q, fw), c.r);
          st.contactKinds.tree = (st.contactKinds.tree || 0) + fn;
        }
      }
    }

    // mooring mast: nose cone held at the mast head, free to swing
    if (this.moored) {
      const nose = [this.a, 0, 0];
      const pw = add(this.pos, qRotate(this.q, nose));
      const vw = qRotate(this.q, velAt(nose));
      const e = sub(pw, this.mastTop);
      const fw = sub(mul(e, -30000), mul(vw, 5000));
      apply(qRotateInv(this.q, fw), nose);
      st.mastLoad = len(fw);
    }

    // ---- equations of motion (Fossen form, about O with CG offset)
    const k1 = this.lamb.k1, k2 = this.lamb.k2, kr = this.lamb.kr;
    const mDisp = rho * d.volume;
    const Aa = [k1 * mDisp, k2 * mDisp, k2 * mDisp];
    const Idisp = mDisp * (this.a ** 2 + this.b ** 2) / 5;
    const Bb = [0, kr * Idisp, kr * Idisp];
    const I = mp.I;
    const Mm = [
      [m + Aa[0], 0, 0, 0, m * rg[2], -m * rg[1]],
      [0, m + Aa[1], 0, -m * rg[2], 0, m * rg[0]],
      [0, 0, m + Aa[2], m * rg[1], -m * rg[0], 0],
      [0, -m * rg[2], m * rg[1], I[0][0] + Bb[0], I[0][1], I[0][2]],
      [m * rg[2], 0, -m * rg[0], I[1][0], I[1][1] + Bb[1], I[1][2]],
      [-m * rg[1], m * rg[0], 0, I[2][0], I[2][1], I[2][2] + Bb[2]],
    ];
    // rigid-body Coriolis/centripetal
    const Fc = mul(add(cross(nu2, nu1), cross(nu2, cross(nu2, rg))), m);
    const Iw = [dot(I[0], nu2), dot(I[1], nu2), dot(I[2], nu2)];
    const Mc = add(cross(nu2, Iw), mul(cross(rg, cross(nu2, nu1)), m));
    // added-mass Coriolis (relative to the air at the centroid) -> Munk moment
    const nr = sub(nu1, wC);
    const An = [Aa[0] * nr[0], Aa[1] * nr[1], Aa[2] * nr[2]];
    const Bw = [Bb[0] * nu2[0], Bb[1] * nu2[1], Bb[2] * nu2[2]];
    const Fa = cross(nu2, An);
    // viscous separation on the aft body cancels part of the potential-flow Munk moment (EST factor)
    const Ma = add(mul(cross(nr, An), d.munkFactor), cross(nu2, Bw));
    if (dbg) { dbg.munk = mul(cross(nr, An), -d.munkFactor); dbg.coriolisRB = mul(Mc, -1); dbg.addedRot = mul(cross(nu2, Bw), -1); }
    const tau6 = [F[0] - Fc[0] - Fa[0], F[1] - Fc[1] - Fa[1], F[2] - Fc[2] - Fa[2],
      Mo[0] - Mc[0] - Ma[0], Mo[1] - Mc[1] - Ma[1], Mo[2] - Mc[2] - Ma[2]];
    const acc = solve6(Mm, tau6);
    for (let i = 0; i < 6; i++) this.nu[i] += acc[i] * dt;
    // gentle numerical damping of very small rotation jitter on the ground
    if (st.onGround && groundContact > 50) for (let i = 3; i < 6; i++) this.nu[i] *= (1 - 0.5 * dt);
    const vW = qRotate(this.q, this.nu.slice(0, 3));
    this.pos = add(this.pos, mul(vW, dt));
    const w = this.nu.slice(3, 6);
    this.q = qNorm(add4(this.q, mul4(qMul(this.q, [0, w[0], w[1], w[2]]), 0.5 * dt)));

    // ---- outputs
    const fwdW = qRotate(this.q, [1, 0, 0]), upW = qRotate(this.q, [0, 1, 0]);
    const windW = qRotate(this.q, wC);
    const relW = sub(vW, windW);
    st.airspeed = len(sub(nu1, wC));
    st.airspeedFwd = nu1[0] - wC[0];
    st.groundSpeed = Math.hypot(vW[0], vW[2]);
    st.vario = vW[1];
    st.heading = (Math.atan2(fwdW[0], -fwdW[2]) / D2R + 360) % 360;
    st.track = (Math.atan2(vW[0], -vW[2]) / D2R + 360) % 360;
    st.pitch = Math.asin(clamp(fwdW[1], -1, 1)) / D2R;
    const rightW = cross(fwdW, upW);
    st.roll = Math.atan2(-rightW[1], upW[1]) / D2R;
    st.alt = this.pos[1];
    st.ground = this.terrain.surface(this.pos[0], this.pos[2]);
    st.agl = this.pos[1] - st.ground + d.gondolaPos[1] - d.wheelBelowGondola;
    st.wind = windW; st.windSpeed = Math.hypot(windW[0], windW[2]);
    st.windFrom = (Math.atan2(-windW[0], windW[2]) / D2R + 360) % 360;
    st.relWind = relW;
    st.heaviness = m - rho * mp.Vdisp;
    st.superheat = this.Tg - Ta;
    st.Ta = Ta - 273.15;
    st.Vgas = mp.Vgas; st.ballonetFrac = Math.max(0, mp.Vb) / d.volume; st.ballonetMaxFrac = d.ballonetMaxFraction;
    st.soft = softness;
    st.gasFill = mp.Vgas / d.volume;
    st.mH2 = this.mH2;
    st.solarW = solarW; st.pedalW = pedalW; st.crankW = crank; st.motorW = motorW; st.netW = solarW + pedalW - motorW - P.hotelW;
    st.curtailW = curtail; st.socFrac = this.soc / socMax; st.socWh = this.soc;
    st.mass = m; st.cg = rg; st.rho = rho;
    st.groundLoad = groundContact;
    // events for messages and sounds
    if (st.contactKinds.envelope > 400 && !this._envHit) events.push({ type: 'envelope' });
    this._envHit = st.contactKinds.envelope > 200;
    if (st.contactKinds.tree > 200 && !this._treeHit) events.push({ type: 'tree' });
    this._treeHit = st.contactKinds.tree > 100;
    if (st.contactKinds.prop > 200 && !this._propHit) events.push({ type: 'prop' });
    this._propHit = st.contactKinds.prop > 100;
    if (st.contactKinds.water > 100 && !this._waterHit) events.push({ type: 'water' });
    this._waterHit = st.contactKinds.water > 50;
    if (st.contactKinds.wheel > 0 && !this._wheelDown) events.push({ type: 'touchdown', vs: vW[1] });
    this._wheelDown = (st.contactKinds.wheel || 0) > 0;
    if (st.pressureHeight && !this._ph) events.push({ type: 'pressureHeight' });
    this._ph = st.pressureHeight;
    if (softness > 0.05 && !this._soft) events.push({ type: 'soft' });
    this._soft = softness > 0.02;
    if (this.soc <= 0 && !this._empty) events.push({ type: 'battery' });
    this._empty = this.soc <= 0;
    return st;
  }

  release() {
    if (this.moored) { this.moored = false; this.events.push({ type: 'released' }); }
  }
}

function add4(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]]; }
function mul4(a, s) { return [a[0] * s, a[1] * s, a[2] * s, a[3] * s]; }
