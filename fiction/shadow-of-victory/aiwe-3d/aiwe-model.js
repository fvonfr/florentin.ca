/* Aiwë 3D model, built from worldbuilding/aiwe-spec.md.
   Units: metres. y is up, x points toward the nose, z is lateral.
   Ground at y = 0; the keel rests on wooden blocks.
   build(THREE, opts) -> THREE.Group. opts: { ketil: bool, mats: {...}, figures: bool } */
(function (root) {
  'use strict';
  const R = 4.6, NOSE = 11.55, TAIL = 21.45, ZC = 10.35;
  const KEEL = 0.30, FLOOR = 0.55, HULL = 11.0;

  function makeProfile(band) {
    const L = NOSE + band + TAIL;
    const r = s => {
      if (s <= 0 || s >= L) return 0;
      if (s <= NOSE) return R * Math.sqrt(Math.max(0, 1 - ((NOSE - s) / NOSE) ** 2));
      if (s <= NOSE + band) return R;
      const t = (s - NOSE - band) / TAIL;
      return R * Math.pow(Math.max(0, 1 - t * t), 0.9);
    };
    let v = 0, m = 0; const n = 2000;
    for (let i = 0; i < n; i++) { const s = (i + 0.5) / n * L, a = r(s) ** 2; v += a; m += a * s; }
    return { L, r, CB: m / v, band };
  }

  // hull lines, u = 0 at the bow, 11 at the stern
  const halfB = u => {
    const pts = [[0, 0], [0.6, 0.38], [1.5, 0.58], [3, 0.65], [9, 0.65], [11, 0.45]];
    for (let i = 1; i < pts.length; i++) if (u <= pts[i][0]) {
      const [a, b] = [pts[i - 1], pts[i]], t = (u - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * (i === 1 ? Math.sqrt(t) : t);
    }
    return 0.45;
  };
  const keelY = u => KEEL + (u < 0.9 ? 0.55 * ((0.9 - u) / 0.9) ** 2 : 0) + (u > 10.4 ? 0.25 * ((u - 10.4) / 0.6) ** 2 : 0);
  const gunY = u => 1.10 + (u < 1.5 ? 0.3 * ((1.5 - u) / 1.5) ** 2 : 0);

  function build(THREE, opts) {
    const o = Object.assign({ ketil: true, figures: true }, opts || {});
    const M = o.mats;
    const P = makeProfile(o.ketil ? 3.0 : 0.0);
    const XN = P.CB;                    // nose x so that the centre of lift sits at x = 0
    const X = s => XN - s;              // envelope station -> world x
    const XH = 5.5;                     // hull bow at x = +5.5
    const HX = u => XH - u;             // hull station -> world x
    const G = new THREE.Group(); G.name = 'Aiwe';
    const add = (mesh, part, name) => { mesh.userData.part = part || 'ship'; if (name) mesh.name = name; mesh.castShadow = true; mesh.receiveShadow = true; G.add(mesh); return mesh; };
    const tube = (a, b, rad, mat, part, name) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 8, 1), mat);
      m.position.copy(A).add(B).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return add(m, part, name);
    };
    const box = (w, h, d, x, y, z, mat, part, name) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return add(m, part, name);
    };

    // ---------- envelope ----------
    function envMesh(s0, s1, n, mat, name) {
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, s = s0 + (s1 - s0) * t;
        pts.push(new THREE.Vector2(Math.max(P.r(s), 1e-4), X(s)));
      }
      const g = new THREE.LatheGeometry(pts, 96);
      g.rotateZ(-Math.PI / 2);          // lathe axis y -> world x; radius stays radial
      const m = new THREE.Mesh(g, mat); m.position.y = ZC; m.material.side = THREE.DoubleSide;
      return add(m, 'ship', name);
    }
    if (P.band > 0) {
      envMesh(0, NOSE, 90, M.env, 'envelope_fore');
      envMesh(NOSE, NOSE + P.band, 6, M.band, 'ketil_band');
      envMesh(NOSE + P.band, P.L, 140, M.env, 'envelope_aft');
    } else {
      envMesh(0, NOSE, 90, M.env, 'envelope_fore');
      envMesh(NOSE, P.L, 140, M.env, 'envelope_aft');
    }

    // ---------- net, load band, battens, rip panel, valves ----------
    const surf = (s, phi, k) => { const rr = P.r(s) * (k || 1.004); return [X(s), ZC + rr * Math.sin(phi), rr * Math.cos(phi)]; };
    const netPos = [];
    const deg = Math.PI / 180;
    for (let a = -50; a <= 230; a += 20) {
      const phi = a * deg;
      for (let s = 0.6; s < P.L - 1.0; s += 0.4) { netPos.push(...surf(s, phi), ...surf(s + 0.4, phi)); }
    }
    for (let s = 1.5; s < P.L - 2; s += 2.1) {
      for (let a = -50; a < 230; a += 5) { netPos.push(...surf(s, a * deg), ...surf(s, (a + 5) * deg)); }
    }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(netPos, 3));
    const net = new THREE.LineSegments(ng, M.line); net.userData.part = 'net'; net.name = 'net'; G.add(net);
    // load band (catenary curtain) both flanks
    for (const phi of [-50 * deg, 230 * deg]) {
      const pts = []; for (let s = 1; s < P.L - 2; s += 0.5) pts.push(new THREE.Vector3(...surf(s, phi, 1.01)));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 0.05, 6), M.wood), 'ship', 'load_band');
    }
    // nose battens
    for (let a = 0; a < 360; a += 30) {
      const pts = []; for (let s = 0.15; s <= 2.6; s += 0.25) pts.push(new THREE.Vector3(...surf(s, a * deg, 1.006)));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.035, 5), M.wood), 'ship', 'nose_batten');
    }
    // rip panel along the crown, red
    { const pts = []; const s0 = NOSE + P.band + 0.5; for (let s = s0; s <= s0 + 8; s += 0.5) pts.push(new THREE.Vector3(...surf(s, 90 * deg, 1.006)));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.07, 6), M.red), 'ship', 'rip_panel'); }
    // valves
    const valve = (s, phi, name) => {
      const p = surf(s, phi, 1.0), m = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.14, 16), M.metal);
      m.position.set(...p); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, Math.sin(phi), Math.cos(phi))); add(m, 'ship', name);
    };
    valve(P.CB + 1.0, 90 * deg, 'manoeuvring_valve');
    valve(8.5, -60 * deg, 'auto_valve'); valve(P.L - 10.5, -60 * deg, 'auto_valve');
    valve(8.5, 240 * deg, 'auto_valve'); valve(P.L - 10.5, 240 * deg, 'auto_valve');

    // ---------- fins and rudders (tail coordinates t = s - tail start + 14.45 offset as in the drawings) ----------
    const ts = NOSE + P.band;                // tail start
    const T = sd => ts + (sd - 14.55);       // convert a 36 m drawing station (band included) to this envelope
    const rT = sd => P.r(T(sd));
    const fin = (pts, mat, vertical, sign, name) => {
      const sh = new THREE.Shape(); pts.forEach(([sd, v0], i) => { const x = X(T(sd)), v = sign < 0 ? -v0 : v0; i ? sh.lineTo(x, v) : sh.moveTo(x, v); });
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.08, bevelEnabled: false }); g.translate(0, 0, -0.04);
      if (!vertical) g.rotateX(Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.position.y = ZC; return add(m, 'ship', name);
    };
    const up = [[29.0, rT(29.0)], [31.6, 5.85], [34.0, 5.85], [34.0, rT(34.0)], [31.5, rT(31.5)]];
    fin(up, M.fin, true, 1, 'upper_fin');
    fin([[34.0, 5.85], [36.5, 5.55], [36.7, 0.4], [34.0, rT(34.0)]], M.rudder, true, 1, 'upper_rudder');
    fin([[29.6, -rT(29.6)], [32.0, -rT(32.0) - 1.6], [34.0, -rT(34.0) - 1.6], [34.0, -rT(34.0)], [31.8, -rT(31.8)]], M.fin, true, 1, 'lower_fin');
    fin([[34.0, -rT(34.0) - 1.6], [36.4, -rT(34.0) - 1.4], [36.7, -0.3], [34.0, -rT(34.0)]], M.rudder, true, 1, 'lower_rudder');
    for (const sgn of [1, -1]) {
      fin([[29.0, rT(29.0)], [32.0, 5.6], [34.2, 5.6], [34.2, rT(34.2)], [31.5, rT(31.5)]], M.fin, false, sgn, 'horizontal_fin');
      fin([[34.2, 5.6], [36.4, 5.4], [36.6, 0.4], [34.2, rT(34.2)]], M.rudder, false, sgn, 'steering_plane');
    }

    // ---------- hull ----------
    {
      const NU = 66, NA = 18, pos = [], idx = [];
      for (let i = 0; i <= NU; i++) {
        const u = HULL * i / NU, b = halfB(u), k = keelY(u), g = gunY(u);
        for (let j = 0; j <= NA; j++) {
          const ph = -Math.PI / 2 + Math.PI * j / NA;
          pos.push(HX(u), k + (g - k) * (1 - Math.cos(ph)), b * Math.sin(ph));
        }
      }
      for (let i = 0; i < NU; i++) for (let j = 0; j < NA; j++) {
        const a = i * (NA + 1) + j, b2 = a + NA + 1; idx.push(a, b2, a + 1, b2, b2 + 1, a + 1);
      }
      // transom
      const base = pos.length / 3; const u = HULL, b = halfB(u), k = keelY(u), g = gunY(u);
      pos.push(HX(u), g, 0);
      for (let j = 0; j <= NA; j++) { const ph = -Math.PI / 2 + Math.PI * j / NA; pos.push(HX(u), k + (g - k) * (1 - Math.cos(ph)), b * Math.sin(ph)); }
      for (let j = 0; j < NA; j++) idx.push(base, base + 1 + j, base + 2 + j);
      const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hg.setIndex(idx); hg.computeVertexNormals();
      const hm = new THREE.Mesh(hg, M.wood); hm.material.side = THREE.DoubleSide; add(hm, 'ship', 'hull');
    }
    // floorboards
    { const sh = new THREE.Shape(); const pts = [];
      for (let u = 0.9; u <= 10.7; u += 0.35) pts.push([HX(u), halfB(u) - 0.1]);
      pts.forEach(([x, z], i) => i ? sh.lineTo(x, z) : sh.moveTo(x, z));
      for (let i = pts.length - 1; i >= 0; i--) sh.lineTo(pts[i][0], -pts[i][1]);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: false }); g.rotateX(Math.PI / 2); g.translate(0, FLOOR, 0);
      add(new THREE.Mesh(g, M.woodLight), 'ship', 'floorboards'); }
    // rails and gangways
    const railY = u => gunY(u) + 0.45;
    for (const sg of [1, -1]) {
      const rp = [];
      for (let i = 0; i <= 10; i++) { const u = 0.6 + i * 1.02, b = halfB(u) * sg; tube([HX(u), gunY(u), b], [HX(u), railY(u), b], 0.022, M.wood, 'ship', 'rail_post'); rp.push(new THREE.Vector3(HX(u), railY(u), b)); }
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rp), 60, 0.025, 6), M.wood), 'ship', 'rail');
      box(8.1, 0.04, 0.30, HX(5.55), gunY(5) - 0.2, sg * 0.80, M.woodLight, 'ship', 'gangway');
      const hr = [];
      for (let u = 1.5; u <= 9.61; u += 1.35) {
        tube([HX(u), gunY(u) - 0.2, sg * 0.65], [HX(u), gunY(u) - 0.45, sg * 0.66], 0.02, M.wood, 'ship', 'gangway_bracket');
        tube([HX(u), gunY(u) - 0.18, sg * 0.94], [HX(u), 1.75, sg * 0.94], 0.018, M.wood, 'ship', 'handrope_post');
        hr.push(new THREE.Vector3(HX(u), 1.75, sg * 0.94));
      }
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hr), 40, 0.012, 5), M.rope), 'ship', 'handrope');
      // sand sacks hung outboard
      for (let i = 0; i < 5; i++) box(0.34, 0.40, 0.24, HX(4.85 + i * 0.44 + 0.17), gunY(5) - 0.45, sg * 1.08, M.sand, 'ship', 'sand_sack');
    }
    tube([HX(10.8), railY(10.8), -halfB(10.8)], [HX(10.8), railY(10.8), halfB(10.8)], 0.025, M.wood, 'ship', 'stern_rail');
    // fittings
    box(0.55, 0.45, 0.6, HX(0.72), FLOOR + 0.25, 0, M.woodLight, 'ship', 'bow_locker');
    box(0.1, 0.9, 0.84, HX(1.17), FLOOR + 0.55, 0, M.woodLight, 'ship', 'instrument_board');
    tube([HX(1.45), FLOOR, 0], [HX(1.45), FLOOR + 0.85, 0], 0.04, M.metal, 'ship', 'wheel_pedestal');
    { const w = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.025, 8, 28), M.wood); w.rotation.y = Math.PI / 2; w.position.set(HX(1.5), FLOOR + 0.85, 0); add(w, 'ship', 'wheel'); }
    box(0.08, 0.5, 0.05, HX(1.7), FLOOR + 0.35, 0.35, M.metal, 'ship', 'planes_lever');
    box(0.08, 0.5, 0.05, HX(1.7), FLOOR + 0.35, -0.35, M.metal, 'ship', 'throttle_lever');
    box(0.3, 0.42, 1.04, HX(2.45), FLOOR + 0.21, 0, M.woodLight, 'ship', 'bench');
    box(1.2, 0.04, 0.56, HX(3.8), FLOOR + 0.75, 0, M.woodLight, 'ship', 'chart_table');
    tube([HX(3.8), FLOOR, 0], [HX(3.8), FLOOR + 0.74, 0], 0.04, M.wood, 'ship', 'table_leg');
    for (const sg of [1, -1]) box(1.6, 0.42, 0.24, HX(3.8), FLOOR + 0.21, sg * 0.42, M.woodLight, 'ship', 'bench');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) box(0.18, 0.36, 0.18, HX(8.34 + i * 0.22), FLOOR + 0.18, -0.12 + j * 0.24, M.metal, 'ship', 'oil_can');
    // engine: flat twin
    box(0.7, 0.45, 0.5, HX(9.9), FLOOR + 0.3, 0, M.metal, 'ship', 'engine_crankcase');
    for (const sg of [1, -1]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 14), M.metal); c.rotation.x = Math.PI / 2; c.position.set(HX(9.9), FLOOR + 0.35, sg * 0.4); add(c, 'ship', 'cylinder');
      for (let f = 0; f < 4; f++) { const fn = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 14), M.metal); fn.rotation.x = Math.PI / 2; fn.position.set(HX(9.9), FLOOR + 0.35, sg * (0.3 + f * 0.06)); add(fn, 'ship', 'cooling_fin'); }
    }
    box(0.25, 0.25, 0.36, HX(9.33), FLOOR + 0.8, 0, M.metal, 'ship', 'service_tank');
    tube([HX(10.3), FLOOR + 0.5, 0.25], [HX(10.9), 0.35, 0.3], 0.05, M.metal, 'ship', 'exhaust');
    // outriggers, chains, propellers
    const hubY = 1.75;
    for (const sg of [1, -1]) {
      tube([HX(10.6), gunY(10.6), sg * halfB(10.6)], [HX(11.2), hubY, sg * 1.75], 0.05, M.wood, 'ship', 'outrigger');
      tube([HX(9.6), gunY(9.6) - 0.1, sg * halfB(9.6)], [HX(11.2), hubY, sg * 1.75], 0.04, M.wood, 'ship', 'outrigger');
      tube([HX(9.9), FLOOR + 0.35, sg * 0.2], [HX(11.15), hubY, sg * 1.75], 0.025, M.metal, 'ship', 'chain');
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.3, 12), M.metal); hub.rotation.z = Math.PI / 2; hub.position.set(HX(11.2), hubY, sg * 1.75); add(hub, 'ship', 'prop_hub');
      for (const ang of [0, Math.PI]) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.08, 0.2), M.prop);
        blade.geometry.translate(0, 0.6, 0);
        blade.position.set(HX(11.25), hubY, sg * 1.75); blade.rotation.x = ang + (sg > 0 ? 0.4 : -0.4); blade.rotation.y = 0.25 * sg; add(blade, 'ship', 'propeller_blade');
      }
    }
    // cage of wicker and ash around both screws
    { const xa = HX(10.6), xb = HX(11.8), y0 = 0.45, y1 = 3.05, z0 = 3.1;
      for (const x of [xa, xb]) {
        tube([x, y0, -z0], [x, y0, z0], 0.04, M.cage, 'ship', 'cage'); tube([x, y1, -z0], [x, y1, z0], 0.04, M.cage, 'ship', 'cage');
        for (const z of [-z0, -0.6, 0.6, z0]) tube([x, y0, z], [x, y1, z], 0.04, M.cage, 'ship', 'cage');
        for (let k = 1; k < 6; k++) { const y = y0 + (y1 - y0) * k / 6; tube([x, y, -z0], [x, y, -0.6], 0.012, M.cage, 'ship', 'wicker'); tube([x, y, 0.6], [x, y, z0], 0.012, M.cage, 'ship', 'wicker'); }
        for (let k = 1; k < 8; k++) { const z = -z0 + (z0 - 0.6) * k / 8; tube([x, y0, z], [x, y1, z], 0.01, M.cage, 'ship', 'wicker'); tube([x, y0, -z], [x, y1, -z], 0.01, M.cage, 'ship', 'wicker'); }
      }
      for (const z of [-z0, -0.6, 0.6, z0]) for (const y of [y0, y1]) tube([xa, y, z], [xb, y, z], 0.04, M.cage, 'ship', 'cage');
    }
    // carved bird on the prow
    { const b = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.45, 8), M.wood); b.rotation.z = -Math.PI / 2 - 0.4; b.position.set(HX(0) + 0.2, gunY(0) + 0.3, 0); add(b, 'ship', 'carved_bird'); }
    // suspension lines: load band -> rails
    for (const sg of [1, -1]) for (let i = 0; i < 12; i++) {
      const s = 6 + i * (P.L - 12) / 11, phi = sg > 0 ? -50 * deg : 230 * deg;
      const a = surf(s, phi, 1.01), u = 0.6 + i * 0.9;
      tube(a, [HX(u), railY(u), sg * halfB(u)], 0.018, M.rope, 'lines', 'suspension_line');
    }
    // ground and rests
    { const gm = new THREE.Mesh(new THREE.CircleGeometry(140, 64), M.ground); gm.rotation.x = -Math.PI / 2; gm.receiveShadow = true; gm.userData.part = 'ground'; gm.name = 'ground'; G.add(gm);
      for (const u of [2, 9]) { const m = box(0.6, KEEL, 0.9, HX(u), KEEL / 2, 0, M.woodLight, 'ground', 'rest'); } }
    // figures for scale
    const person = (x, y, z, h, broad, seated, name, part) => {
      const r = 0.17 * broad, bodyH = seated ? h * 0.42 : h * 0.82;
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.05, bodyH - 2 * r), 6, 12), M.fig);
      body.position.set(x, y + bodyH / 2, z); add(body, part || 'figures', name);
      const head = new THREE.Mesh(new THREE.SphereGeometry(h * 0.075, 14, 10), M.fig);
      head.position.set(x, y + bodyH + h * 0.075, z); add(head, part || 'figures', name);
    };
    if (o.figures !== false) {
      person(HX(1.95), FLOOR, 0, 1.75, 1, false, 'Esteliel_1.75m');
      person(HX(3.8), FLOOR, 0.15, 1.68, 1, false, 'Hareth_1.68m');
      person(HX(7.0), FLOOR, 0, 1.40, 1.45, true, 'Frosti_1.40m');
      if (o.ketil) { person(HX(0.85), FLOOR, 0, 1.90, 0.95, false, 'Aearon_1.90m'); person(HX(5.75), FLOOR, 0, 2.05, 1.5, true, 'Urzag_2.05m'); }
      person(XH + 2.0, 0, -2.6, 1.75, 1, false, 'ground_figure_1.75m', 'groundfig');
    }
    G.userData.length = P.L; G.userData.ZC = ZC; G.userData.R = R; G.userData.XN = XN;
    G.userData.eye = [HX(2.1), FLOOR + 1.62, 0];
    return G;
  }
  const api = { build, R, ZC };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AiweModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
