// Lauterbrunnen's trees.
//
// Tree models come from EZ-Tree (Daniel Greenheck, MIT licence), tuned to look like the Norway
// spruce, larch and beech of the Bernese Oberland. Near the camera they are drawn as full 3D
// models; further out as impostors: pictures of the same models baked at load from 8 directions
// and 3 heights, with their normals, so they are lit by the sun like the models. In the detailed
// area every tree stands where the swissSURFACE3D surface model shows one, at its measured
// height; elsewhere they are scattered through the OpenStreetMap forests.

import * as THREE from '../lib/three.module.min.js';
import { Tree } from '../lib/ez-tree/ez-tree.es.js';
import { addWorldShading } from './scene.js';
import { D, inDemo, coverPx } from './lauterbrunnen.js';
import { LOWRES } from './config.js';
import { mulberry32, clamp } from './noise.js';

const deep = (a, b) => { for (const k in b) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) { a[k] = a[k] || {}; deep(a[k], b[k]); } else a[k] = b[k]; } return a; };

// species: 0 spruce, 1 spruce (narrower, other seed), 2 larch, 3 beech
const VARIANTS = [
  { base: 'Pine Large', o: { seed: 44166, branch: { children: { 0: 150 }, length: { 1: 26 }, angle: { 1: 115 }, sections: { 1: 6 }, segments: { 0: 7, 1: 4 } }, leaves: { count: 28, size: 4.2 }, bark: { tint: 0xb8a89a } } },
  { base: 'Pine Large', o: { seed: 913, branch: { children: { 0: 140 }, length: { 0: 70, 1: 21 }, angle: { 1: 118 }, sections: { 1: 6 }, segments: { 0: 7, 1: 4 } }, leaves: { count: 28, size: 4.0 }, bark: { tint: 0xb8a89a } } },
  { base: 'Pine Large', o: { seed: 2741, branch: { children: { 0: 95 }, length: { 1: 22 }, angle: { 1: 100 }, sections: { 1: 6 }, segments: { 0: 7, 1: 4 } }, leaves: { count: 22, size: 3.4, tint: 0xd6f0a0 }, bark: { tint: 0xc0a088 } } },
  { base: 'Ash Large', o: { seed: 515, leaves: { count: 6, size: 3.2, tint: 0xe8ffd0 } } },
];
const AZ = 8, EL = [0.05, 0.62, 1.2];          // impostor views: 8 directions, 3 elevation angles (rad)

function buildModels() {
  const out = [];
  for (const v of VARIANTS) {
    const t = new Tree();
    t.loadPreset(v.base);
    deep(t.options, v.o);
    t.generate();
    const bg = t.branchesMesh.geometry, lg = t.leavesMesh.geometry;
    bg.computeBoundingBox(); lg.computeBoundingBox();
    const H = Math.max(bg.boundingBox.max.y, lg.boundingBox.max.y);
    const s = 1 / H;
    bg.scale(s, s, s); lg.scale(s, s, s);
    // soft, rounded shading for the foliage: normals point out from the trunk
    const p = lg.attributes.position, n = lg.attributes.normal;
    let R = 0;
    for (let i = 0; i < p.count; i++) R = Math.max(R, Math.hypot(p.getX(i), p.getZ(i)));
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z) || 1e-3;
      const nx = x / r * 0.9, nz = z / r * 0.9, ny = 0.35 + 0.4 * (y - 0.5);
      const l = Math.hypot(nx, ny, nz); n.setXYZ(i, nx / l, ny / l, nz / l);
    }
    const bm = t.branchesMesh.material, lm = t.leavesMesh.material;
    out.push({ bg, lg, R: Math.max(R, 0.12), barkMap: bm.map, barkNormal: bm.normalMap, leafMap: lm.map, leafTint: lm.color.clone(), barkTint: bm.color.clone(), tris: (bg.index.count + lg.index.count) / 3 });
  }
  return out;
}

