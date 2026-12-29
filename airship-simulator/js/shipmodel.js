// 3D model of the single-seat blimp, built from the same dimensions as the flight model.
import * as THREE from '../lib/three.module.min.js';
import { addWorldShading } from './scene.js';

const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

function envelopeTexture() {
  const W = 1024, H = 512, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  // u runs around the hull (0 = top... depends on lathe), v runs nose to tail
  c.fillStyle = '#eef1f2'; c.fillRect(0, 0, W, H);
  // gores
  c.strokeStyle = 'rgba(120,130,140,0.35)'; c.lineWidth = 2;
  for (let i = 0; i < 16; i++) { const x = i / 16 * W; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
  // belly band and stripe (lathe u=0.5 points along -x before rotation -> belly after our rotation)
  const band = (u0, u1, col) => { c.fillStyle = col; c.fillRect(u0 * W, H * 0.08, (u1 - u0) * W, H * 0.84); };
  // lathe u: 0 = right side, 0.25 = top, 0.5 = left, 0.75 = bottom
  band(0.57, 0.61, '#1d3557'); band(0.89, 0.93, '#1d3557');
  band(0.615, 0.625, '#e76f24'); band(0.875, 0.885, '#e76f24');
  // nose battens
  c.fillStyle = 'rgba(40,45,50,0.55)';
  for (let i = 0; i < 12; i++) c.fillRect(i / 12 * W, H * 0.0, 5, H * 0.06);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function panelTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#0f1b33'; c.fillRect(0, 0, 256, 128);
  c.strokeStyle = 'rgba(150,170,210,0.45)'; c.lineWidth = 1;
  for (let i = 1; i < 12; i++) { c.beginPath(); c.moveTo(i * 256 / 12, 0); c.lineTo(i * 256 / 12, 128); c.stroke(); }
  for (let j = 1; j < 6; j++) { c.beginPath(); c.moveTo(0, j * 128 / 6); c.lineTo(256, j * 128 / 6); c.stroke(); }
  c.strokeStyle = '#c9ced6'; c.lineWidth = 4; c.strokeRect(1, 1, 254, 126);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ShipModel {
  constructor(def) {
    this.def = def;
    const a = def.length / 2, b = def.diameter / 2;
    this.a = a; this.b = b;
    this.root = new THREE.Group();
    const ws = (m) => addWorldShading(m);

    // envelope: lathe about the hull axis, then turned so the axis is body x
    const pts = [];
    const N = 64;
    for (let i = 0; i <= N; i++) {
      const t = i / N, x = a - t * 2 * a; // nose (t=0) to tail
      let r = b * Math.sqrt(Math.max(0, 1 - (x / a) ** 2));
      pts.push(new THREE.Vector2(Math.max(r, 0.001), -x));
    }
    const eg = new THREE.LatheGeometry(pts, 64);
    eg.rotateZ(Math.PI / 2); // lathe axis (y) -> body x; nose (lathe -y) ends up at +x
    this.envMat = ws(new THREE.MeshStandardMaterial({ map: envelopeTexture(), roughness: 0.42, metalness: 0.0, envMapIntensity: 1.0 }));
    const env = new THREE.Mesh(eg, this.envMat);
    env.castShadow = true; env.receiveShadow = true;
    this.envelope = env;
    this.root.add(env);
    // nose cone
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.45, 16), ws(new THREE.MeshStandardMaterial({ color: srgb(0.15, 0.16, 0.18), roughness: 0.5, metalness: 0.5 })));
    cone.rotation.z = -Math.PI / 2; cone.position.x = a + 0.12;
    this.root.add(cone);

    // solar panels: 6 panels, 1.15 x 0.556 m, two rows of three on the top
    const pm = ws(new THREE.MeshStandardMaterial({ map: panelTexture(), roughness: 0.25, metalness: 0.3, envMapIntensity: 1.6 }));
    const pg = new THREE.PlaneGeometry(1.153, 0.556, 4, 1);
    const arc = def.power.panelArc;
    for (let k = 0; k < 6; k++) {
      const phi = (-arc + k * (2 * arc / 5)) * Math.PI / 180;
      const xs = [1.0, -0.6, -2.2][k % 3] + (k < 3 ? 0.4 : -0.4);
      const r = b * Math.sqrt(1 - (xs / a) ** 2) + 0.012;
      const m = new THREE.Mesh(pg, pm);
      m.position.set(xs, r * Math.cos(phi), r * Math.sin(phi));
      m.rotation.set(phi - Math.PI / 2, 0, 0, 'XYZ');
      m.receiveShadow = true;
      this.root.add(m);
    }

    // fins with control surfaces
    const fins = def.fins;
    const finMat = ws(new THREE.MeshStandardMaterial({ color: srgb(0.92, 0.93, 0.94), roughness: 0.5, side: THREE.DoubleSide }));
    const flapMat = ws(new THREE.MeshStandardMaterial({ color: srgb(0.90, 0.42, 0.14), roughness: 0.5, side: THREE.DoubleSide }));
    this.flaps = [];
    const rootX = fins.x + 0.9, span = 1.25, chordRoot = 1.55, chordTip = 0.95;
    const rFin = b * Math.sqrt(1 - (fins.x / a) ** 2) - 0.08;
    const mkFin = (angle, kind) => {
      const holder = new THREE.Group();
      holder.rotation.x = angle;
      const fixedC = 0.65;
      const s = new THREE.Shape();
      s.moveTo(0, 0); s.lineTo(-chordRoot * fixedC, 0); s.lineTo(-chordTip * fixedC - 0.35, span); s.lineTo(-0.35, span); s.lineTo(0, 0);
      const fg = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false }); fg.translate(0, 0, -0.02);
      const fin = new THREE.Mesh(fg, finMat); fin.position.set(rootX, rFin, 0); fin.castShadow = true;
      holder.add(fin);
      const hinge = new THREE.Group();
      hinge.position.set(rootX - chordRoot * fixedC, rFin, 0);
      const fs = new THREE.Shape();
      const flapC = chordRoot * (1 - fixedC);
      fs.moveTo(0, 0); fs.lineTo(-flapC, 0); fs.lineTo(-flapC * 0.75, span * 0.98); fs.lineTo(0, span * 0.98); fs.lineTo(0, 0);
      const flg = new THREE.ExtrudeGeometry(fs, { depth: 0.035, bevelEnabled: false }); flg.translate(0, 0, -0.0175);
      const flap = new THREE.Mesh(flg, flapMat); flap.castShadow = true;
      const deflector = new THREE.Group(); hinge.add(deflector); deflector.add(flap);
      holder.add(hinge);
      this.root.add(holder);
      this.flaps.push({ kind, deflector, sign: angle });
    };
    mkFin(0, 'rudderTop');
    mkFin(Math.PI, 'rudderBottom');
    mkFin(Math.PI / 2, 'elevRight');
    mkFin(-Math.PI / 2, 'elevLeft');

    // gondola
    const g = def.gondolaPos;
    const gond = new THREE.Group();
    gond.position.set(g[0], g[1], 0);
    this.gondola = gond;
    this.root.add(gond);
    const tube = ws(new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.80, 0.82), roughness: 0.35, metalness: 0.8 }));
    const dark = ws(new THREE.MeshStandardMaterial({ color: srgb(0.10, 0.11, 0.12), roughness: 0.6, metalness: 0.2 }));
    const seatM = ws(new THREE.MeshStandardMaterial({ color: srgb(0.12, 0.25, 0.42), roughness: 0.7 }));
    const addTube = (p0, p1, r = 0.025) => {
      const v0 = new THREE.Vector3(...p0), v1 = new THREE.Vector3(...p1);
      const l = v0.distanceTo(v1);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 6), tube);
      m.position.copy(v0).add(v1).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v1.clone().sub(v0).normalize());
      m.castShadow = true;
      gond.add(m);
      return m;
    };
    const L = 1.0, Wd = 0.45, Hb = -0.85, Ht = 0.75;
    // open trike-style frame: keel rails, rear A-frame up to the hang point, front struts
    for (const z of [-Wd, Wd]) {
      addTube([L, Hb, z * 0.6], [-L, Hb, z]);
      addTube([-L, Hb, z], [-0.55, Ht, z * 0.45]);
      addTube([-0.05, Hb, z], [-0.55, Ht, z * 0.45]);
      addTube([L, Hb, z * 0.6], [0.02, Ht, z * 0.45], 0.015);
      addTube([-0.55, Ht, z * 0.45], [0.02, Ht, z * 0.45], 0.015);
    }
    for (const x of [-L, -0.05]) addTube([x, Hb, -Wd], [x, Hb, Wd]);
    addTube([L, Hb, -Wd * 0.6], [L, Hb, Wd * 0.6]);
    addTube([-0.55, Ht, -Wd * 0.45], [-0.55, Ht, Wd * 0.45]);
    // seat and pilot
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.45), seatM); seat.position.set(-0.2, -0.3, 0); gond.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.6, 0.42), seatM); back.position.set(-0.45, 0.0, 0); back.rotation.z = -0.25; gond.add(back);
    const pilot = new THREE.Group(); pilot.position.set(-0.15, -0.2, 0); gond.add(pilot); this.pilot = pilot;
    const suit = ws(new THREE.MeshStandardMaterial({ color: srgb(0.85, 0.42, 0.10), roughness: 0.8 }));
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 4, 10), suit); torso.position.set(-0.05, 0.38, 0); torso.rotation.z = -0.2; torso.castShadow = true; pilot.add(torso);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), ws(new THREE.MeshStandardMaterial({ color: srgb(0.95, 0.95, 0.96), roughness: 0.3 })));
    helmet.position.set(0.02, 0.86, 0); helmet.castShadow = true; pilot.add(helmet);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.142, 14, 10, -0.9, 1.8, 1.0, 0.8), dark); visor.position.copy(helmet.position); visor.rotation.y = Math.PI / 2; pilot.add(visor);
    for (const z of [-0.11, 0.11]) {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.36, 4, 8), suit); thigh.position.set(0.18, 0.02, z); thigh.rotation.z = Math.PI / 2 - 0.15; pilot.add(thigh);
    }
    // pedal crank
    this.crank = new THREE.Group(); this.crank.position.set(0.7, -0.35, 0); gond.add(this.crank);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.03), dark); this.crank.add(arm);
    for (const s of [-1, 1]) { const pd = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.08), dark); pd.position.set(0.17 * s, 0, 0.12 * s); this.crank.add(pd); }
    const gen = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 14), dark); gen.rotation.x = Math.PI / 2; gen.position.set(0.7, -0.35, 0.12); gond.add(gen);
    // control column and instrument pod
    addTube([0.35, Hb, 0], [0.35, 0.05, 0], 0.02);
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.32), dark); pod.position.set(0.42, 0.1, 0); pod.rotation.z = 0.5; gond.add(pod);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.12), new THREE.MeshBasicMaterial({ color: srgb(0.2, 0.55, 0.45) }));
    screen.position.set(0.355, 0.14, 0); screen.rotation.set(0, -Math.PI / 2, 0); screen.rotateX(-0.5); gond.add(screen);
    // battery and water tank
    const batt = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.22), dark); batt.position.set(-0.75, Hb + 0.1, 0); gond.add(batt);
    this.tank = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.55, 14), ws(new THREE.MeshStandardMaterial({ color: srgb(0.55, 0.75, 0.9), roughness: 0.15, transparent: true, opacity: 0.6 })));
    this.tank.rotation.z = Math.PI / 2; this.tank.position.set(-0.4, Hb + 0.12 - 0.3, 0); gond.add(this.tank);
    // wheel
    const wheelY = -def.wheelBelowGondola + 0.2;
    addTube([0, Hb, -0.1], [0, wheelY + 0.05, -0.08]); addTube([0, Hb, 0.1], [0, wheelY + 0.05, 0.08]);
    this.wheel = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.06, 8, 18), dark); this.wheel.position.set(0, wheelY, 0); gond.add(this.wheel);

    // outriggers, tilting motor pods and props
    const pr = def.props;
    this.pods = [];
    for (const side of [-1, 1]) {
      addTube([-0.05, Hb + 0.3, side * Wd], [0, pr.y - g[1], side * (pr.z - 0.12)], 0.03);
      addTube([-0.4, Ht * 0.6, side * Wd * 0.5], [0, pr.y - g[1] + 0.02, side * (pr.z - 0.12)], 0.018);
      const pivot = new THREE.Group(); pivot.position.set(0, pr.y - g[1], side * pr.z); gond.add(pivot);
      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.22, 14), dark); motor.rotation.z = Math.PI / 2; pivot.add(motor);
      const guard = new THREE.Mesh(new THREE.TorusGeometry(pr.diameter / 2 + 0.04, 0.012, 6, 40), tube); guard.rotation.y = Math.PI / 2; guard.position.x = 0.12; pivot.add(guard);
      const spin = new THREE.Group(); spin.position.x = 0.14; pivot.add(spin);
      const bladeM = ws(new THREE.MeshStandardMaterial({ color: srgb(0.08, 0.08, 0.09), roughness: 0.4 }));
      for (let k = 0; k < 2; k++) {
        const bl = new THREE.Mesh(new THREE.BoxGeometry(0.012, pr.diameter / 2 - 0.04, 0.07), bladeM);
        bl.position.y = (pr.diameter / 4) * (k ? 1 : -1); bl.rotation.y = k ? 0.35 : -0.35;
        spin.add(bl);
      }
      const disc = new THREE.Mesh(new THREE.CircleGeometry(pr.diameter / 2, 32), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide }));
      disc.rotation.y = Math.PI / 2; disc.position.x = 0.14; pivot.add(disc);
      this.pods.push({ pivot, spin, disc, angle: 0 });
    }

    // suspension lines from gondola corners to the envelope
    const lp = [];
    const yEnv = (x, ang) => { const r = b * Math.sqrt(1 - (x / a) ** 2); return [x, r * Math.cos(ang), r * Math.sin(ang)]; };
    for (const xo of [1.0, -1.0]) for (const z of [-Wd, Wd]) {
      for (const x of [-2.6, -1.0, 1.0, 2.6]) {
        const top = yEnv(x + xo * 0.4, Math.PI - Math.sign(z) * 0.55);
        lp.push(g[0] + (xo > 0 ? 0.02 : -0.55), g[1] + 0.75, z * 0.45, top[0], top[1], top[2]);
      }
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    this.root.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x555a60, transparent: true, opacity: 0.8 })));

    this.root.traverse((o) => { if (o.isMesh) o.frustumCulled = true; });
  }

  update(ship, st, dt) {
    const q = ship.q;
    this.root.position.set(ship.pos[0], ship.pos[1], ship.pos[2]);
    this.root.quaternion.set(q[1], q[2], q[3], q[0]);
    const D = Math.PI / 180;
    for (const f of this.flaps) {
      let ang;
      if (f.kind === 'rudderTop') ang = ship.rud * D;
      else if (f.kind === 'rudderBottom') ang = -ship.rud * D;
      else if (f.kind === 'elevRight') ang = -ship.elev * D;
      else ang = ship.elev * D;
      f.deflector.rotation.y = ang;
    }
    this.pilot.position.x = -0.15 + ship.pilotShift * this.def.pilotShiftMax;
    this.crank.rotation.z -= (st.crankW > 0 ? (0.9 + st.crankW / 150) * 2 * Math.PI * 1.25 : 0) * dt;
    this.tank.scale.y = Math.max(0.02, ship.ballast / this.def.waterBallast);
    for (let i = 0; i < 2; i++) {
      const p = this.pods[i], pr = st.props ? st.props[i] : null;
      p.pivot.rotation.z = ship.tilt * D;
      const rpm = pr ? pr.rpm : 0;
      p.angle += rpm / 60 * 2 * Math.PI * dt * (i ? 1 : -1);
      p.spin.rotation.x = p.angle;
      const blur = Math.min(1, Math.abs(rpm) / 900);
      p.disc.material.opacity = 0.22 * blur;
      p.spin.visible = Math.abs(rpm) < 1400;
    }
  }
}
