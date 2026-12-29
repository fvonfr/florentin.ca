// Roads, paths, railways and bridges from OpenStreetMap, draped on the terrain, and the routes
// that trains and cars follow (shortest paths through the mapped network between stations).

import * as THREE from '../lib/three.module.min.js';
import { addWorldShading } from './scene.js';
import { D, inDemo } from './lauterbrunnen.js';
import { clamp } from './noise.js';

const TEX = (n) => new URL(`../data/lauterbrunnen/tex/${n}`, import.meta.url);
function tex(n, srgb) {
  const t = new THREE.TextureLoader().load(TEX(n));
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

// a ribbon along a line; on bridges the deck runs straight between the two ends
function ribbon(T, pts, w, lift, bridge, out) {
  const P = resample(pts, 3.5), n = P.length;
  const Y = P.map(([x, z]) => T.height(x, z));
  if (bridge) {
    const y0 = Y[0], y1 = Y[n - 1];
    let s = 0; const S = [0];
    for (let i = 1; i < n; i++) { s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); S.push(s); }
    for (let i = 0; i < n; i++) Y[i] = Math.max(y0 + (y1 - y0) * S[i] / s, Y[i] - 50) + 0.4;
  }
  let s = 0;
  const base = out.P.length / 3;
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    if (i) s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    for (const k of [-1, 1]) {
      const x = P[i][0] - dz * w / 2 * k, z = P[i][1] + dx * w / 2 * k;
      const y = bridge ? Y[i] : Math.max(Y[i], T.height(x, z)) + lift;
      out.P.push(x, y, z); out.UV.push(k < 0 ? 0 : 1, s); out.W.push(w);
    }
    if (i) { const v = base + i * 2; out.I.push(v - 2, v, v - 1, v - 1, v, v + 1); }
  }
  if (bridge) out.bridges.push(P.map((p, i) => [p[0], Y[i], p[1]]));
  return P.map((p, i) => [p[0], Y[i] + (bridge ? 0 : lift), p[1]]);
}
function geom(o) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(o.P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(o.UV, 2));
  g.setAttribute('aW', new THREE.Float32BufferAttribute(o.W, 1));
  g.setIndex(o.I); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

