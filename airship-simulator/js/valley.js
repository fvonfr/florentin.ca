// Lauterbrunnen's built and living world: the Lütschine and its streams as flowing water,
// roads and railways, chalets, hotels and churches, trains, cars, grazing cows, birds,
// chimney smoke and flags. Everything is instanced and generated at load from the traced
// rivers and the hand-placed village list in lauterbrunnen.js.

import * as THREE from '../lib/three.module.min.js';
import { addWorldShading, cloudUniforms, NOISE_GLSL } from './scene.js';
import { COVER } from './terrain.js';
import { D, LINES, VILLAGES, CHURCHES, lineMaskAt, villageAt } from './lauterbrunnen.js';
import { Buildings } from './buildings.js';
import { buildLines } from './osmlines.js';
import { mulberry32, clamp, smoothstep, makeNoise2 } from './noise.js';

const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const nV = makeNoise2(515);

// ------------------------------------------------------------------ flowing water
function riverMaterial(foam) {
  return new THREE.ShaderMaterial({
    uniforms: Object.assign({
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
      uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) }, uZenith: { value: new THREE.Color(0.2, 0.4, 0.8) },
      uFoam: { value: foam }, uFoamN: { value: foam.length },
    }, cloudUniforms),
    transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 aFlow; attribute float aEdge;
      varying vec3 vWPos; varying vec3 vFlow; varying float vEdge;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vWPos = w.xyz; vFlow = aFlow; vEdge = aEdge;
        gl_Position = projectionMatrix * viewMatrix * w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: NOISE_GLSL + `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir, uSunCol, uHorizon, uZenith; uniform vec4 uFoam[24]; uniform int uFoamN;
      varying vec3 vFlow; varying float vEdge;
      float flowN(vec2 p, vec2 v, float ph){ return vnoise(p - v * ph) * 0.6 + vnoise(p * 2.7 - v * ph * 2.7 + 5.0) * 0.4; }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p = vWPos.xz * 0.45; vec2 v = vFlow.xy * 0.45;
        float steep = vFlow.z;
        // two phases of the flow, cross-faded, so the pattern streams without stretching
        float t1 = fract(uTime * 0.35), t2 = fract(uTime * 0.35 + 0.5);
        float w1 = 1.0 - abs(2.0 * t1 - 1.0);
        float n = mix(flowN(p, v, t2 * 2.85 + 1.3), flowN(p, v, t1 * 2.85), w1);
        float e = 0.08;
        float nx = mix(flowN(p + vec2(e, 0.0), v, t2 * 2.85 + 1.3), flowN(p + vec2(e, 0.0), v, t1 * 2.85), w1);
        float nz = mix(flowN(p + vec2(0.0, e), v, t2 * 2.85 + 1.3), flowN(p + vec2(0.0, e), v, t1 * 2.85), w1);
        float amp = 0.25 + 1.4 * steep;
        vec3 N = normalize(vec3(-(nx - n) / e * amp, 1.0, -(nz - n) / e * amp));
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 R = reflect(-V, N);
        float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.5));
        // milky glacial water
        vec3 body = vec3(0.10, 0.20, 0.20) * (0.35 + 0.65 * max(uSunDir.y, 0.05));
        float cs = cloudShade();
        vec3 col = mix(body * (0.5 + 0.5 * cs), sky, clamp(fr, 0.0, 1.0));
        col += uSunCol * pow(max(dot(R, uSunDir), 0.0), 300.0) * 4.0 * cs;
        // white water on steep stretches, at the banks and below the falls
        float foam = smoothstep(0.62, 0.9, n + steep * 0.6 - 0.25 + 0.2 * smoothstep(0.6, 1.0, abs(vEdge)));
        for (int i = 0; i < 24; i++) {
          if (i >= uFoamN) break;
          vec4 f = uFoam[i];
          float d = length(vWPos.xz - f.xy) / f.z;
          if (d < 1.0 && abs(vWPos.y - f.w) < 25.0) foam = max(foam, smoothstep(0.0, 0.7, (1.0 - d) * (0.6 + 0.6 * n)));
        }
        vec3 foamCol = (uSunCol * (0.3 + 0.6 * max(uSunDir.y, 0.0)) * cs + mix(uHorizon, uZenith, 0.5) * 0.8);
        foamCol = mix(foamCol, vec3(dot(foamCol, vec3(0.333))), 0.6);
        col = mix(col, foamCol, foam * 0.85);
        col = applyHaze(col, vWPos);
        float a = (1.0 - smoothstep(0.7, 1.0, abs(vEdge))) * (0.82 + 0.18 * foam);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function buildRivers(terrain, falls) {
  const P = [], F = [], E = [], I = [];
  let vi = 0;
  for (const r of D.rivers) {
    if (Math.max(...r.a) < 0.7) continue;          // the smallest rills are left to the imagination
    // resample each stream to about 5 m, with a monotonic water surface
    const pts = [];
    for (let i = 0; i < r.x.length - 1; i++) {
      const n = Math.max(1, Math.round(Math.hypot(r.x[i + 1] - r.x[i], r.z[i + 1] - r.z[i]) / 5));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        pts.push([r.x[i] + (r.x[i + 1] - r.x[i]) * t, r.z[i] + (r.z[i + 1] - r.z[i]) * t, r.y[i] + (r.y[i + 1] - r.y[i]) * t, r.w[i] + (r.w[i + 1] - r.w[i]) * t]);
      }
    }
    if (pts.length < 3) continue;
    // a light smoothing of the course so it does not zigzag with the grid
    for (let it = 0; it < 4; it++) for (let i = 1; i < pts.length - 1; i++) {
      pts[i][0] = (pts[i - 1][0] + 2 * pts[i][0] + pts[i + 1][0]) / 4;
      pts[i][1] = (pts[i - 1][1] + 2 * pts[i][1] + pts[i + 1][1]) / 4;
    }
    let started = false;
    for (let i = 0; i < pts.length; i++) {
      const [x, z, y0, w] = pts[i];
      if (y0 > 2450) { started = false; continue; }
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const slope = clamp((a[2] - b[2]) / L, 0, 2);
      // over cliffs the water falls free (the waterfall sheets draw it), so the stream stops here
      if (slope > 0.75) { started = false; continue; }
      const hw = Math.max(1.1, w * 0.5);
      // sit on the carved bed; never below the terrain under the centre line
      const y = Math.max(y0 - 0.25, terrain.height(x, z) + 0.12);
      const speed = 1.2 + 6 * Math.min(slope, 0.6);
      for (const s of [-1, 1]) {
        P.push(x - dz * hw * s, y, z + dx * hw * s);
        F.push(dx * speed, dz * speed, Math.min(1, slope * 2.2) * clamp(w / 7, 0.25, 1));
        E.push(s);
      }
      if (started) I.push(vi - 2, vi - 1, vi, vi, vi - 1, vi + 1);
      started = true;
      vi += 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(F, 3));
  g.setAttribute('aEdge', new THREE.Float32BufferAttribute(E, 1));
  g.setIndex(I);
  g.computeBoundingSphere();
  const foam = falls.foam.filter((f) => f.z > 0).slice(0, 24).map((f) => new THREE.Vector4(f.x, f.y, f.z * 0.8, f.w));
  while (foam.length < 24) foam.push(new THREE.Vector4(0, 0, 1, -1e4));
  const m = new THREE.Mesh(g, riverMaterial(foam));
  m.renderOrder = 1;
  return m;
}

// ------------------------------------------------------------------ roads and railways
function trackTexture() {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = '#5e5850'; c.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(${70 + Math.random() * 50},${66 + Math.random() * 45},${60 + Math.random() * 40},0.6)`; c.fillRect(Math.random() * 64, Math.random() * 64, 2, 2); }
  c.fillStyle = '#4a3a2c'; for (let y = 0; y < 64; y += 10) c.fillRect(10, y, 44, 5);    // sleepers
  c.fillStyle = '#3c3c40'; c.fillRect(19, 0, 4, 64); c.fillRect(41, 0, 4, 64);         // rails
  c.fillStyle = '#9a9aa0'; c.fillRect(20, 0, 1, 64); c.fillRect(42, 0, 1, 64);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function roadTexture() {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#56575a'; c.fillRect(0, 0, 64, 128);
  for (let i = 0; i < 600; i++) { const v = 70 + Math.random() * 40; c.fillStyle = `rgba(${v},${v},${v + 3},0.5)`; c.fillRect(Math.random() * 64, Math.random() * 128, 1.5, 1.5); }
  c.fillStyle = '#d8d6cf'; c.fillRect(2, 0, 2, 128); c.fillRect(60, 0, 2, 128);
  c.fillStyle = '#e7e3d6'; c.fillRect(31, 0, 2, 56);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function ribbon(terrain, pts, w, repeat, lift) {
  const P = [], UV = [], N = [], I = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    if (i) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    // the bed is levelled across, following the centre line
    const yc = terrain.height(pts[i][0], pts[i][1]);
    for (const k of [-1, 1]) {
      const x = pts[i][0] - dz * w / 2 * k, z = pts[i][1] + dx * w / 2 * k;
      const y = Math.max(yc, terrain.height(x, z)) + lift;
      P.push(x, y, z); UV.push(k < 0 ? 0 : 1, s / repeat); N.push(0, 1, 0);
    }
    if (i) { const v = i * 2; I.push(v - 2, v, v - 1, v - 1, v, v + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setIndex(I); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------------ buildings
function chaletGeometries() {
  // unit chalet: 1 wide (x), 1 deep (z), walls to y = 1; gable faces +x/-x... the ridge runs along z
  const walls = [], roofs = [];
  const box = (x0, y0, z0, x1, y1, z1, c, list) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length / 3; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    list.push(g);
  };
  const stone = srgb(0.86, 0.84, 0.78), wood = srgb(0.46, 0.30, 0.17), dark = srgb(0.10, 0.09, 0.08), shutter = srgb(0.55, 0.16, 0.10), balc = srgb(0.36, 0.23, 0.13);
  box(-0.5, 0, -0.5, 0.5, 0.36, 0.5, stone, walls);
  box(-0.5, 0.36, -0.5, 0.5, 1.0, 0.5, wood, walls);
  // gable triangles (wood) on both ends
  for (const zs of [-0.5, 0.5]) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array([-0.5, 1, zs, 0.5, 1, zs, 0, 1.32, zs]);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, Math.sign(zs), 0, 0, Math.sign(zs), 0, 0, Math.sign(zs)]), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array([wood.r, wood.g, wood.b, wood.r, wood.g, wood.b, wood.r, wood.g, wood.b]), 3));
    walls.push(g);
  }
  // windows with red shutters on the gable fronts and the long sides, and a balcony
  for (const zs of [-0.505, 0.505]) for (const x of [-0.27, 0, 0.27]) for (const y of [0.18, 0.55, 0.8]) {
    if (y === 0.18 && x === 0) { box(x - 0.08, 0.02, zs - 0.004, x + 0.08, 0.27, zs + 0.004, dark, walls); continue; }
    box(x - 0.06, y - 0.07, zs - 0.004, x + 0.06, y + 0.07, zs + 0.004, dark, walls);
    box(x - 0.1, y - 0.07, zs - 0.006, x - 0.065, y + 0.07, zs + 0.006, shutter, walls);
    box(x + 0.065, y - 0.07, zs - 0.006, x + 0.1, y + 0.07, zs + 0.006, shutter, walls);
  }
  for (const xs of [-0.505, 0.505]) for (const z of [-0.25, 0.08, 0.3]) for (const y of [0.55, 0.8]) box(xs - 0.004, y - 0.07, z - 0.06, xs + 0.004, y + 0.07, z + 0.06, dark, walls);
  box(-0.48, 0.6, 0.5, 0.48, 0.64, 0.62, balc, walls);
  box(-0.48, 0.64, 0.6, 0.48, 0.74, 0.62, balc, walls);
  // roof: two slabs with a deep overhang, ridge along z; and a chimney
  const roofCol = srgb(0.24, 0.20, 0.18);
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(0.72, 0.035, 1.35).toNonIndexed();
    g.rotateZ(-s * Math.atan2(0.32, 0.5));
    g.translate(s * 0.29, 1.17, 0);
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length / 3; i++) col.set([roofCol.r, roofCol.g, roofCol.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    roofs.push(g);
  }
  box(0.18, 1.05, -0.25, 0.28, 1.45, -0.15, srgb(0.7, 0.68, 0.64), roofs);
  return { walls: merge(walls), roofs: merge(roofs) };
}
function merge(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), C = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    P.set(g.attributes.position.array, o * 3); Nn.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(P, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
  m.setAttribute('color', new THREE.BufferAttribute(C, 3));
  return m;
}

