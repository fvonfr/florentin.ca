// Lauterbrunnen ground, drawn on the GPU from height textures.
//
// Two levels: the 16 km core at 15.6 m and the detailed area around the village and Staubbach at
// 4 m. Both use shared flat grids whose vertices are lifted in the vertex shader from the height
// textures, with three levels of detail per chunk chosen by distance; skirts hide the cracks
// between levels. The surface colour is the swisstopo aerial photo, given texture and relief up
// close by Poly Haven detail materials (grass, forest floor, limestone, scree, snow) picked from
// the OpenStreetMap land cover, the slope and the height; far away it is the photo alone.

import * as THREE from '../lib/three.module.min.js';
import { addWorldShading } from './scene.js';
import { D } from './lauterbrunnen.js';
import { LOWRES } from './config.js';

// mean linear colour of each detail layer (from tools/prep_textures.py), for colour transfer
const MEANS = [[79, 61, 21], [106, 89, 67], [133, 123, 113], [140, 129, 116], [165, 165, 167], [144, 135, 93]]
  .map((c) => c.map((v) => Math.pow(v / 255, 2.2)));

function heightTexture(arr, w, h) {
  const t = new THREE.DataTexture(arr, w, h, THREE.RedFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
function arrayTexture(img, srgb) {
  const size = img.w, layers = img.h / img.w;
  const t = new THREE.DataArrayTexture(new Uint8Array(img.px.buffer.slice(0)), size, size, layers);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
function bitmapTexture(bmp, srgb) {
  const t = new THREE.Texture(bmp);
  t.flipY = false; t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// a unit grid of n cells (0..1 in x and z) with a skirt around it (skirt vertices have y = -1)
function gridGeometry(n) {
  const P = [], I = [];
  const v = (a, b) => a * (n + 1) + b;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) P.push(i / n, 0, j / n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = v(j, i), b = a + 1, c = a + n + 1, d = c + 1;
    if ((i + j) & 1) I.push(a, c, b, b, c, d); else I.push(a, c, d, a, d, b);
  }
  // skirts: one row of dropped vertices around the edge
  const edge = [];
  for (let i = 0; i < n; i++) edge.push(v(0, i));
  for (let j = 0; j < n; j++) edge.push(v(j, n));
  for (let i = n; i > 0; i--) edge.push(v(n, i));
  for (let j = n; j > 0; j--) edge.push(v(j, 0));
  const base = P.length / 3;
  for (const e of edge) P.push(P[e * 3], -1, P[e * 3 + 2]);
  for (let k = 0; k < edge.length; k++) {
    const a = edge[k], b = edge[(k + 1) % edge.length], c = base + k, d = base + (k + 1) % edge.length;
    I.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(P.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(I);
  return g;
}

const VS_HEAD = `
uniform highp sampler2D tH; uniform vec4 uHInfo; uniform vec2 uHSize; uniform float uStride;
varying vec3 vNrm; varying float vSkirt;
float hAt(ivec2 c){ c = clamp(c, ivec2(0), ivec2(uHSize) - 1); return texelFetch(tH, c, 0).r; }
`;
const VS_MAIN = `
  vec3 wp0 = (modelMatrix * vec4(position.x, 0.0, position.z, 1.0)).xyz;
  vec2 gcf = (wp0.xz - uHInfo.xy) / uHInfo.z;
  ivec2 gc = ivec2(floor(gcf + 0.5));
  float hh = hAt(gc);
  int s = int(uStride);
  float hl = hAt(gc - ivec2(s, 0)), hr = hAt(gc + ivec2(s, 0)), hd = hAt(gc - ivec2(0, s)), hu = hAt(gc + ivec2(0, s));
  vNrm = normalize(vec3(hl - hr, 2.0 * uHInfo.z * uStride, hd - hu));
  vSkirt = position.y < -0.5 ? 1.0 : 0.0;
  vec3 objectNormal = vNrm;
`;

export class SwissTerrain {
  constructor(world) {
    this.world = world;
    const S = world.scene;
    const demo = D.DEMO;
    this.texH = { core: heightTexture(D.core, D.N, D.N), demo: heightTexture(D.demo, D.demoW, D.demoH) };
    const img = D.img;
    this.tex = {
      orthoC: bitmapTexture(img.orthoC, true), orthoD: bitmapTexture(img.orthoD, true), coverD: bitmapTexture(img.coverD, false),
      detail: arrayTexture(img.terrain, true), detailN: arrayTexture(img.terrainN, false),
    };
    this.tex.coverD.minFilter = THREE.LinearFilter; this.tex.coverD.generateMipmaps = false;
    const coverC = new THREE.Texture(); // core land cover from the decoded pixels
    {
      const C = D.cover, a = new Uint8Array(C.px.buffer.slice(0));
      const t = new THREE.DataTexture(a, C.w, C.h, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
      this.tex.coverC = t;
    }
    this.uniforms = {
      tOrthoC: { value: this.tex.orthoC }, tOrthoD: { value: this.tex.orthoD }, tCoverC: { value: this.tex.coverC }, tCoverD: { value: this.tex.coverD },
      tDet: { value: this.tex.detail }, tDetN: { value: this.tex.detailN },
      uDemo: { value: new THREE.Vector4(demo.x0, demo.z0, demo.x1, demo.z1) }, uCore: { value: new THREE.Vector2(-D.size / 2, D.size) },
      uMeans: { value: MEANS.map((m) => new THREE.Vector3(...m)) },
      uDetailFar: { value: LOWRES ? 500 : 900 },
    };
    this.mats = { core: this._material('core'), demo: this._material('demo') };
    // chunks
    this.geo = [64, 32, 16].map((n) => gridGeometry(n));          // core: 1000 m chunks of 15.6 m cells
    this.geoD = [100, 50, 25].map((n) => gridGeometry(n));       // demo: 400 m chunks of 4 m cells
    this.chunks = [];
    this.group = new THREE.Group();
    const half = D.size / 2;
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const x0 = -half + i * 1000, z0 = -half + j * 1000;
      if (x0 >= demo.x0 && x0 + 1000 <= demo.x1 && z0 >= demo.z0 && z0 + 1000 <= demo.z1) continue;
      this._chunk(x0, z0, 1000, 'core');
    }
    for (let j = 0; j < (demo.z1 - demo.z0) / 400; j++) for (let i = 0; i < (demo.x1 - demo.x0) / 400; i++)
      this._chunk(demo.x0 + i * 400, demo.z0 + j * 400, 400, 'demo');
    S.add(this.group);
    this.frustum = new THREE.Frustum(); this._m = new THREE.Matrix4();
    this.lodScale = 1;
  }

  _chunk(x0, z0, size, kind) {
    const geos = kind === 'core' ? this.geo : this.geoD;
    // height range of the chunk for culling
    let lo = 1e9, hi = -1e9;
    for (let a = 0; a <= 8; a++) for (let b = 0; b <= 8; b++) {
      const h = this.world.terrain.height(x0 + size * a / 8, z0 + size * b / 8);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    const meshes = geos.map((g, lvl) => {
      const m = new THREE.Mesh(g, this.mats[kind][lvl]);
      m.position.set(x0, 0, z0); m.scale.set(size, 1, size);
      m.frustumCulled = false; m.receiveShadow = true; m.visible = false; m.matrixAutoUpdate = false; m.updateMatrix();
      this.group.add(m);
      return m;
    });
    this.chunks.push({ x0, z0, size, kind, meshes, box: new THREE.Box3(new THREE.Vector3(x0, lo - 20, z0), new THREE.Vector3(x0 + size, hi + 5, z0 + size)), lvl: -1 });
  }

  _material(kind) {
    const isCore = kind === 'core';
    const N = isCore ? D.N : D.demoW, H = isCore ? D.N : D.demoH;
    const info = isCore ? new THREE.Vector4(-D.size / 2, -D.size / 2, D.cell, 0) : new THREE.Vector4(D.DEMO.x0, D.DEMO.z0, D.DEMO.cell, 0);
    return [1, 2, 4].map((stride) => {
      const m = addWorldShading(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), {});
      const inner = m.onBeforeCompile;
      m.onBeforeCompile = (sh) => {
        inner(sh);
        Object.assign(sh.uniforms, this.uniforms, { tH: { value: isCore ? this.texH.core : this.texH.demo }, uHInfo: { value: info }, uHSize: { value: new THREE.Vector2(N, H) }, uStride: { value: stride } });
        sh.vertexShader = VS_HEAD + sh.vertexShader
          .replace('#include <beginnormal_vertex>', VS_MAIN)
          .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position.x, hh - vSkirt * 18.0, position.z);');
        sh.fragmentShader = FS_HEAD + sh.fragmentShader
          .replace('#include <map_fragment>', FS_ALBEDO)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.82 + 0.18 * dRough;')
          .replace('#include <normal_fragment_maps>', FS_NORMAL)
          // grass and rock are matt: keep the sky's sheen off the dark ground
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectSpecular *= 0.22; reflectedLight.directSpecular *= 0.45;');
      };
      m.customProgramCacheKey = () => 'swissT' + kind + stride;
      return m;
    });
  }

  update(camera, quality) {
    const f = this.frustum, cp = camera.position;
    f.setFromProjectionMatrix(this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const k = { phone: 0.6, low: 0.75, medium: 1, high: 1.35 }[quality] || 1;
    for (const c of this.chunks) {
      const vis = f.intersectsBox(c.box);
      const dx = Math.max(c.box.min.x - cp.x, 0, cp.x - c.box.max.x), dz = Math.max(c.box.min.z - cp.z, 0, cp.z - c.box.max.z);
      const dy = Math.max(c.box.min.y - cp.y, 0, cp.y - c.box.max.y);
      const d = Math.hypot(dx, dy, dz) / k;
      const lvl = c.kind === 'core' ? (d < 2500 ? 0 : d < 6000 ? 1 : 2) : (d < 700 ? 0 : d < 1800 ? 1 : 2);
      c.meshes.forEach((m, i) => { m.visible = vis && i === lvl; });
    }
  }
}

const FS_HEAD = `
uniform sampler2D tOrthoC, tOrthoD, tCoverC, tCoverD;
uniform highp sampler2DArray tDet, tDetN;
uniform vec4 uDemo; uniform vec2 uCore; uniform vec3 uMeans[6]; uniform float uDetailFar;
varying vec3 vNrm; varying float vSkirt;
vec3 dAlb; float dRough; vec3 dN; float wSum;
vec3 triRock(int layer, vec3 p, vec3 bw, float sc, out vec3 nrm, out float rough){
  vec4 a = texture(tDet, vec3(p.zy / sc, float(layer))), b = texture(tDet, vec3(p.xz / sc, float(layer))), c = texture(tDet, vec3(p.xy / sc, float(layer)));
  vec4 na = texture(tDetN, vec3(p.zy / sc, float(layer))), nb = texture(tDetN, vec3(p.xz / sc, float(layer))), nc = texture(tDetN, vec3(p.xy / sc, float(layer)));
  vec4 n4 = na * bw.x + nb * bw.y + nc * bw.z;
  nrm = vec3(n4.rg * 2.0 - 1.0, 1.0); rough = n4.b;
  return (a * bw.x + b * bw.y + c * bw.z).rgb;
}
`;

// colour: aerial photo, with detail textures transferred onto it near the camera
const FS_ALBEDO = `
  vec2 gp = vWPos.xz;
  vec2 duv = (gp - uDemo.xy) / (uDemo.zw - uDemo.xy);
  vec2 cuv = (gp - uCore.x) / uCore.y;
  float inD = step(0.0, duv.x) * step(duv.x, 1.0) * step(0.0, duv.y) * step(duv.y, 1.0);
  float edgeD = min(min(duv.x, 1.0 - duv.x) * (uDemo.z - uDemo.x), min(duv.y, 1.0 - duv.y) * (uDemo.w - uDemo.y));
  float wD = inD * smoothstep(0.0, 60.0, edgeD);
  vec3 photo = mix(texture(tOrthoC, cuv).rgb, texture(tOrthoD, duv).rgb, wD);
  // on steep faces the photo is smeared down the wall: use a blurred copy, toned to limestone
  vec3 photoBlur = mix(textureLod(tOrthoC, cuv, 4.0).rgb, textureLod(tOrthoD, duv, 5.0).rgb, wD);
  float wall = smoothstep(0.45, 0.75, 1.0 - normalize(vNrm).y);
  float strata = vnoise(vec2(vWPos.y * 0.045 + vnoise(gp * 0.004) * 3.0, 0.5)) * 0.7 + vnoise(vec2(vWPos.y * 0.13, dot(gp, vec2(0.003)))) * 0.3;
  float streak = vnoise(vec2(dot(gp, vec2(0.6, 0.8)) * 0.06, vWPos.y * 0.004)) * 0.7 + vnoise(vec2(dot(gp, vec2(-0.8, 0.6)) * 0.15, vWPos.y * 0.012)) * 0.3;
  vec3 limestone = mix(photoBlur, vec3(0.33, 0.31, 0.28), 0.6) * (0.78 + 0.4 * strata) * mix(1.0, 0.62, smoothstep(0.55, 0.85, streak));
  photo = mix(photo, limestone, wall);
  vec3 cov = mix(texture(tCoverC, cuv).rgb, texture(tCoverD, duv).rgb, wD);
  vec3 wn = normalize(vNrm);
  float camD = length(vWPos - cameraPosition);
  float steep = max(smoothstep(0.55, 0.8, 1.0 - wn.y), wall);
  // land cover weights
  float wForest = cov.r * (1.0 - steep);
  float wRock = max(step(0.85, cov.g) * cov.g, steep);
  float wScree = smoothstep(0.5, 0.7, cov.g) * (1.0 - step(0.85, cov.g)) * (1.0 - steep);
  float wGlac = smoothstep(0.8, 0.95, cov.b);
  float built = smoothstep(0.3, 0.45, cov.b) * (1.0 - smoothstep(0.6, 0.75, cov.b));
  // the photo tells grass from bare ground: greener pixels are meadow
  float green = clamp((photo.g - max(photo.r, photo.b)) * 9.0 + 0.4, 0.0, 1.0);
  // in the villages the photo shows the roofs of the houses drawn on top of it: use plain ground there
  vec3 yard = mix(vec3(0.055, 0.055, 0.058), photo * vec3(0.9, 1.0, 0.85), smoothstep(0.35, 0.8, green));
  photo = mix(photo, yard, built * 0.9);
  float wGrass = max(0.0, 1.0 - wForest - wRock - wScree - wGlac) * (1.0 - built * 0.7);
  float wGravel = max(0.0, 1.0 - wForest - wRock - wScree - wGlac - wGrass) + wGrass * (1.0 - green) * 0.5;
  wGrass *= 1.0 - (1.0 - green) * 0.5;
  // snow: glaciers, and high ground by exposure
  float north = 0.5 - 0.5 * wn.z / max(length(wn.xz), 1e-3);
  float line = 2850.0 - 400.0 * north + 220.0 * (vnoise(gp * 0.004) - 0.5) + 80.0 * (vnoise(gp * 0.03) - 0.5);
  float wSnow = max(wGlac, smoothstep(-30.0, 40.0, vWPos.y - line) * smoothstep(0.85, 0.55, 1.0 - wn.y));
  vec3 bw = pow(abs(wn), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  float near = 1.0 - smoothstep(uDetailFar * 0.35, uDetailFar * (1.0 + 1.5 * wall), camD);
  dAlb = vec3(0.0); dN = vec3(0.0, 0.0, 1.0); dRough = 0.9; wSum = 0.0;
  vec3 photoLin = photo;
  vec3 col = photo;
  if (near > 0.001) {
    vec4 g1 = texture(tDet, vec3(gp / 2.6, 0.0)) * 0.6 + texture(tDet, vec3(gp / 11.0 + 0.37, 0.0)) * 0.4;
    vec4 f1 = texture(tDet, vec3(gp / 3.2, 1.0));
    vec4 s1 = texture(tDet, vec3(gp / 3.5, 3.0));
    vec4 n1 = texture(tDet, vec3(gp / 4.0, 4.0));
    vec4 g2 = texture(tDet, vec3(gp / 2.2, 5.0));
    vec3 rN; float rR;
    vec3 rN2; float rR2;
    vec3 r1 = triRock(2, vWPos, bw, 6.0, rN, rR) * 0.55 + triRock(2, vWPos * 0.19 + 3.1, bw, 6.0, rN2, rR2) * 0.45;
    rN = normalize(rN + rN2 * 0.8);
    vec3 rN3; float rR3;
    vec3 r3 = triRock(2, vWPos * 0.045 + 7.7, bw, 6.0, rN3, rR3);
    r1 *= 0.55 + 0.9 * dot(r3, vec3(0.333)) / dot(uMeans[2], vec3(0.333)) * 0.5;
    rN = normalize(rN + rN3 * 1.2);
    vec4 gn = texture(tDetN, vec3(gp / 2.6, 0.0)), fn = texture(tDetN, vec3(gp / 3.2, 1.0)), sn = texture(tDetN, vec3(gp / 3.5, 3.0)), nn = texture(tDetN, vec3(gp / 4.0, 4.0));
    float meadowMix = vnoise(gp * 0.05);
    vec3 grass = mix(g1.rgb / uMeans[0], g2.rgb / uMeans[5], smoothstep(0.35, 0.7, meadowMix) * 0.6);
    // ratio to each layer's mean, so the photo keeps its colour and the texture adds its pattern
    vec3 ratio = grass * wGrass + (f1.rgb / uMeans[1]) * wForest + (r1 / uMeans[2]) * wRock + (s1.rgb / uMeans[3]) * (wScree + wGravel);
    float ws = wGrass + wForest + wRock + wScree + wGravel;
    ratio /= max(ws, 1e-3);
    // keep the photo's colour: transfer the texture's brightness pattern, and only a little of its hue
    float lr = dot(ratio, vec3(0.2126, 0.7152, 0.0722));
    vec3 hue = ratio / max(lr, 1e-3);
    vec3 rt = lr * mix(vec3(1.0), clamp(hue, 0.6, 1.6), 0.25);
    col = photo * mix(vec3(1.0), mix(vec3(1.0), rt, 0.9), near);
    vec4 nmix = gn * wGrass + fn * wForest + vec4(rN.xy * 0.5 + 0.5, rR, 0.0) * wRock + sn * (wScree + wGravel);
    nmix /= max(ws, 1e-3);
    dN = vec3(nmix.rg * 2.0 - 1.0, 1.0); dN.xy *= near; dRough = nmix.b;
    // snow keeps its own colour
    col = mix(col, n1.rgb * vec3(0.96, 0.98, 1.04), wSnow * near);
    dN = mix(dN, vec3((nn.rg * 2.0 - 1.0) * near, 1.0), wSnow);
  }
  col = mix(col, vec3(0.82, 0.85, 0.9), wSnow * (1.0 - near) * 0.85);
  // the photo was taken with the sun in it: lift its shadows a little so ours read on top
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col *= 1.0 + 0.45 * (1.0 - smoothstep(0.02, 0.09, lum));
  diffuseColor.rgb *= col * 1.4;
`;

const FS_NORMAL = `
  {
    // world normal from the vertices, bent by the detail normal map
    vec3 wN = normalize(vNrm);
    vec3 t = normalize(cross(wN, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 0.0, 0.0));
    vec3 b = normalize(cross(t, wN));
    vec3 n2 = normalize(t * dN.x * 0.9 + b * dN.y * 0.9 + wN * max(dN.z, 0.2));
    normal = normalize((viewMatrix * vec4(n2, 0.0)).xyz);
  }
`;