// ------------------------------------------------------------------ impostor baking
const BAKE_VS = `
varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vP = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BAKE_FS = `
uniform sampler2D map; uniform vec3 tint; uniform float mode, alphaTest, R, leaf;
varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){
  vec4 c = texture2D(map, vUv);
  if (leaf > 0.5 && c.a < alphaTest) discard;
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  // a little self-shadowing inside the crown
  float ao = clamp(0.35 + 0.75 * length(vP.xz) / R, 0.0, 1.0) * (0.75 + 0.25 * vP.y);
  if (leaf < 0.5) ao = 0.45;
  if (mode < 0.5) gl_FragColor = vec4(c.rgb * tint, 1.0);
  else gl_FragColor = vec4(n * 0.5 + 0.5, ao);
}`;

function bake(renderer, models, T) {
  const W = AZ * T, H = EL.length * T * models.length;
  const opts = { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true };
  const rtA = new THREE.WebGLRenderTarget(W, H, { ...opts, colorSpace: THREE.SRGBColorSpace });
  const rtN = new THREE.WebGLRenderTarget(W, H, opts);
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  const mk = (map, tint, leaf, mode, R) => new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, tint: { value: tint }, mode: { value: mode }, alphaTest: { value: 0.35 }, R: { value: R }, leaf: { value: leaf } },
    vertexShader: BAKE_VS, fragmentShader: BAKE_FS, side: THREE.DoubleSide });
  const prev = { rt: renderer.getRenderTarget(), cc: renderer.getClearColor(new THREE.Color()), ca: renderer.getClearAlpha(), sc: renderer.autoClear };
  const vp = new THREE.Vector4();
  renderer.autoClear = false;
  for (const [rt, mode] of [[rtA, 0], [rtN, 1]]) {
    renderer.setRenderTarget(rt);
    // clear to the average colour with zero alpha so the mipmaps do not darken at the edges
    renderer.setClearColor(mode ? new THREE.Color(0.5, 0.75, 0.5) : new THREE.Color(0.06, 0.1, 0.04), 0);
    renderer.clear();
    models.forEach((m, vi) => {
      scene.clear();
      const b = new THREE.Mesh(m.bg, mk(m.barkMap, m.barkTint, 0, mode, m.R)), l = new THREE.Mesh(m.lg, mk(m.leafMap, m.leafTint, 1, mode, m.R));
      scene.add(b, l);
      const rs = Math.hypot(0.5, m.R) * 1.02;    // bounding sphere about the crown centre (0, 0.5, 0)
      cam.left = cam.bottom = -rs; cam.right = cam.top = rs; cam.updateProjectionMatrix();
      EL.forEach((el, ei) => {
        for (let a = 0; a < AZ; a++) {
          const az = a / AZ * Math.PI * 2;
          cam.position.set(Math.sin(az) * Math.cos(el) * 4, 0.5 + Math.sin(el) * 4, Math.cos(az) * Math.cos(el) * 4);
          cam.up.set(0, 1, 0); cam.lookAt(0, 0.5, 0);
          const row = vi * EL.length + ei;
          renderer.setViewport(vp.set(a * T, row * T, T, T)); renderer.setScissor(vp); renderer.setScissorTest(true);
          renderer.render(scene, cam);
        }
      });
      b.material.dispose(); l.material.dispose();
    });
  }
  renderer.setScissorTest(false);
  renderer.setRenderTarget(prev.rt); renderer.setClearColor(prev.cc, prev.ca); renderer.autoClear = prev.sc;
  return { albedo: rtA.texture, normal: rtN.texture, rows: EL.length * models.length };
}

// impostor vertex shader: a camera-facing card, with the baked view nearest to the camera's
const IMP_HEAD = `
attribute vec4 aTree;   // x, y, z, height
attribute vec3 aInfo;   // variant, yaw, width scale
uniform float uRows, uAz, uNearR, uFarR; uniform vec3 uRs[4]; uniform float uEl[3];
varying vec2 vUvA, vUvB; varying float vBlend, vFade; varying mat3 vRot;
`;
const IMP_MAIN = `
  float hgt = aTree.w; int vi = int(aInfo.x + 0.5); float yaw = aInfo.y;
  float rs = uRs[vi].x;
  vec3 ctr = aTree.xyz + vec3(0.0, 0.5 * hgt, 0.0);
  vec3 toCam = cameraPosition - ctr; float dist = length(toCam); vec3 vd = toCam / dist;
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), vd) + vec3(1e-5, 0.0, 0.0));
  vec3 up = cross(vd, right);
  // view direction in the tree's own frame
  float cy = cos(yaw), sy = sin(yaw);
  vec3 lv = vec3(cy * vd.x - sy * vd.z, vd.y, sy * vd.x + cy * vd.z);
  float az = atan(lv.x, lv.z); if (az < 0.0) az += 6.2831853;
  float fa = az / 6.2831853 * uAz; float a0 = floor(fa); float ab = fa - a0;
  float el = asin(clamp(lv.y, -1.0, 1.0));
  float er = el < 0.5 * (uEl[0] + uEl[1]) ? 0.0 : (el < 0.5 * (uEl[1] + uEl[2]) ? 1.0 : 2.0);
  float row = float(vi) * 3.0 + er;
  vec2 corner = position.xy;               // -1..1
  vec2 cuv = corner * 0.5 + 0.5;
  vUvA = vec2((mod(a0, uAz) + cuv.x) / uAz, (row + cuv.y) / uRows);
  vUvB = vec2((mod(a0 + 1.0, uAz) + cuv.x) / uAz, (row + cuv.y) / uRows);
  vBlend = ab;
  vFade = smoothstep(uNearR - 6.0, uNearR + 6.0, dist) * (1.0 - smoothstep(uFarR * 0.85, uFarR, dist));
  vec3 transformed = ctr + (right * corner.x * aInfo.z + up * corner.y) * rs * hgt;
  vRot = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