function distToLines(x, z, lines, max) {
  let best = 1e9;
  for (const l of lines) for (let i = 0; i < l.pts.length; i += 2) {
    const d = Math.hypot(l.pts[i][0] - x, l.pts[i][1] - z);
    if (d < best) { best = d; if (best < max * 0.3) return best; }
  }
  return best;
}

function placeBuildings(terrain) {
  const r = mulberry32(4242), out = [];
  const lines = [...LINES.road, ...LINES.rail];
  const F = D.field;
  const slope = (x, z) => Math.hypot(terrain.height(x + 6, z) - terrain.height(x - 6, z), terrain.height(x, z + 6) - terrain.height(x, z - 6)) / 12;
  for (const v of VILLAGES) {
    let placed = 0, tries = 0;
    while (placed < v.n && tries++ < v.n * 40) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 1.05;
      const x = v.x + Math.cos(a) * d * v.rx, z = v.z + Math.sin(a) * d * v.rz;
      if (!terrain.inside(x, z)) continue;
      const sl = slope(x, z);
      if (sl > 0.42) continue;
      if (lineMaskAt(x, z)) continue;
      if (F && Math.hypot(x - F.x, z - F.z) < F.r + 45) continue;
      const hotel = r() < v.hotel;
      const w = hotel ? 16 + r() * 12 : 8 + r() * 4.5, dpt = hotel ? 12 + r() * 5 : 9 + r() * 4, h = hotel ? 9 + r() * 7 : 5.5 + r() * 2.5;
      const clear = Math.max(w, dpt) * 0.7 + 3;
      if (distToLines(x, z, lines, 20) < clear) continue;
      if (out.some((b) => Math.hypot(b.x - x, b.z - z) < (b.size + clear) * 0.9)) continue;
      if (CHURCHES.some(([cx, cz]) => Math.hypot(cx - x, cz - z) < 30)) continue;
      // gable to the valley: ridge runs along the slope
      const gx = terrain.height(x + 6, z) - terrain.height(x - 6, z), gz = terrain.height(x, z + 6) - terrain.height(x, z - 6);
      const yaw = Math.atan2(gx, gz) + (r() - 0.5) * 0.3;
      const y = Math.min(terrain.height(x - w / 2, z), terrain.height(x + w / 2, z), terrain.height(x, z - dpt / 2), terrain.height(x, z + dpt / 2));
      out.push({ x, y, z, w, d: dpt, h, yaw, size: clear, hotel, tint: r() });
      placed++;
    }
  }
  return out;
}