// bridge decks and parapets
function bridgeGeometry(list, w) {
  const P = [], I = [];
  const quad = (a, b, c, d) => { const v = P.length / 3; P.push(...a, ...b, ...c, ...d); I.push(v, v + 1, v + 2, v, v + 2, v + 3); };
  for (const L of list) for (let i = 0; i < L.length - 1; i++) {
    const a = L[i], b = L[i + 1];
    let dx = b[0] - a[0], dz = b[2] - a[2]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const nx = -dz * (w / 2 + 0.3), nz = dx * (w / 2 + 0.3);
    for (const s of [-1, 1]) {
      // parapet and the side of the deck
      quad([a[0] + nx * s, a[1] - 1.2, a[2] + nz * s], [b[0] + nx * s, b[1] - 1.2, b[2] + nz * s], [b[0] + nx * s, b[1] + 1.0, b[2] + nz * s], [a[0] + nx * s, a[1] + 1.0, a[2] + nz * s]);
    }
    quad([a[0] - nx, a[1] - 1.2, a[2] - nz], [b[0] - nx, b[1] - 1.2, b[2] - nz], [b[0] + nx, b[1] - 1.2, b[2] + nz], [a[0] + nx, a[1] - 1.2, a[2] + nz]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
  return g;
}

function lineMaterial(map, nmap, kind) {
  const m = addWorldShading(new THREE.MeshStandardMaterial({ map, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), {});
  const inner = m.onBeforeCompile;
  m.onBeforeCompile = (sh) => {
    inner(sh);
    sh.vertexShader = 'attribute float aW; varying float vW; varying vec2 vUv3;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvW = aW; vUv3 = uv;');
    sh.fragmentShader = 'varying float vW; varying vec2 vUv3;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
      vec2 tuv = vec2(vUv3.x * vW, vUv3.y) / ${kind === 'rail' ? '3.0' : '3.5'};
      ${kind === 'rail' ? `
        // ballast, sleepers and two rails (and a rack rail on the mountain lines)
        float xm = vUv3.x * vW - vW * 0.5;
        vec3 c = texture2D(map, tuv).rgb * vec3(0.8, 0.78, 0.76);
        float sl = step(abs(xm), 1.0) * step(0.55, fract(vUv3.y / 0.65));
        c = mix(c, vec3(0.2, 0.15, 0.1), sl);
        float rl = step(abs(abs(xm) - 0.5), 0.04);
        c = mix(c, vec3(0.42, 0.4, 0.38), rl);
        float edge = smoothstep(0.0, 0.12, min(vUv3.x, 1.0 - vUv3.x));
        diffuseColor.rgb *= c; diffuseColor.a = edge;` : `
        vec3 c = texture2D(map, tuv).rgb;
        float x = vUv3.x * vW;
        // white edge lines on the main roads, grass down the middle of farm tracks
        float line = step(6.0, vW) * (step(abs(x - 0.35), 0.07) + step(abs(x - vW + 0.35), 0.07)) * step(0.3, fract(vUv3.y / 9.0) + 0.75);
        c = mix(c, vec3(0.85, 0.85, 0.82), line);
        float grass = step(vW, 3.2) * step(2.6, vW) * smoothstep(0.32, 0.4, vUv3.x) * smoothstep(0.68, 0.6, vUv3.x);
        c = mix(c, vec3(0.16, 0.2, 0.07), grass * 0.85);
        float edge = smoothstep(0.0, 0.1, min(vUv3.x, 1.0 - vUv3.x));
        diffuseColor.rgb *= c; diffuseColor.a = edge;`}`);
  };
  m.transparent = true; m.depthWrite = false;
  m.customProgramCacheKey = () => 'swissLine' + kind;
  return m;
}

// ------------------------------------------------------------------ routes through the network
function graph(lines) {
  const key = (p) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  const nodes = new Map(), adj = new Map();
  const add = (p) => { const k = key(p); if (!nodes.has(k)) { nodes.set(k, p); adj.set(k, []); } return k; };
  for (const l of lines) for (let i = 0; i < l.p.length - 1; i++) {
    const a = add(l.p[i]), b = add(l.p[i + 1]), w = Math.hypot(l.p[i + 1][0] - l.p[i][0], l.p[i + 1][1] - l.p[i][1]) * (l.svc ? 4 : 1);
    adj.get(a).push([b, w]); adj.get(b).push([a, w]);
  }
  return { nodes, adj };
}
export function route(lines, from, to) {
  const { nodes, adj } = graph(lines);
  const near = (q) => { let b = null, bd = 1e18; for (const [k, p] of nodes) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < bd) { bd = d; b = k; } } return b; };
  const s = near(from);
  const dist = new Map([[s, 0]]), prev = new Map(), done = new Set();
  const heap = [[0, s]];
  const push = (e) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, k] = pop();
    if (done.has(k)) continue; done.add(k);
    for (const [n, w] of adj.get(k)) {
      const nd = d + w;
      if (nd < (dist.get(n) ?? 1e18)) { dist.set(n, nd); prev.set(n, k); push([nd, n]); }
    }
  }
  // the end: the reached node nearest the target (stations of two lines can be separate networks)
  let t = null, td = 1e18;
  for (const k of done) { const p = nodes.get(k), d = (p[0] - to[0]) ** 2 + (p[1] - to[1]) ** 2; if (d < td) { td = d; t = k; } }
  if (!t || td > 400 * 400 || !prev.has(t)) return null;
  const path = [nodes.get(t)];
  for (let k = t; prev.has(k); k = prev.get(k)) path.push(nodes.get(prev.get(k)));
  return path.reverse();
}

export function buildLines(world) {
  const T = world.terrain, S = world.scene, osm = D.osm;
  const roads = { P: [], UV: [], W: [], I: [], bridges: [] }, tracks = { P: [], UV: [], W: [], I: [], bridges: [] }, rails = { P: [], UV: [], W: [], I: [], bridges: [] };
  const half = D.size / 2 - 20;
  const ok = (p) => p.every(([x, z]) => Math.abs(x) < half && Math.abs(z) < half);
  for (const r of osm.roads) {
    if (!ok(r.p)) continue;
    const paved = ['secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian', 'primary'].includes(r.k) || (r.k === 'service' && r.s !== 'gravel' && r.s !== 'unpaved');
    if (r.w < 2.5 && !inDemo(r.p[0][0], r.p[0][1])) continue;          // footpaths only in the detailed area
    ribbon(T, r.p, r.w, 0.18, !!r.b && r.w > 2, paved ? roads : tracks);
  }
  for (const r of osm.rails) {
    if (!ok(r.p) || r.k === 'funicular' || r.t) continue;          // tunnels are used for routes only
    ribbon(T, r.p, 3.2, 0.22, !!r.b, rails);
  }
  const asph = tex('asphalt_02.jpg', true), grav = tex('gravel_stones.jpg', true);
  const meshes = [];
  for (const [o, mat] of [[roads, lineMaterial(asph, null, 'road')], [tracks, lineMaterial(grav, null, 'track')], [rails, lineMaterial(grav, null, 'rail')]]) {
    if (!o.I.length) continue;
    const m = new THREE.Mesh(geom(o), mat); m.receiveShadow = true; m.renderOrder = 1; S.add(m); meshes.push(m);
  }
  const bmat = addWorldShading(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.55, 0.54, 0.52, THREE.SRGBColorSpace), roughness: 0.9, side: THREE.DoubleSide }), {});
  for (const o of [roads, rails]) if (o.bridges.length) { const m = new THREE.Mesh(bridgeGeometry(o.bridges, o === rails ? 3.2 : 6), bmat); m.castShadow = m.receiveShadow = true; S.add(m); }
  // routes for trains and cars
  const st = Object.fromEntries(osm.stations.map((s) => [s.n, [s.x, s.z]]));
  const main = osm.rails.filter((r) => r.k === 'narrow_gauge');
  const trains = [];
  const add = (name, a, b, cfg) => {
    if (!st[a] || !st[b]) return;
    const p = route(main, st[a], st[b]);
    if (p && p.length > 4) trains.push({ name, pts: resample(p, 6), ...cfg });
  };
  add('BOB', 'Zweilütschinen', 'Lauterbrunnen', { kind: 'bob' });
  add('WAB', 'Lauterbrunnen', 'Wengen', { kind: 'wab' });
  add('BLM', 'Grütschalp', 'Mürren', { kind: 'blm' });
  const sec = osm.roads.filter((r) => r.k === 'secondary' || r.k === 'tertiary' || r.k === 'unclassified');
  const valleyRoad = route(sec, [-1160, -6030], [-900, 3760]);
  return { meshes, trains, road: valleyRoad ? resample(valleyRoad, 6) : null };
}