`;

export class SwissTrees {
  constructor(world) {
    this.world = world; const S = world.scene, T = world.terrain;
    const t0 = performance.now();
    this.models = buildModels();
    this.imp = bake(world.renderer, this.models, LOWRES ? 128 : 256);
    this.bakeMs = performance.now() - t0;
    // tree lists in 500 m tiles
    this.tiles = new Map();
    this._demoTrees();
    // materials
    this.impMat = this._impostorMaterial();
    this.meshMats = this.models.map((m) => this._meshMaterials(m));
    // near models: instanced, rebuilt as the camera moves
    this.near = this.models.map((m, i) => {
      const n = 1400;
      const b = new THREE.InstancedMesh(m.bg, this.meshMats[i].bark, n), l = new THREE.InstancedMesh(m.lg, this.meshMats[i].leaf, n);
      for (const im of [b, l]) { im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; S.add(im); }
      return { b, l, n };
    });
    this.tileMeshes = new Map();
    this.lastPos = new THREE.Vector3(1e9, 0, 0);
    this.setQuality('high');
    // the flight model's tree collisions use these trees
    world.terrain.treeSource = (x, z, r) => this.treesAround(x, z, r);
  }

  treesAround(x, z, r) {
    const out = [];
    for (let i = Math.floor((x - r - 10) / 500); i <= Math.floor((x + r + 10) / 500); i++) for (let j = Math.floor((z - r - 10) / 500); j <= Math.floor((z + r + 10) / 500); j++) {
      const t = this._tile(i, j);
      this._fill(t);
      const L = t.list;
      for (let o = 0; o < L.length; o += 7) {
        const cr = this.models[L[o + 4]].R * L[o + 3] * L[o + 6];
        const dx = L[o] - x, dz = L[o + 2] - z;
        if (dx * dx + dz * dz < (r + cr) * (r + cr)) out.push({ x: L[o], y: L[o + 1], z: L[o + 2], h: L[o + 3], r: cr, conifer: L[o + 4] < 3 });
      }
    }
    return out;
  }

  setQuality(q) {
    this.q = q;
    this.nearR = { phone: 0, low: 25, medium: 40, high: 60 }[q] ?? 40;
    this.farR = { phone: 1300, low: 1800, medium: 2600, high: 3600 }[q] ?? 2600;
    this.impMat.uniforms.uNearR.value = this.nearR; this.impMat.uniforms.uFarR.value = this.farR;
    this.lastPos.set(1e9, 0, 0);
  }

  _tile(ix, iz) {
    const key = ix * 1000 + iz;
    let t = this.tiles.get(key);
    if (!t) { t = { ix, iz, list: [], built: false }; this.tiles.set(key, t); }
    return t;
  }
  _demoTrees() {
    const dv = new DataView(D.treesBin), n = D.treesBin.byteLength / 8, dm = D.DEMO, T = this.world.terrain;
    const r = mulberry32(99);
    for (let i = 0; i < n; i++) {
      const x = dm.x0 + dv.getUint16(i * 8, true) / 65535 * (dm.x1 - dm.x0), z = dm.z0 + dv.getUint16(i * 8 + 2, true) / 65535 * (dm.z1 - dm.z0);
      const h = dv.getUint8(i * 8 + 4) / 4, sp = dv.getUint8(i * 8 + 6);
      if (h < 3) continue;
      const v = sp === 0 ? (r() < 0.5 ? 0 : 1) : sp === 1 ? 2 : 3;
      this._tile(Math.floor(x / 500), Math.floor(z / 500)).list.push(x, T.height(x, z) - 0.3, z, h * 1.05, v, r() * 6.283, 0.9 + 0.2 * r());
    }
    for (const t of this.tiles.values()) t.built = true;
  }
  // outside the detailed area: scatter trees through the mapped forests, on demand
  _fill(t) {
    if (t.built) return;
    t.built = true;
    const T = this.world.terrain, x0 = t.ix * 500, z0 = t.iz * 500, r = mulberry32(t.ix * 7919 + t.iz * 104729 + 7);
    const sp = 7;
    for (let a = 0; a < 500; a += sp) for (let b = 0; b < 500; b += sp) {
      const x = x0 + a + r() * sp, z = z0 + b + r() * sp, r1 = r(), r2 = r(), r3 = r();
      if (Math.abs(x) > D.size / 2 - 5 || Math.abs(z) > D.size / 2 - 5 || inDemo(x, z)) continue;
      const [f, rk] = coverPx(x, z);
      if (rk > 100 || r1 > f / 255 * 0.85) continue;
      const y = T.height(x, z);
      if (y > 2150) continue;
      const broad = y < 1150 && r2 < 0.3, larch = y > 1450 && r2 > 0.6;
      const h = (broad ? 14 + r3 * 12 : 16 + r3 * 18) * (1 - clamp((y - 1700) / 900, 0, 0.5));
      t.list.push(x, y - 0.3, z, h, broad ? 3 : larch ? 2 : (r3 < 0.5 ? 0 : 1), r1 * 40 % 6.283, 0.9 + 0.2 * r2);
    }
  }

  _impostorMaterial() {
    const rs = this.models.map((m) => new THREE.Vector3(Math.hypot(0.5, m.R) * 1.02, 0, 0));
    const m = new THREE.MeshStandardMaterial({ map: this.imp.albedo, roughness: 0.85, metalness: 0, alphaTest: 0.42, side: THREE.DoubleSide });
    addWorldShading(m, {});
    const inner = m.onBeforeCompile;
    const u = { uRows: { value: this.imp.rows }, uAz: { value: AZ }, uNearR: { value: 60 }, uFarR: { value: 3000 }, uRs: { value: rs }, uEl: { value: EL }, tImpN: { value: this.imp.normal } };
    m.uniforms = u;
    m.onBeforeCompile = (sh) => {
      inner(sh);
      Object.assign(sh.uniforms, u);
      sh.vertexShader = IMP_HEAD + sh.vertexShader
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n')
        .replace('#include <begin_vertex>', IMP_MAIN)
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;')
        .replace('vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;', 'vWPos = transformed;')
        .replace('vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vWPos = transformed;');
      sh.fragmentShader = 'uniform sampler2D tImpN; varying vec2 vUvA, vUvB; varying float vBlend, vFade; varying mat3 vRot;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `
          vec4 ca = texture2D(map, vUvA), cb = texture2D(map, vUvB);
          vec4 texelColor = mix(ca, cb, vBlend);
          float cov = texelColor.a * vFade;
          // dither the hand-over to the 3D models
          float dth = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          if (cov < 0.42 || (vFade < 0.999 && dth > vFade)) discard;
          diffuseColor.rgb *= texelColor.rgb / max(texelColor.a, 0.4);
          vec4 nA = texture2D(tImpN, vUvA), nB = texture2D(tImpN, vUvB);
          vec4 nTex = mix(nA, nB, vBlend);
          float impAO = nTex.a / max(texelColor.a, 0.4);`)
        .replace('#include <alphatest_fragment>', '')
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
          vec3 wnI = normalize(vRot * (nTex.rgb / max(texelColor.a, 0.4) * 2.0 - 1.0));
          normal = normalize((viewMatrix * vec4(wnI, 0.0)).xyz);`)
        .replace('#include <normal_fragment_maps>', '')
        .replace('#include <aomap_fragment>', `
          reflectedLight.indirectDiffuse *= impAO; reflectedLight.directDiffuse *= mix(1.0, impAO, 0.5);`);
    };
    m.customProgramCacheKey = () => 'swissImp';
    return m;
  }

  _meshMaterials(m) {
    const sway = `
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
        float k = position.y * position.y;
        float g = 0.6 + 0.4 * sin(uTime * 0.9 + ph * 0.3);
        transformed.xz += uWind * 0.35 * k * g * (0.8 + 0.2 * sin(uTime * 2.7 + ph)) / max(instanceMatrix[1][1], 1.0) * 2.0;
      #endif`;
    const mk = (opts, leaf) => {
      const mat = addWorldShading(new THREE.MeshStandardMaterial(opts), {});
      const inner = mat.onBeforeCompile;
      mat.onBeforeCompile = (sh) => {
        inner(sh);
        sh.vertexShader = 'uniform float uTime; uniform vec2 uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + sway);
        if (leaf) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // light through the needles and leaves
          float tr = pow(max(dot(normalize(vWPos - cameraPosition), uCloudSun), 0.0), 4.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * tr * 0.6 * cloudShade();`);
      };
      mat.customProgramCacheKey = () => 'swissTreeMesh' + (leaf ? 'l' : 'b');
      return mat;
    };
    return {
      bark: mk({ map: m.barkMap, normalMap: m.barkNormal, color: m.barkTint, roughness: 0.9 }, false),
      leaf: mk({ map: m.leafMap, color: m.leafTint, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8 }, true),
    };
  }

  _tileMesh(t) {
    let m = this.tileMeshes.get(t);
    if (m !== undefined) return m;
    if (this._budget-- <= 0) return null;          // a few new tiles per frame, so loading does not stall
    this._fill(t);
    const n = t.list.length / 7;
    if (!n) { this.tileMeshes.set(t, null); return null; }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const A = new Float32Array(n * 4), B = new Float32Array(n * 3);
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      A.set([t.list[o], t.list[o + 1], t.list[o + 2], t.list[o + 3]], i * 4);
      B.set([t.list[o + 4], t.list[o + 5], t.list[o + 6]], i * 3);
      lo = Math.min(lo, t.list[o + 1]); hi = Math.max(hi, t.list[o + 1] + t.list[o + 3]);
    }
    g.setAttribute('aTree', new THREE.InstancedBufferAttribute(A, 4));
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(B, 3));
    g.instanceCount = n;
    m = new THREE.Mesh(g, this.impMat);
    m.frustumCulled = false;
    m.userData.box = new THREE.Box3(new THREE.Vector3(t.ix * 500 - 20, lo - 5, t.iz * 500 - 20), new THREE.Vector3(t.ix * 500 + 520, hi + 5, t.iz * 500 + 520));
    this.world.scene.add(m);
    this.tileMeshes.set(t, m);
    return m;
  }

  update(camera) {
    const cp = camera.position;
    if (!this._fr) { this._fr = new THREE.Frustum(); this._pm = new THREE.Matrix4(); }
    this._fr.setFromProjectionMatrix(this._pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // impostor tiles in range
    const R = this.farR, i0 = Math.floor((cp.x - R) / 500), i1 = Math.floor((cp.x + R) / 500), j0 = Math.floor((cp.z - R) / 500), j1 = Math.floor((cp.z + R) / 500);
    const seen = new Set();
    this._budget = this._first ? 3 : 1e9; this._first = true;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const dx = Math.max(i * 500 - cp.x, 0, cp.x - i * 500 - 500), dz = Math.max(j * 500 - cp.z, 0, cp.z - j * 500 - 500);
      if (Math.hypot(dx, dz) > R) continue;
      if (Math.abs(i * 500 + 250) > D.size / 2 + 250 || Math.abs(j * 500 + 250) > D.size / 2 + 250) continue;
      const m = this._tileMesh(this._tile(i, j));
      if (!m) continue;
      seen.add(m);
      m.visible = this._fr.intersectsBox(m.userData.box);
    }
    for (const m of this.tileMeshes.values()) if (m && !seen.has(m)) m.visible = false;
    // near 3D models
    if (cp.distanceTo(this.lastPos) > 12) {
      this.lastPos.copy(cp);
      const NR = this.nearR + 8;
      const counts = this.near.map(() => 0);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
      if (NR > 8) for (let i = Math.floor((cp.x - NR) / 500); i <= Math.floor((cp.x + NR) / 500); i++) for (let j = Math.floor((cp.z - NR) / 500); j <= Math.floor((cp.z + NR) / 500); j++) {
        const t = this.tiles.get(i * 1000 + j);
        if (!t) continue;
        this._fill(t);
        const L = t.list;
        for (let o = 0; o < L.length; o += 7) {
          const dx = L[o] - cp.x, dz = L[o + 2] - cp.z, dy = L[o + 1] + L[o + 3] * 0.5 - cp.y;
          if (dx * dx + dy * dy + dz * dz > NR * NR) continue;
          const v = L[o + 4], nm = this.near[v];
          if (counts[v] >= nm.n) continue;
          const h = L[o + 3];
          q.setFromAxisAngle(up, L[o + 5]); sc.set(h * L[o + 6], h, h * L[o + 6]); p.set(L[o], L[o + 1], L[o + 2]);
          m4.compose(p, q, sc);
          nm.b.setMatrixAt(counts[v], m4); nm.l.setMatrixAt(counts[v], m4);
          counts[v]++;
        }
      }
      this.near.forEach((nm, v) => {
        nm.b.count = nm.l.count = counts[v];
        nm.b.instanceMatrix.needsUpdate = nm.l.instanceMatrix.needsUpdate = true;
      });
      this.nearCount = counts.reduce((a, b) => a + b, 0);
    }
  }
}