function churchMesh(x, y, z, yaw) {
  const g = new THREE.Group();
  const white = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.92, 0.9, 0.85), roughness: 0.85 }));
  const roof = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.25, 0.22, 0.2), roughness: 0.7 }));
  const nave = new THREE.Mesh(new THREE.BoxGeometry(11, 9, 22), white); nave.position.set(0, 4.5, 0);
  const nr = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 7.4, 23, 3, 1), roof); nr.rotation.x = Math.PI / 2; nr.rotation.z = Math.PI / 2; nr.scale.set(1, 1, 0.55); nr.position.set(0, 10.6, 0);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(5.5, 22, 5.5), white); tower.position.set(0, 11, -12.5);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(4.2, 16, 4), roof); spire.rotation.y = Math.PI / 4; spire.position.set(0, 30, -12.5);
  const clock = new THREE.Mesh(new THREE.CircleGeometry(1.1, 20), new THREE.MeshBasicMaterial({ color: 0x1b2a3a })); clock.position.set(0, 18, -15.3); clock.rotation.y = Math.PI;
  for (const m of [nave, nr, tower, spire]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  g.add(clock);
  g.position.set(x, y, z); g.rotation.y = yaw;
  return g;
}

// ------------------------------------------------------------------ simple vehicles and animals
function coloredBox(sx, sy, sz, ox, oy, oz, c) {
  const g = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed(); g.translate(ox, oy, oz);
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < col.length / 3; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function railcar(body, band) {
  const glass = srgb(0.08, 0.1, 0.12), grey = srgb(0.55, 0.56, 0.58), black = srgb(0.08, 0.08, 0.08);
  const parts = [
    coloredBox(14.5, 1.4, 2.65, 0, 1.45, 0, body),                    // lower body
    coloredBox(14.5, 0.9, 2.6, 0, 2.6, 0, body),                      // upper body
    coloredBox(14.0, 0.25, 2.66, 0, 2.18, 0, band),                   // band under the windows
  ];
  for (let i = 0; i < 7; i++) {
    const x = -5.6 + i * 1.75;
    parts.push(coloredBox(1.3, 0.75, 2.68, x, 2.62, 0, glass));        // windows
  }
  parts.push(coloredBox(0.2, 0.9, 2.2, 7.3, 2.55, 0, glass));          // cab windscreen
  const roof = new THREE.CylinderGeometry(1.32, 1.32, 14.3, 14, 1, false, 0, Math.PI).toNonIndexed();
  roof.rotateZ(Math.PI / 2); roof.rotateX(Math.PI / 2); roof.scale(1, 0.32, 1); roof.translate(0, 3.05, 0);
  const rc = new Float32Array(roof.attributes.position.count * 3);
  for (let i = 0; i < rc.length / 3; i++) rc.set([grey.r, grey.g, grey.b], i * 3);
  roof.setAttribute('color', new THREE.BufferAttribute(rc, 3)); roof.computeVertexNormals();
  parts.push(roof);
  parts.push(coloredBox(1.6, 0.08, 0.08, 0, 3.75, 0, black), coloredBox(0.08, 0.5, 0.08, -0.4, 3.5, 0, black), coloredBox(0.08, 0.5, 0.08, 0.4, 3.5, 0, black));   // pantograph
  parts.push(coloredBox(3.2, 0.7, 2.2, -4.4, 0.45, 0, black), coloredBox(3.2, 0.7, 2.2, 4.4, 0.45, 0, black));   // bogies
  return merge(parts);
}
function carGeom() {
  return merge([coloredBox(4.2, 0.8, 1.8, 0, 0.6, 0, srgb(1, 1, 1)), coloredBox(2.3, 0.6, 1.6, -0.2, 1.25, 0, srgb(0.15, 0.17, 0.2)), coloredBox(3.6, 0.35, 1.85, 0, 0.25, 0, srgb(0.08, 0.08, 0.08))]);
}
function ellipsoid(rx, ry, rz, ox, oy, oz, c, seg = 10) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg - 3)).toNonIndexed();
  g.scale(rx, ry, rz); g.translate(ox, oy, oz);
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < col.length / 3; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
function cowGeom() {
  // a Simmental: rounded body in the coat colour (set per cow), white face and legs, dark muzzle and hooves
  const coat = srgb(1, 1, 1), white = srgb(0.93, 0.91, 0.86), dark = srgb(0.1, 0.09, 0.08), pink = srgb(0.85, 0.6, 0.55), horn = srgb(0.85, 0.8, 0.65);
  const parts = [
    ellipsoid(1.05, 0.55, 0.42, 0, 1.12, 0, coat, 14),         // body
    ellipsoid(0.75, 0.42, 0.38, -0.35, 1.0, 0, coat, 12),       // haunch
    ellipsoid(0.6, 0.3, 0.36, 0.1, 0.82, 0, white, 10),         // belly
    ellipsoid(0.35, 0.28, 0.24, 1.05, 1.28, 0, coat, 10),       // neck
    ellipsoid(0.32, 0.2, 0.17, 1.38, 1.28, 0, white, 10),       // head
    ellipsoid(0.12, 0.11, 0.13, 1.66, 1.2, 0, pink, 8),         // muzzle
    ellipsoid(0.13, 0.05, 0.07, 1.28, 1.42, 0.2, coat, 6), ellipsoid(0.13, 0.05, 0.07, 1.28, 1.42, -0.2, coat, 6),   // ears
    ellipsoid(0.08, 0.03, 0.03, 1.33, 1.5, 0.12, horn, 6), ellipsoid(0.08, 0.03, 0.03, 1.33, 1.5, -0.12, horn, 6),
    ellipsoid(0.16, 0.1, 0.16, -0.25, 0.68, 0, pink, 8),         // udder
    ellipsoid(0.04, 0.4, 0.04, -1.05, 0.95, 0, coat, 6),         // tail
  ];
  for (const [x, z] of [[0.68, 0.24], [0.68, -0.24], [-0.72, 0.24], [-0.72, -0.24]]) {
    parts.push(ellipsoid(0.09, 0.4, 0.09, x, 0.42, z, white, 8));
    parts.push(ellipsoid(0.08, 0.05, 0.09, x + 0.02, 0.04, z, dark, 6));
  }
  return merge(parts);
}

function birdMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: cloudUniforms.uTime, uCol: { value: new THREE.Color(0.05, 0.05, 0.06) } },
    side: THREE.DoubleSide,
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uTime;
      void main(){
        vec3 p = position;
        float ph = float(gl_InstanceID) * 1.731;
        float flap = sin(uTime * (6.0 + mod(ph, 3.0)) + ph) * step(0.3, fract(uTime * 0.11 + ph * 0.13));
        p.y += abs(p.z) * flap * 0.55;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform vec3 uCol; void main(){
      #include <logdepthbuf_fragment>
      gl_FragColor = vec4(uCol, 1.0); }`,
  });
}

function smokeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: Object.assign({ uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) }, uDrift: { value: new THREE.Vector2() } }, cloudUniforms),
    transparent: true, depthWrite: false,
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aSrc;
      uniform float uTime; uniform vec2 uDrift;
      varying vec2 vUv; varying float vA; varying vec3 vWPos;
      void main(){
        float life = fract(uTime * 0.06 + aSrc.w);
        vec3 c = aSrc.xyz + vec3(0.0, life * 14.0, 0.0);
        c.xz += uDrift * life * 14.0 + vec2(sin(aSrc.w * 40.0 + uTime * 0.5), cos(aSrc.w * 33.0)) * life * 2.0;
        float size = 0.8 + life * 5.0;
        vec4 mv = viewMatrix * vec4(c, 1.0); mv.xy += position.xy * size;
        vUv = uv; vA = sin(life * 3.14159) * (1.0 - life) * 0.55; vWPos = c;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: NOISE_GLSL + `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunCol, uAmb; varying vec2 vUv; varying float vA;
      void main(){
        #include <logdepthbuf_fragment>
        float r = length(vUv - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, r) * vA * (0.6 + 0.4 * vnoise(vUv * 4.0 + vA * 9.0));
        if (a < 0.005) discard;
        vec3 col = (uAmb * 1.1 + uSunCol * 0.5) * vec3(0.8, 0.8, 0.82);
        gl_FragColor = vec4(applyHaze(col, vWPos), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function flagMaterial() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = '#d52b1e'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#fff'; c.fillRect(26, 13, 12, 38); c.fillRect(13, 26, 38, 12);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const m = addWorldShading(new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 }));
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh) => {
    prev(sh);
    sh.uniforms.uFlagWind = cloudUniforms.uWind;
    sh.vertexShader = 'uniform vec2 uFlagWind; uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float fw = clamp(length(uFlagWind) * 4.0, 0.2, 1.0);
      transformed.z += sin(uTime * 7.0 - position.x * 2.6) * 0.18 * (position.x + 1.0) * fw;
      transformed.y -= (1.0 - fw) * 0.35 * (position.x + 1.0);`);
  };
  m.customProgramCacheKey = () => 'flag';
  return m;
}

// ------------------------------------------------------------------ the valley
export class Valley {
  constructor(world, terrain) {
    this.world = world; this.terrain = terrain; this.scene = world.scene;
    const T = terrain, S = this.scene;
    // flowing water
    this.rivers = buildRivers(T, world.falls);
    S.add(this.rivers);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    // roads, paths, railways and bridges from OpenStreetMap
    const lines = buildLines(world);
    this.lines = lines;
    this.paths = lines.trains.map((t) => this._path(t.pts, 0.25));
    this.roadPath = this._path(lines.road || D.valley, 0.2);
    // buildings from the mapped footprints
    this.houses = new Buildings(world);
    this.buildings = this.houses.list;
    const c = new THREE.Color();
    // flags at hotels and the takeoff field
    const flagGeo = new THREE.PlaneGeometry(2, 2, 8, 1); flagGeo.translate(1, 0, 0);
    const flagMat = flagMaterial();
    this.flags = [];
    const flagSpots = [[D.field.x + 50, D.field.z - 40], ...this.houses.flagSpots.slice(0, 16).map((p) => [p[0], p[2]])];
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 8, 6); poleGeo.translate(0, 4, 0);
    const poleMat = addWorldShading(new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.4, metalness: 0.5 }));
    for (const [x, z] of flagSpots) {
      const y = T.height(x, z);
      const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.set(x, y, z); S.add(pole);
      const fl = new THREE.Mesh(flagGeo, flagMat); fl.position.set(x, y + 7.2, z); fl.scale.set(0.75, 0.75, 0.75); S.add(fl);
      this.flags.push(fl);
    }
    // chimney smoke from some of the houses near the village
    const smokeSrc = this.houses.chimneys.filter((p, i) => (i * 7919) % 5 === 0).sort((a, b) => Math.hypot(a[0] + 500, a[2] + 1900) - Math.hypot(b[0] + 500, b[2] + 1900)).slice(0, 160);
    this.smokeMat = smokeMaterial();
    const sg = new THREE.InstancedBufferGeometry(), base = new THREE.PlaneGeometry(1, 1);
    sg.index = base.index; sg.attributes.position = base.attributes.position; sg.attributes.uv = base.attributes.uv;
    const SA = [], rr = mulberry32(9);
    for (const s of smokeSrc) for (let k = 0; k < 6; k++) SA.push(s[0], s[1], s[2], k / 6 + rr() * 0.1);
    sg.setAttribute('aSrc', new THREE.InstancedBufferAttribute(new Float32Array(SA), 4));
    sg.instanceCount = SA.length / 4;
    this.smoke = new THREE.Mesh(sg, this.smokeMat); this.smoke.frustumCulled = false; this.smoke.renderOrder = 5;
    S.add(this.smoke);
    // trains
    const cream = srgb(0.86, 0.82, 0.70);
    const TR = {
      bob: { cars: 4, speed: 12, body: srgb(0.12, 0.27, 0.55), band: cream, dwell: 70 },
      wab: { cars: 2, speed: 6.5, body: srgb(0.86, 0.68, 0.12), band: srgb(0.13, 0.36, 0.2), dwell: 90 },
      blm: { cars: 2, speed: 9, body: srgb(0.55, 0.12, 0.10), band: cream, dwell: 50 },
    };
    this.trains = lines.trains.map((t, i) => {
      const cfg = TR[t.kind];
      const mat = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }));
      const im = new THREE.InstancedMesh(railcar(cfg.body, cfg.band), mat, cfg.cars); im.castShadow = true; im.frustumCulled = false; S.add(im);
      return { ...cfg, path: this.paths[i], im, phase: i * 137, name: t.name };
    });
    // cars on the valley road
    const carMat = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.5 }));
    this.cars = new THREE.InstancedMesh(carGeom(), carMat, 8); this.cars.frustumCulled = false; this.cars.castShadow = true;
    const carCols = [[0.8, 0.8, 0.82], [0.1, 0.1, 0.12], [0.6, 0.08, 0.06], [0.15, 0.25, 0.5], [0.85, 0.85, 0.8], [0.3, 0.32, 0.3], [0.9, 0.6, 0.1], [0.05, 0.3, 0.2]];
    carCols.forEach((cc, i) => this.cars.setColorAt(i, c.setRGB(...cc)));
    S.add(this.cars);
    // cows on the pastures
    this.cows = this._cows(T);
    // birds: choughs circling over the valley and two eagles soaring along the walls
    this.birdGeo = new THREE.BufferGeometry();
    this.birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([0.5, 0, 0, -0.4, 0, 0, 0, 0, 1, 0.5, 0, 0, -0.4, 0, 0, 0, 0, -1, 0.7, 0.05, 0, -0.6, 0.05, 0, 0, 0.02, 0], 3));
    const rb = mulberry32(31);
    this.flocks = [];
    for (let k = 0; k < 6; k++) {
      const eagle = k < 2;
      const v = VILLAGES[[0, 1, 2, 0, 4, 3][k]];
      this.flocks.push({ cx: v.x + (rb() - 0.5) * 600, cz: v.z + (rb() - 0.5) * 600, y: T.height(v.x, v.z) + 150 + rb() * 350, r: eagle ? 220 + rb() * 150 : 60 + rb() * 60, n: eagle ? 1 : 9, s: (eagle ? 0.035 : 0.12) * (rb() < 0.5 ? 1 : -1), size: eagle ? 1.1 : 0.45, ph: rb() * 6 });
    }
    const nb = this.flocks.reduce((a, f) => a + f.n, 0);
    this.birds = new THREE.InstancedMesh(this.birdGeo, birdMaterial(), nb); this.birds.frustumCulled = false;
    S.add(this.birds);
    this.t = 0;
    this._m = { m4, q, sc, p };
  }

  _path(pts, lift) {
    const P = [], S = [0];
    for (let i = 0; i < pts.length; i++) {
      P.push([pts[i][0], this.terrain.height(pts[i][0], pts[i][1]) + lift, pts[i][1]]);
      if (i) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    return { P, S, len: S[S.length - 1] };
  }
  _at(path, s, out) {
    s = clamp(s, 0, path.len);
    let lo = 0, hi = path.S.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (path.S[m] < s) lo = m; else hi = m; }
    const t = (s - path.S[lo]) / Math.max(1e-6, path.S[hi] - path.S[lo]);
    const a = path.P[lo], b = path.P[hi];
    out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
    return Math.atan2(b[0] - a[0], b[2] - a[2]);
  }

  _cows(T) {
    const r = mulberry32(77), list = [];
    const F = D.field;
    for (let herd = 0; herd < 40 && list.length < 260; herd++) {
      // herds on open pasture between 850 and 2100 m
      let x, z, ok = false;
      for (let k = 0; k < 60 && !ok; k++) {
        // the first herds go on the pastures of the detailed area around Lauterbrunnen and Wengen
        if (herd < 14) { x = D.DEMO.x0 + 200 + r() * (D.DEMO.x1 - D.DEMO.x0 - 400); z = D.DEMO.z0 + 200 + r() * (D.DEMO.z1 - D.DEMO.z0 - 400); }
        else { x = (r() - 0.5) * 9000 - 800; z = (r() - 0.5) * 12000; }
        const h = T.height(x, z);
        ok = T.inside(x, z) && T.coverAt(x, z) === COVER.MEADOW && h > 850 && h < 2100 && villageAt(x, z) < 0.3 && Math.hypot(x - F.x, z - F.z) > 300;
      }
      if (!ok) continue;
      const n = 3 + Math.floor(r() * 8);
      for (let k = 0; k < n; k++) {
        const cx = x + (r() - 0.5) * 60, cz = z + (r() - 0.5) * 60;
        if (T.coverAt(cx, cz) !== COVER.MEADOW || lineMaskAt(cx, cz)) continue;
        list.push({ x: cx, z: cz, y: T.height(cx, cz), yaw: r() * 6.28, next: r() * 20, kind: r() });
      }
    }
    const mat = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    const im = new THREE.InstancedMesh(cowGeom(), mat, Math.max(1, list.length));
    const c = new THREE.Color();
    list.forEach((cw, i) => {
      // Simmental red-and-white, Brown Swiss and a few black-and-white
      const col = cw.kind < 0.55 ? [0.58, 0.26, 0.12] : cw.kind < 0.88 ? [0.42, 0.33, 0.26] : [0.12, 0.11, 0.1];
      im.setColorAt(i, c.setRGB(...col));
    });
    im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    this.scene.add(im);
    this.cowList = list;
    this._cowIM = im;
    this._placeCows(0);
    return im;
  }
  _placeCows(dt) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    this.cowList.forEach((cw, i) => {
      cw.next -= dt;
      if (cw.next < 0) {   // amble a step and turn a little
        cw.next = 8 + Math.random() * 25;
        cw.yaw += (Math.random() - 0.5) * 1.2;
        const nx = cw.x + Math.cos(cw.yaw) * 1.5, nz = cw.z - Math.sin(cw.yaw) * 1.5;
        if (this.terrain.coverAt(nx, nz) === COVER.MEADOW) { cw.x = nx; cw.z = nz; cw.y = this.terrain.height(nx, nz); }
      }
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), cw.yaw);
      p.set(cw.x, cw.y - 0.05, cw.z);
      m4.compose(p, q, sc);
      this._cowIM.setMatrixAt(i, m4);
    });
    this._cowIM.instanceMatrix.needsUpdate = true;
  }

  // the nearest cows to a point (for cowbells), within r
  cowsNear(x, z, r) {
    let n = 0, d0 = 1e9;
    for (const c of this.cowList) { const d = Math.hypot(c.x - x, c.z - z); if (d < r) { n++; d0 = Math.min(d0, d); } }
    return { n, d: d0 };
  }

  update(dt, simTime, sunCol, amb, wind) {
    this.t += dt;
    const { m4, q, sc, p } = this._m;
    const up = new THREE.Vector3(0, 1, 0);
    // trains run back and forth with a stop at each end
    for (const tr of this.trains) {
      const run = tr.path.len / tr.speed, cycle = 2 * (run + tr.dwell);
      let u = (simTime + tr.phase) % cycle, s, dir = 1;
      if (u < tr.dwell) s = 0;
      else if (u < tr.dwell + run) s = (u - tr.dwell) * tr.speed;
      else if (u < 2 * tr.dwell + run) { s = tr.path.len; dir = -1; }
      else { s = tr.path.len - (u - 2 * tr.dwell - run) * tr.speed; dir = -1; }
      for (let k = 0; k < tr.cars; k++) {
        const ss = s - dir * (k * 15.2 + 7.5);
        const yaw = this._at(tr.path, ss, p);
        q.setFromAxisAngle(up, yaw - Math.PI / 2);
        sc.set(1, 1, 1);
        m4.compose(p, q, sc);
        tr.im.setMatrixAt(k, m4);
      }
      tr.im.instanceMatrix.needsUpdate = true;
    }
    // cars, both ways along the valley road
    const rp = this.roadPath;
    for (let i = 0; i < 8; i++) {
      const dir = i % 2 ? 1 : -1, sp = 11 + (i * 1.7) % 4;
      let s = ((simTime * sp + i * rp.len / 8) % rp.len);
      if (dir < 0) s = rp.len - s;
      const yaw = this._at(rp, s, p);
      p.x += Math.cos(yaw) * 1.6 * dir; p.z -= Math.sin(yaw) * 1.6 * dir;
      q.setFromAxisAngle(up, yaw - Math.PI / 2 + (dir < 0 ? Math.PI : 0));
      sc.set(1, 1, 1); m4.compose(p, q, sc);
      this.cars.setMatrixAt(i, m4);
    }
    this.cars.instanceMatrix.needsUpdate = true;
    // cows, every half second
    if ((this._cowT = (this._cowT || 0) + dt) > 0.5) { this._placeCows(this._cowT); this._cowT = 0; }
    // birds
    let k = 0;
    for (const f of this.flocks) for (let i = 0; i < f.n; i++) {
      const a = simTime * f.s + f.ph + i * 0.7;
      const rr = f.r * (1 + 0.25 * Math.sin(i * 2.3 + simTime * 0.05));
      p.set(f.cx + Math.cos(a) * rr, f.y + 15 * Math.sin(a * 2 + i) + i * 3, f.cz + Math.sin(a) * rr);
      const ddx = f.s > 0 ? -Math.sin(a) : Math.sin(a), ddz = f.s > 0 ? Math.cos(a) : -Math.cos(a);
      q.setFromAxisAngle(up, Math.atan2(-ddz, ddx));
      const bank = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), f.s > 0 ? -0.35 : 0.35);
      q.multiply(bank);
      sc.setScalar(f.size * (f.n > 1 ? 1 : 2.2));
      m4.compose(p, q, sc);
      this.birds.setMatrixAt(k++, m4);
    }
    this.birds.instanceMatrix.needsUpdate = true;
    // smoke and falls follow the light
    this.smokeMat.uniforms.uSunCol.value.copy(sunCol); this.smokeMat.uniforms.uAmb.value.copy(amb);
    const wk = Math.min(wind[2] || 0, 6) * 0.12;
    this.smokeMat.uniforms.uDrift.value.set(wind[0] * wk, wind[1] * wk);
    for (const fl of this.flags) fl.rotation.y = Math.atan2(-wind[1], wind[0]);
    const ru = this.rivers.material.uniforms, wu = this.world.waterMat.uniforms;
    ru.uSunDir.value.copy(wu.uSunDir.value); ru.uSunCol.value.copy(wu.uSunCol.value);
    ru.uHorizon.value.copy(wu.uHorizon.value); ru.uZenith.value.copy(wu.uZenith.value);
  }
}
