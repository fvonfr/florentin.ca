// World rendering: sky, sun, fog, terrain, river and lake, trees, clouds, field props.
import * as THREE from '../lib/three.module.min.js';
import { Sky } from '../lib/Sky.js';
import { COVER, FIELD, MAST, Terrain, heightAt, JUNGLE, LAUT, L, waterLevelAt } from './terrain.js';
import * as J from './jungle.js';
import { WORLD } from './config.js';
import { makeNoise2, fbm2, mulberry32, clamp, smoothstep } from './noise.js';
import { groundTextures, forestAtlas } from './textures.js';
import { SwissTerrain } from './swissterrain.js';
import { SwissTrees } from './swisstrees.js';
import { VolumeClouds } from './volclouds.js';

const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

// Shared shader bits: world position, value noise, cloud shadow and atmospheric haze
export const cloudUniforms = {
  uCloudTex: { value: null },
  uCloudOffset: { value: new THREE.Vector2() },
  uCloudScale: { value: 1 / 40000 },
  uCloudStrength: { value: 0.0 },
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2() },
  uCloudSun: { value: new THREE.Vector3(0, 1, 0) },
  uCloudBase: { value: 1750 },
  uField: { value: new THREE.Vector3(FIELD.x, FIELD.z, FIELD.r) },
  uHazeCol: { value: new THREE.Color(0.7, 0.78, 0.88) },
  uHazeSun: { value: new THREE.Color(1, 0.9, 0.75) },
  uMistCol: { value: new THREE.Color(0.85, 0.87, 0.9) },
  uHazeDensity: { value: JUNGLE ? 1 / 15000 : LAUT ? 1 / 30000 : 1 / 24000 },
  uMist: { value: 0 },
  // terrain shadows from a height texture, and baked sky visibility for ambient light
  uHMap: { value: null }, uHMapInfo: { value: new THREE.Vector4(0, 0, 1, 0) }, uShSteps: { value: 24 }, uShGrow: { value: 1.32 },
  uSkyMap: { value: null }, uSkyOn: { value: 0 }, uHazeBase: { value: 300 },
};
export const groundUniforms = {
  tGrass: { value: null }, tForestFloor: { value: null }, tRock: { value: null }, tSnow: { value: null },
  uRockCol: { value: JUNGLE ? new THREE.Vector3(0.20, 0.205, 0.17) : LAUT ? new THREE.Vector3(0.43, 0.415, 0.385) : new THREE.Vector3(0.30, 0.285, 0.27) },
  uMoss: { value: JUNGLE ? 1.0 : 0.0 },
  uWalls: { value: LAUT ? 1.0 : 0.35 },
  uSnowLine: { value: LAUT ? 2650 : -1 },
};

export const NOISE_GLSL = `
varying vec3 vWPos;
uniform sampler2D uCloudTex; uniform vec2 uCloudOffset; uniform float uCloudScale; uniform float uCloudStrength;
uniform vec3 uCloudSun; uniform float uCloudBase; uniform vec3 uField; uniform float uTime;
uniform vec3 uHazeCol, uHazeSun, uMistCol; uniform float uHazeDensity, uMist, uHazeBase;
uniform sampler2D uHMap, uSkyMap; uniform vec4 uHMapInfo; uniform float uShSteps, uShGrow, uSkyOn;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
// soft shadow cast by the mountains: march toward the sun over the height texture
float terrainShadow(vec3 p){
  if (uHMapInfo.w < 0.5) return 1.0;
  if (uCloudSun.y < -0.03) return 0.0;
  float t = 22.0, sh = 1.0;
  // the height texture is coarser than the ground drawn in Lauterbrunnen's detailed area: start the
  // march from the coarse surface so gorges and riverbanks do not shadow themselves
  vec2 uv0 = (p.xz - uHMapInfo.xy) / uHMapInfo.z;
  p.y = max(p.y, texture2D(uHMap, uv0).r + 0.5);
  for (int i = 0; i < 32; i++) {
    if (float(i) >= uShSteps) break;
    vec3 q = p + uCloudSun * t;
    vec2 uv = (q.xz - uHMapInfo.xy) / uHMapInfo.z;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 || q.y > 4600.0) break;
    float h = texture2D(uHMap, uv).r;
    sh = min(sh, clamp((q.y - h) / (0.07 * t + 6.0) + 0.5, 0.0, 1.0));
    t *= uShGrow;
  }
  return sh;
}
float skyVis(vec3 p){
  if (uSkyOn < 0.5) return 1.0;
  vec2 uv = (p.xz - uHMapInfo.xy) / uHMapInfo.z;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  return texture2D(uSkyMap, uv).r;
}
float cloudShade(){
  vec2 p = vWPos.xz + uCloudSun.xz / max(uCloudSun.y, 0.08) * max(uCloudBase - vWPos.y, 0.0);
  float c = texture2D(uCloudTex, (p - uCloudOffset) * uCloudScale + 0.5).r; return (1.0 - uCloudStrength * c) * terrainShadow(vWPos); }
// mean of exp(-k*y) along the ray from camera height y0 to y0+dy
float hzMean(float k, float y0, float dy){
  float a = exp(-k * y0);
  return abs(dy) > 0.5 ? (a - exp(-k * (y0 + dy))) / (k * dy) : a;
}
// Height-dependent haze (thicker in the valley, thinner up high), tinted toward the sun,
// plus a shallow dawn mist layer over the valley floor and the river.
vec3 applyHaze(vec3 col, vec3 wp){
  vec3 dv = wp - cameraPosition; float d = length(dv); vec3 vd = dv / max(d, 1e-3);
  float y0 = cameraPosition.y - uHazeBase, dy = dv.y;
  float haze = uHazeDensity * d * hzMean(1.0 / 1100.0, y0, dy);
  float mist = 0.0;
  if (uMist > 0.001) {
    float m = hzMean(1.0 / 28.0, max(y0, -2.0), clamp(y0 + dy, -2.0, 4000.0) - max(y0, -2.0));
    mist = uMist * 0.0035 * d * m * (0.45 + 1.1 * vnoise(wp.xz * 0.0035 + vec2(uTime * 0.004, 0.0)));
  }
  float f = 1.0 - exp(-(haze + mist));
  float s = pow(max(dot(vd, uCloudSun), 0.0), 6.0);
  vec3 inscat = mix(uHazeCol, uHazeSun, s * 0.65);
  inscat = mix(inscat, uMistCol, clamp(mist / (haze + mist + 1e-4), 0.0, 1.0));
  return mix(col, inscat, f);
}
`;

const GROUND_GLSL = `
uniform sampler2D tGrass, tForestFloor, tRock, tSnow; uniform vec3 uRockCol; uniform float uMoss, uWalls, uSnowLine;
varying vec4 vW; varying float vField; varying vec3 vWN;
`;

export function addWorldShading(mat, opts = {}) {
  mat.fog = false; // haze is applied by applyHaze instead
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, cloudUniforms);
    let vs = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_INSTANCING
        vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`);
    if (opts.terrain) {
      Object.assign(sh.uniforms, groundUniforms);
      vs = 'attribute vec4 aw; attribute float aField; varying vec4 vW; varying float vField; varying vec3 vWN;\n' + vs.replace('#include <project_vertex>', `#include <project_vertex>
        vW = aw; vField = aField; vWN = normalize(mat3(modelMatrix) * objectNormal);`);
    }
    if (opts.sway) {
      vs = 'uniform float uTime; uniform vec2 uWind;\n' + vs.replace('#include <project_vertex>', `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          float ph = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
          float k = max(position.y, 0.0) * 0.05;
          float g = 0.6 + 0.4 * sin(uTime * 0.9 + ph * 0.3);
          mvPosition.xz += uWind * k * k * g * (0.8 + 0.2 * sin(uTime * 2.7 + ph));
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    }
    sh.vertexShader = vs;
    let fs = NOISE_GLSL + (opts.terrain ? GROUND_GLSL : '') + sh.fragmentShader;
    if (opts.terrain) {
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 gp = vWPos.xz;
        float camD = length(vWPos - cameraPosition);
        float n3 = vnoise(gp * 0.008), n1 = vnoise(gp * 0.045);
        diffuseColor.rgb *= 0.86 + 0.22 * n1 + 0.14 * (n3 - 0.5);
        // detail textures, two scales each so the tiling does not show
        vec3 tg = texture2D(tGrass, gp / 6.0).rgb * texture2D(tGrass, gp / 47.0 + 0.31).rgb * 4.0;
        vec3 tf = texture2D(tForestFloor, gp / 7.0).rgb * texture2D(tForestFloor, gp / 61.0 + 0.53).rgb * 4.0;
        vec3 wn = normalize(vWN);
        vec3 bw = pow(abs(wn), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
        vec3 tr = (texture2D(tRock, vWPos.zy / 14.0).rgb * bw.x + texture2D(tRock, gp / 14.0).rgb * bw.y + texture2D(tRock, vWPos.xy / 14.0).rgb * bw.z)
                * (texture2D(tRock, gp / 90.0 + 0.7).rgb * 2.0) * 2.0;
        vec3 tsn = texture2D(tSnow, gp / 9.0).rgb * 2.0;
        vec4 w = vW;
        float steep = smoothstep(0.42, 0.72, 1.0 - wn.y);
        w.z += steep * (w.x + w.y) * 0.9; w.xy *= 1.0 - steep * 0.9;
        float ws = w.x + w.y + w.z + w.w;
        vec3 detail = (tg * w.x + tf * w.y + tr * w.z + tsn * w.w) / max(ws, 1e-3);
        // exposed rock on steep slopes takes a grey rock colour
        vec3 rockC = uRockCol;
        if (uMoss > 0.0) {   // wet jungle cliffs: moss, ferns and dark seep streaks
          float mz = vnoise(vec2(gp.x * 0.11 + gp.y * 0.07, vWPos.y * 0.012)) * 0.6 + vnoise(gp * 0.35 + vWPos.y * 0.05) * 0.4;
          float seep = smoothstep(0.55, 0.8, vnoise(vec2(dot(gp, vec2(0.7, 0.7)) * 0.25, vWPos.y * 0.004)));
          rockC = mix(rockC, vec3(0.10, 0.20, 0.07), smoothstep(0.35, 0.75, mz) * uMoss);
          rockC *= 1.0 - 0.45 * seep;
        }
        if (uWalls > 0.0) {   // limestone walls: bedding planes, water-stained streaks, plants on the ledges
          float strata = vnoise(vec2(vWPos.y * 0.035 + vnoise(gp * 0.006) * 3.0, 0.5)) * 0.75 + vnoise(vec2(vWPos.y * 0.09, gp.x * 0.004 + gp.y * 0.004)) * 0.25;
          float streak = vnoise(vec2(dot(gp, vec2(0.6, 0.8)) * 0.05, vWPos.y * 0.003)) * 0.7 + vnoise(vec2(dot(gp, vec2(-0.8, 0.6)) * 0.13, vWPos.y * 0.01)) * 0.3;
          rockC *= mix(1.0, 0.85 + 0.25 * strata, uWalls);
          rockC = mix(rockC, rockC * vec3(0.55, 0.53, 0.5), smoothstep(0.55, 0.8, streak) * 0.75 * uWalls);
          float ledge = smoothstep(0.6, 0.78, vnoise(vec2(vWPos.y * 0.07 + n3, gp.x * 0.003 + gp.y * 0.003))) * smoothstep(0.92, 0.6, 1.0 - wn.y);
          rockC = mix(rockC, vec3(0.13, 0.19, 0.08), ledge * 0.85 * uWalls);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, rockC, steep * 0.75 * (1.0 - w.w / max(ws, 1e-3)));
        // crop rows: each field patch gets its own row direction
        if (vField > 0.01) {
          vec2 cell = floor(gp / 190.0);
          float ang = h21(cell) * 3.14159;
          vec2 dir = vec2(cos(ang), sin(ang));
          float ph = dot(gp, dir) * 2.2;
          float aa = clamp(fwidth(ph) * 0.35, 0.0, 1.0);
          float rows = mix(0.82 + 0.18 * sin(ph), 1.0, aa);
          float tram = 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.6, abs(mod(dot(gp, dir), 18.0) - 9.0))) * (1.0 - aa);
          detail *= mix(vec3(1.0), vec3(rows * tram), vField);
        }
        diffuseColor.rgb *= mix(vec3(1.0), detail, clamp(ws, 0.0, 1.0));
        if (uSnowLine > 0.0) {   // snow by height, exposure and slope, drawn per pixel so its edges are natural
          float north = 0.5 - 0.5 * wn.z / max(length(wn.xz), 1e-3);
          float line = uSnowLine - 380.0 * north + 260.0 * (vnoise(gp * 0.004) - 0.5) + 90.0 * (vnoise(gp * 0.03) - 0.5);
          float snow = smoothstep(-25.0, 35.0, vWPos.y - line) * smoothstep(0.78, 0.5, 1.0 - wn.y);
          snow = max(snow, 0.6 * (w.w / max(ws, 1e-3)) * smoothstep(0.85, 0.6, 1.0 - wn.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9) * tsn * 1.15, snow);
        }
        float shoreBand = smoothstep(301.0, 298.6, vWPos.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.18, 0.12), shoreBand * 0.5);
        // mown stripes on the takeoff field
        float fd = length(gp - uField.xy);
        float stripe = step(0.5, fract(dot(gp, vec2(0.94, 0.34)) / 9.0));
        diffuseColor.rgb *= 1.0 + (stripe - 0.5) * 0.14 * (1.0 - smoothstep(uField.z - 20.0, uField.z + 30.0, fd));`);
    }
    if (opts.terrain) {
      fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 wnB = normalize(vWN);
          float stp = smoothstep(0.3, 0.65, 1.0 - wnB.y) * uWalls;
          if (stp > 0.01 && length(vWPos - cameraPosition) < 4000.0) {
            vec3 tW = normalize(vec3(-wnB.z, 0.0, wnB.x) + vec3(1e-4, 0.0, 0.0));
            vec3 bW = normalize(cross(wnB, tW));
            vec2 q = vec2(dot(vWPos, tW), vWPos.y);
            float e = 0.8;
            #define RB(v) (0.7 * vnoise(vec2((v).x * 0.04, (v).y * 0.012)) + 0.35 * vnoise((v) * 0.07) + 0.2 * vnoise(vec2((v).x * 0.012, (v).y * 0.05)))
            float b0 = RB(q), bx = RB(q + vec2(e, 0.0)), by = RB(q + vec2(0.0, e));
            vec3 pert = (tW * (bx - b0) + bW * (by - b0)) / e * 6.0 * stp;
            normal = normalize(normal - (viewMatrix * vec4(pert, 0.0)).xyz);
          }
        }`);
    }
    if (opts.foliage) {
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>
        float lv = vnoise(vWPos.xz * 1.7 + vWPos.y * 1.3) * 0.6 + vnoise(vWPos.xz * 5.3 - vWPos.y * 4.1) * 0.4;
        diffuseColor.rgb *= 0.72 + 0.5 * lv;`);
    }
    fs = fs.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      float cs = cloudShade();
      reflectedLight.directDiffuse *= cs; reflectedLight.directSpecular *= cs;
      float sv = mix(1.0, skyVis(vWPos), 0.85);
      reflectedLight.indirectDiffuse *= sv; reflectedLight.indirectSpecular *= sv;`);
    fs = fs.replace('#include <tonemapping_fragment>', `gl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vWPos);
      #include <tonemapping_fragment>`);
    sh.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => 'ws2' + (opts.terrain ? 't' : '') + (opts.sway ? 's' : '') + (opts.foliage ? 'f' : '');
  return mat;
}

// ------------------------------------------------------------------ terrain colours
const nCol = makeNoise2(2024);
function coverColor(c, x, z, h, dens) {
  if (JUNGLE) switch (c) {
    case COVER.WATER: return srgb(0.22, 0.20, 0.14);
    case COVER.SHORE: return srgb(0.36, 0.33, 0.27);
    case COVER.FIELD: { const v = nCol(x / 150, z / 150); return v > 0.1 ? srgb(0.30, 0.47, 0.14) : srgb(0.40, 0.52, 0.20); }
    case COVER.MEADOW: return srgb(0.34, 0.50, 0.18);
    case COVER.FOREST: return srgb(0.20, 0.32, 0.10).lerp(srgb(0.06, 0.15, 0.05), clamp(dens * 1.1, 0, 1));
    case COVER.ROCK: { const v = nCol(x / 200 + 9, z / 200); return srgb(0.25 + 0.04 * v, 0.27 + 0.05 * v, 0.21); }
  }
  switch (c) {
    case COVER.WATER: return srgb(0.30, 0.28, 0.20);
    case COVER.SHORE: return srgb(0.58, 0.53, 0.42);
    case COVER.FIELD: {
      const v = nCol(x / 210, z / 210);
      if (v > 0.18) return srgb(0.72, 0.66, 0.36);    // ripening grain
      if (v > -0.05) return srgb(0.44, 0.56, 0.24);  // young crop
      if (v > -0.22) return srgb(0.50, 0.40, 0.28);  // tilled
      return srgb(0.52, 0.60, 0.30);                 // hay
    }
    case COVER.MEADOW: return srgb(0.42, 0.51, 0.26);
    case COVER.FOREST: {
      const c1 = srgb(0.10, 0.17, 0.08), c2 = srgb(0.30, 0.38, 0.17);
      return c2.lerp(c1, clamp(dens * 1.2, 0, 1));
    }
    case COVER.ROCK: {
      const v = nCol(x / 300 + 9, z / 300);
      return srgb(0.44 + 0.06 * v, 0.42 + 0.04 * v, 0.39);
    }
    case COVER.SNOW: return LAUT ? srgb(0.5, 0.5, 0.52) : srgb(0.93, 0.95, 0.98);
  }
  return srgb(0.5, 0.5, 0.5);
}

function buildTerrainChunks(terrain, material, stride = 1) {
  const group = new THREE.Group();
  const N = terrain.N, n1 = N + 1, cs = terrain.cell, half = terrain.half;
  // normals and colours for the whole grid
  const nrm = new Float32Array(n1 * n1 * 3), col = new Float32Array(n1 * n1 * 3);
  // land-cover weights for the detail textures: open ground, forest floor, rock, snow; and a field flag
  const wraw = new Float32Array(n1 * n1 * 5);
  for (let k = 0; k < n1 * n1; k++) {
    const c = terrain.cover[k], o = k * 5;
    if (c === COVER.FIELD || c === COVER.MEADOW) wraw[o] = 1;
    else if (c === COVER.FOREST) wraw[o + 1] = 1;
    else if (c === COVER.ROCK) wraw[o + 2] = 1;
    else if (c === COVER.SNOW) wraw[o + 3] = 1;
    if (c === COVER.FIELD) wraw[o + 4] = 1;
  }
  const aw = new Float32Array(n1 * n1 * 4), af = new Float32Array(n1 * n1);
  for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, m = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = Math.min(N, Math.max(0, i + a)), jj = Math.min(N, Math.max(0, j + b)), o = (jj * n1 + ii) * 5;
      a0 += wraw[o]; a1 += wraw[o + 1]; a2 += wraw[o + 2]; a3 += wraw[o + 3]; a4 += wraw[o + 4]; m++;
    }
    const k = j * n1 + i;
    aw[k * 4] = a0 / m; aw[k * 4 + 1] = a1 / m; aw[k * 4 + 2] = a2 / m; aw[k * 4 + 3] = a3 / m; af[k] = a4 / m;
  }
  for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
    const k = j * n1 + i;
    const hl = terrain.h[j * n1 + Math.max(0, i - 1)], hr = terrain.h[j * n1 + Math.min(N, i + 1)];
    const hd = terrain.h[Math.max(0, j - 1) * n1 + i], hu = terrain.h[Math.min(N, j + 1) * n1 + i];
    const nx = hl - hr, nz = hd - hu, ny = 2 * cs;
    const l = Math.hypot(nx, ny, nz);
    nrm[k * 3] = nx / l; nrm[k * 3 + 1] = ny / l; nrm[k * 3 + 2] = nz / l;
    const x = -half + i * cs, z = -half + j * cs;
    const c = coverColor(terrain.cover[k], x, z, terrain.h[k], terrain.forest[k]);
    col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
  }
  const C = 128, nc = N / C, S = stride, Cs = C / S;
  for (let cj = 0; cj < nc; cj++) for (let ci = 0; ci < nc; ci++) {
    const m1 = Cs + 1, cnt = m1 * m1;
    const pos = new Float32Array(cnt * 3), nn = new Float32Array(cnt * 3), cc = new Float32Array(cnt * 3);
    const ww = new Float32Array(cnt * 4), ff = new Float32Array(cnt);
    for (let b = 0; b <= Cs; b++) for (let a = 0; a <= Cs; a++) {
      const i = ci * C + a * S, j = cj * C + b * S, k = j * n1 + i, o = (b * m1 + a) * 3;
      const q = b * m1 + a;
      ww[q * 4] = aw[k * 4]; ww[q * 4 + 1] = aw[k * 4 + 1]; ww[q * 4 + 2] = aw[k * 4 + 2]; ww[q * 4 + 3] = aw[k * 4 + 3]; ff[q] = af[k];
      pos[o] = -half + i * cs; pos[o + 1] = terrain.h[k]; pos[o + 2] = -half + j * cs;
      nn[o] = nrm[k * 3]; nn[o + 1] = nrm[k * 3 + 1]; nn[o + 2] = nrm[k * 3 + 2];
      cc[o] = col[k * 3]; cc[o + 1] = col[k * 3 + 1]; cc[o + 2] = col[k * 3 + 2];
    }
    const idx = new Uint32Array(Cs * Cs * 6);
    let p = 0;
    for (let b = 0; b < Cs; b++) for (let a = 0; a < Cs; a++) {
      const v = b * m1 + a;
      idx[p++] = v; idx[p++] = v + m1; idx[p++] = v + 1;
      idx[p++] = v + 1; idx[p++] = v + m1; idx[p++] = v + m1 + 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    g.setAttribute('aw', new THREE.BufferAttribute(ww, 4));
    g.setAttribute('aField', new THREE.BufferAttribute(ff, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

function buildFarTerrain(terrain) {
  const S = 96000, seg = 192, step = S / seg, half = terrain.half;
  const g = new THREE.PlaneGeometry(S, S, seg, seg);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const fw = new Float32Array(pos.count * 4), ffl = new Float32Array(pos.count);
  const lake = srgb(0.05, 0.12, 0.16);
  const forest = JUNGLE ? srgb(0.07, 0.16, 0.06) : srgb(0.12, 0.19, 0.09), rock = srgb(0.43, 0.41, 0.39), snow = srgb(0.9, 0.92, 0.96), farm = srgb(0.45, 0.52, 0.26);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let h = heightAt(x, z);
    const onEdge = Math.abs(x) <= half + 1 && Math.abs(z) <= half + 1;
    if (onEdge) h -= 25; // tuck the seam under the detailed terrain
    pos.setY(i, h);
    const sl = Math.abs(heightAt(x + 120, z) - heightAt(x - 120, z)) / 240 + Math.abs(heightAt(x, z + 120) - heightAt(x, z - 120)) / 240;
    let c = JUNGLE ? (sl > 0.8 ? rock : forest)
      : LAUT ? (h > 2750 && sl < 1.1 ? snow : sl > 0.85 || h > 2250 ? rock : h < 566 && sl < 0.02 ? lake : h < 1100 && sl < 0.2 ? farm : forest)
      : h > 1280 ? snow : sl > 0.8 || h > 1200 ? rock : h < 330 ? farm : forest;
    if (c !== lake) fw[i * 4 + (c === farm ? 0 : c === forest ? 1 : c === rock ? 2 : 3)] = 1;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aw', new THREE.BufferAttribute(fw, 4));
  g.setAttribute('aField', new THREE.BufferAttribute(ffl, 1));
  g.computeVertexNormals();
  // drop the faces that lie under the detailed terrain
  const idx = g.index.array, keep = [];
  const inside = (v) => Math.abs(pos.getX(v)) <= half + 1 && Math.abs(pos.getZ(v)) <= half + 1;
  for (let t = 0; t < idx.length; t += 3) {
    if (inside(idx[t]) && inside(idx[t + 1]) && inside(idx[t + 2])) continue;
    keep.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  g.setIndex(keep);
  const m = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), { terrain: true });
  return new THREE.Mesh(g, m);
}

// ------------------------------------------------------------------ water
function waterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: Object.assign({
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(1, 1, 1) },
      uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) },
      uZenith: { value: new THREE.Color(0.2, 0.4, 0.8) },
      uFogCol: { value: new THREE.Color() },
      uFogDensity: { value: 0.00004 },
      tRefl: { value: null },
      uReflOn: { value: 0 },
      uTexMat: { value: new THREE.Matrix4() },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uWindSpeed: { value: 2 },
      uReflLevel: { value: WORLD.waterLevel },
      uFoam: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, 1, -1e4)) },
      uFoamN: { value: 0 },
    }, cloudUniforms),
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWPos; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: NOISE_GLSL + `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir, uSunCol, uHorizon, uZenith, uFogCol; uniform float uFogDensity;
      uniform sampler2D tRefl; uniform float uReflOn; uniform mat4 uTexMat; uniform vec2 uWindDir; uniform float uWindSpeed;
      uniform float uReflLevel; uniform vec4 uFoam[12]; uniform int uFoamN;
      // slope of one travelling wave (deep-water speed), pointing along its direction
      vec2 wv(vec2 p, vec2 d, float lambda, float amp, float ph){
        float k = 6.2832 / lambda, c = sqrt(9.81 / k);
        return d * (amp * k * cos(dot(p, d) * k - uTime * c * k + ph));
      }
      vec2 rot(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p = vWPos.xz;
        float dCam = length(cameraPosition - vWPos);
        vec2 wd = uWindDir;
        // wind ripples grow with the wind; cat's-paw gust patches drift downwind
        float wAmp = 0.006 + 0.010 * min(uWindSpeed, 8.0);
        float paw = smoothstep(0.42, 0.82, vnoise((p - wd * uTime * max(uWindSpeed, 0.5) * 0.9) / 38.0) * 0.7
                                            + vnoise((p - wd * uTime * max(uWindSpeed, 0.5)) / 11.0) * 0.3);
        float gust = 0.35 + 1.3 * paw;
        vec2 g = wv(p, rot(wd, 0.10), 3.7, wAmp * 0.9, 0.0) + wv(p, rot(wd, -0.45), 2.3, wAmp * 0.7, 1.7)
               + wv(p, rot(wd, 0.62), 1.4, wAmp * 0.5, 4.1) + wv(p, rot(wd, -0.2), 0.85, wAmp * 0.35, 2.3)
               + wv(p, rot(wd, 0.33), 0.5, wAmp * 0.22, 5.9);
        g *= gust;
        g += (vec2(vnoise(p * 2.1 + uTime * 0.4), vnoise(p * 2.1 - uTime * 0.4 + 7.0)) - 0.5) * 0.04 * gust;
        // churned water and foam where a fall lands, lighter foam where water speeds up to a lip
        float foam = 0.0;
        for (int i = 0; i < 12; i++) {
          if (i >= uFoamN) break;
          vec4 f = uFoam[i];
          if (abs(vWPos.y - f.w) > 0.8) continue;
          vec2 dv = p - f.xy; float d = length(dv) / abs(f.z);
          if (d > 1.0) continue;
          float s = f.z > 0.0 ? 1.0 : 0.35, fall = 1.0 - d;
          g += normalize(dv + 1e-3) * sin(d * abs(f.z) * 0.9 - uTime * 7.0) * 0.09 * fall * s;
          g += (vec2(vnoise(p * 0.9 + uTime * 1.3), vnoise(p * 0.9 - uTime * 1.1 + 3.0)) - 0.5) * 0.35 * fall * s;
          float nz = vnoise(p * 0.32 + vec2(uTime * 0.25, -uTime * 0.2)) * 0.5 + vnoise(p * 1.4 - uTime * 0.6) * 0.3
                   + vnoise(p * 4.5 + uTime * 0.9) * 0.2;
          float lace = smoothstep(0.35, 0.65, vnoise(p * 0.8 - dv * 0.05 + uTime * 0.15) * 0.6 + vnoise(p * 2.6 + uTime * 0.4) * 0.4);
          foam = max(foam, smoothstep(0.25, 0.8, fall * fall * 1.6 * s + (nz - 0.5) * 1.1 * fall) * mix(0.55, 1.0, lace + fall * fall));
        }
        g *= 1.0 / (1.0 + dCam / 70.0);   // fade small ripples with distance (no shimmer)
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 R = reflect(-V, N);
        float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.5));
        vec3 refl = sky;
        if (uReflOn > 0.5 && abs(vWPos.y - uReflLevel) < 0.5) {
          vec4 rc = uTexMat * vec4(vWPos, 1.0);
          vec2 ruv = rc.xy / rc.w + N.xz * 0.9 / (1.0 + dCam / 400.0);
          refl = texture2D(tRefl, clamp(ruv, vec2(0.002), vec2(0.998))).rgb;
        }
        vec3 deep = vec3(0.025, 0.065, 0.07) * (0.4 + 0.6 * max(uSunDir.y, 0.05));
        float cs = cloudShade();
        vec3 col = mix(deep, refl, clamp(fr * 1.05, 0.0, 1.0));
        col += uSunCol * pow(max(dot(R, uSunDir), 0.0), 500.0) * 7.0 * cs * (1.0 - foam);
        vec3 foamCol = (uSunCol * (0.25 + 0.6 * max(uSunDir.y, 0.0)) + mix(uHorizon, uZenith, 0.4) * 0.9) * (0.55 + 0.45 * cs);
        foamCol = mix(foamCol, vec3(dot(foamCol, vec3(0.333))), 0.6);   // foam is white, not tinted
        col = mix(col, foamCol, foam * 0.9);
        col = applyHaze(col, vWPos);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
function buildWater(mat) {
  const g = new THREE.PlaneGeometry(96000, 96000, 1, 1);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, mat);
  mesh.position.y = WORLD.waterLevel;
  mesh.renderOrder = -1;
  return mesh;
}
// The jungle's pools stand at their own levels: one mesh of flat quads over the terrain cells
// that hold water, each at its pool's level, stopping a cell short of every lip.
function buildPoolWater(terrain, mat) {
  const B = J.POOL_BOX, cs = terrain.cell, half = terrain.half;
  const i0 = Math.floor((B.x0 + half) / cs), i1 = Math.ceil((B.x1 + half) / cs);
  const j0 = Math.floor((B.z0 + half) / cs), j1 = Math.ceil((B.z1 + half) / cs);
  const n1 = terrain.N + 1, pos = [];
  const id = new Int8Array((i1 - i0 + 1) * (j1 - j0 + 1));
  const W = i1 - i0 + 1;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) id[(j - j0) * W + (i - i0)] = J.poolIdAt(-half + i * cs, -half + j * cs);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    const a = id[(j - j0) * W + (i - i0)];
    if (a < 0 || a !== id[(j - j0) * W + (i - i0) + 1] || a !== id[(j - j0 + 1) * W + (i - i0)] || a !== id[(j - j0 + 1) * W + (i - i0) + 1]) continue;
    const L = J.LEVELS[a];
    const hmin = Math.min(terrain.h[j * n1 + i], terrain.h[j * n1 + i + 1], terrain.h[(j + 1) * n1 + i], terrain.h[(j + 1) * n1 + i + 1]);
    if (hmin > L - 0.02) continue;
    const x0 = -half + i * cs, z0 = -half + j * cs, x1 = x0 + cs, z1 = z0 + cs;
    pos.push(x0, L, z0, x0, L, z1, x1, L, z0, x1, L, z0, x0, L, z1, x1, L, z1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = -1;
  return mesh;
}

// Planar reflection: the scene drawn from a camera mirrored in the water surface, into a
// smaller texture that the water samples, bent by the waves.
class WaterReflection {
  constructor(renderer, scene, water) {
    this.renderer = renderer; this.scene = scene; this.water = water;
    this.rt = new THREE.WebGLRenderTarget(256, 128, { type: THREE.HalfFloatType });
    this.cam = new THREE.PerspectiveCamera();
    this.clip = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(WORLD.waterLevel - 0.4));
    this.level = WORLD.waterLevel; this.hide = [water];
    this.scale = 0.5; this.every = 1; this.enabled = true; this.n = 0;
    this.tmp = { size: new THREE.Vector2(), m: new THREE.Vector3(), c: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Matrix4(), l: new THREE.Vector3() };
    water.material.uniforms.tRefl.value = this.rt.texture;
  }
  configure(enabled, scale, every) { this.enabled = enabled; this.scale = scale; this.every = every; this.water.material.uniforms.uReflOn.value = enabled ? 1 : 0; }
  render(camera) {
    if (!this.enabled) return;
    if (this.n++ % this.every) return;
    camera.updateMatrixWorld();
    const { size, m, c, t, r, l } = this.tmp;
    const R = this.renderer, WL = this.level;
    this.clip.constant = -(WL - 0.4);
    this.water.material.uniforms.uReflLevel.value = WL;
    camera.getWorldPosition(c);
    if (c.y < WL + 0.1) return;
    R.getDrawingBufferSize(size);
    const w = Math.max(64, Math.round(size.x * this.scale)), h = Math.max(32, Math.round(size.y * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    // mirror the camera position and its view direction in the plane y = WL
    const cam = this.cam;
    cam.position.set(c.x, 2 * WL - c.y, c.z);
    r.extractRotation(camera.matrixWorld);
    l.set(0, 0, -1).applyMatrix4(r).add(c);
    t.set(l.x, 2 * WL - l.y, l.z);
    m.set(0, 1, 0).applyMatrix4(r); m.y = -m.y;
    cam.up.copy(m);
    cam.lookAt(t);
    cam.near = camera.near; cam.far = camera.far;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const tm = this.water.material.uniforms.uTexMat.value;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    tm.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // draw it
    const prevTarget = R.getRenderTarget(), prevAuto = R.shadowMap.autoUpdate;
    for (const o of this.hide) o.visible = false;
    R.shadowMap.autoUpdate = false;
    R.clippingPlanes = [this.clip];
    R.setRenderTarget(this.rt);
    R.clear();
    R.render(this.scene, cam);
    R.setRenderTarget(prevTarget);
    R.clippingPlanes = [];
    R.shadowMap.autoUpdate = prevAuto;
    for (const o of this.hide) o.visible = true;
  }
}

// ------------------------------------------------------------------ waterfalls
// Each fall is a sheet of falling water that follows a free-fall arc off its lip, with streaks
// that drop at free-fall speed, ragged edges and a thinning foot; spray billows up where it
// lands and drifts with the wind; the water shader adds churn and foam on the pool below.
export class Waterfalls {
  constructor(scene, terrain, falls) {
    this.falls = falls;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.foam = [];
    this.sources = [];       // for the roar: position and loudness
    this.mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) } }, cloudUniforms),
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        attribute float aT; attribute float aAcross; attribute float aDis;
        varying vec2 vUv; varying float vT; varying float vAcross; varying vec3 vWPos; varying vec3 vN; varying float vDis;
        void main(){
          vUv = uv; vT = aT; vAcross = aAcross; vN = normal; vDis = aDis;
          vec4 w = modelMatrix * vec4(position, 1.0); vWPos = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: NOISE_GLSL + `
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uSunCol, uAmb;
        varying vec2 vUv; varying float vT; varying float vAcross; varying vec3 vN; varying float vDis;
        void main(){
          #include <logdepthbuf_fragment>
          float tt = vT - uTime;                       // features fall at free-fall speed
          float n1 = vnoise(vec2(vAcross * 0.55, tt * 2.6));
          float n2 = vnoise(vec2(vAcross * 2.3, tt * 7.5 + 3.1));
          float n3 = vnoise(vec2(vAcross * 0.12, tt * 0.7 + 9.0));
          float streak = n1 * 0.55 + n2 * 0.30 + n3 * 0.15;
          float edge = smoothstep(0.0, 0.10 + 0.12 * n3, vUv.x) * smoothstep(1.0, 0.90 - 0.12 * n1, vUv.x);
          float a = (0.40 + 0.80 * streak) * edge;
          a *= smoothstep(0.0, 0.015, vUv.y);
          a *= 1.0 - 0.65 * smoothstep(0.75, 1.0, vUv.y);
          // a tall fall comes apart into spray on the way down (like Staubbach)
          a *= 1.0 - vDis * smoothstep(0.1, 0.6, vUv.y) * (0.55 + 0.35 * (1.0 - n1));
          vec3 base = mix(vec3(0.58, 0.68, 0.70), vec3(1.0), smoothstep(0.25, 0.8, streak));
          float lam = 0.3 + 0.7 * abs(dot(normalize(vN), uCloudSun));
          vec3 col = base * (uAmb + uSunCol * lam * 0.75) * (0.7 + 0.3 * cloudShade());
          col = applyHaze(col, vWPos);
          gl_FragColor = vec4(col, clamp(a, 0.0, 0.93));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sprayMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) }, uDrift: { value: new THREE.Vector2() } }, cloudUniforms),
      transparent: true, depthWrite: false,
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 aBase; attribute vec4 aSeed; attribute vec3 aSpread;
        uniform float uTime; uniform vec2 uDrift;
        varying vec2 vUv; varying float vA; varying vec3 vWPos; varying float vSeed;
        void main(){
          float life = fract(uTime * (0.07 + 0.06 * aSeed.w) + aSeed.x);
          vec3 c = aBase + vec3((aSeed.y - 0.5) * 2.0 * aSpread.x, 0.0, (aSeed.z - 0.5) * 2.0 * aSpread.z);
          c.y += life * aSpread.y * (0.5 + 0.7 * aSeed.z) - 2.0;
          c.xz += uDrift * life * (4.0 + 6.0 * aSeed.w) + normalize(vec2(aSeed.y - 0.5, aSeed.z - 0.5) + 1e-3) * life * aSpread.x * 0.6;
          float size = aSpread.x * (0.45 + 1.1 * life) + 4.0;
          vec4 mv = viewMatrix * vec4(c, 1.0);
          float ang = aSeed.w * 6.28 + life * 0.8;
          vec2 q = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * position.xy;
          mv.xy += q * size;
          vUv = uv; vSeed = aSeed.y; vWPos = c;
          vA = sin(life * 3.14159) * (0.85 - 0.5 * life);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: NOISE_GLSL + `
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uSunCol, uAmb;
        varying vec2 vUv; varying float vA; varying float vSeed;
        void main(){
          #include <logdepthbuf_fragment>
          vec2 d = vUv - 0.5; float r = length(d) * 2.0;
          float n = vnoise(vUv * 3.5 + vSeed * 17.0) * 0.6 + vnoise(vUv * 9.0 - vSeed * 5.0) * 0.4;
          float a = smoothstep(1.0, 0.15, r) * (0.35 + 0.65 * n) * vA * 0.42;
          if (a < 0.004) discard;
          float lam = 0.45 + 0.55 * max(uCloudSun.y, 0.0);
          vec3 col = (uAmb * 1.25 + uSunCol * lam * 0.7) * (0.85 + 0.15 * n);
          col = applyHaze(col, vWPos);
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.spray = [];
    for (const f of falls) this._build(f, terrain);
    this.setSprayCount(60);
  }

  _build(f, T) {
    const H = f.top - f.bottom, G = 9.81;
    const v0 = 2.0 + f.half * 0.05;
    const rows = Math.max(14, Math.ceil(H / 2.5)), cols = Math.max(6, Math.ceil(f.half / 2));
    const [dx, dz] = f.dir, px = -dz, pz = dx;
    // keep the sheet clear of the cliff: push each row outward until it is above the rock
    const outs = [];
    let prev = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows, drop = v * (H + 1.2), t = Math.sqrt(2 * drop / G);
      let o = Math.max(prev, v0 * t + 0.4);
      const y = f.top + 0.05 - drop;
      for (let tries = 0; tries < 40; tries++) {
        let clear = true;
        for (let c = 0; c <= cols; c += 2) {
          const ac = (c / cols * 2 - 1) * f.half * (1 + 0.25 * v);
          const x = f.x + dx * o + px * ac, z = f.z + dz * o + pz * ac;
          if (T.height(x, z) > y - 0.7 && drop < H - 0.5) { clear = false; break; }
        }
        if (clear) break;
        o += 0.7;
      }
      outs.push(o); prev = o;
    }
    const nv = (rows + 1) * (cols + 1);
    const P = new Float32Array(nv * 3), UV = new Float32Array(nv * 2), AT = new Float32Array(nv), AC = new Float32Array(nv), NN = new Float32Array(nv * 3);
    const dis = H > 150 ? 1 : 0, AD = new Float32Array(nv).fill(dis);
    const wob = mulberry32(Math.floor(f.x * 13 + f.z));
    const colWob = Array.from({ length: cols + 1 }, () => (wob() - 0.5) * 1.2);
    for (let r = 0; r <= rows; r++) {
      const v = r / rows, drop = v * (H + 1.2), t = Math.sqrt(2 * drop / G);
      for (let c = 0; c <= cols; c++) {
        const u = c / cols, ac = (u * 2 - 1) * f.half * (1 + (0.25 + 2.5 * dis) * v);
        const o = outs[r] + colWob[c] * v;
        const k = r * (cols + 1) + c;
        P[k * 3] = f.x + dx * o + px * ac; P[k * 3 + 1] = f.top + 0.05 - drop; P[k * 3 + 2] = f.z + dz * o + pz * ac;
        UV[k * 2] = u; UV[k * 2 + 1] = v; AT[k] = t; AC[k] = ac;
        NN[k * 3] = dx; NN[k * 3 + 1] = 0.25; NN[k * 3 + 2] = dz;
      }
    }
    const idx = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
    g.setAttribute('normal', new THREE.BufferAttribute(NN, 3));
    g.setAttribute('aT', new THREE.BufferAttribute(AT, 1));
    g.setAttribute('aAcross', new THREE.BufferAttribute(AC, 1));
    g.setAttribute('aDis', new THREE.BufferAttribute(AD, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.mat);
    m.renderOrder = 3;
    this.group.add(m);
    const oEnd = outs[rows];
    const bx = f.x + dx * oEnd, bz = f.z + dz * oEnd;
    this.foam.push(new THREE.Vector4(bx + dx * 4, bz + dz * 4, f.half * 1.5 + H * 0.12 + 6, f.bottom));
    this.foam.push(new THREE.Vector4(f.x - dx * 16, f.z - dz * 16, -(f.half + 14), f.top));
    this.sources.push({ x: bx, y: f.bottom + Math.min(20, H / 3), z: bz, loud: Math.sqrt(f.half * 2 * H) / 40 });
    this.spray.push({ base: [bx + dx * 3, f.bottom, bz + dz * 3], spread: [f.half * 1.1 + 5, Math.min(55, 10 + H * 0.4), f.half * 0.7 + 5] });
  }

  setSprayCount(n) {
    if (n === this.sprayN) return;
    this.sprayN = n;
    if (this.sprayMesh) { this.group.remove(this.sprayMesh); this.sprayMesh.geometry.dispose(); }
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.attributes.position = base.attributes.position; g.attributes.uv = base.attributes.uv;
    const cnt = n * this.spray.length, B = new Float32Array(cnt * 3), S = new Float32Array(cnt * 4), SP = new Float32Array(cnt * 3);
    const r = mulberry32(77);
    let k = 0;
    for (const sp of this.spray) for (let i = 0; i < n; i++, k++) {
      B.set(sp.base, k * 3); S.set([r(), r(), r(), r()], k * 4); SP.set(sp.spread, k * 3);
    }
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(B, 3));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(S, 4));
    g.setAttribute('aSpread', new THREE.InstancedBufferAttribute(SP, 3));
    g.instanceCount = cnt;
    this.sprayMesh = new THREE.Mesh(g, this.sprayMat);
    this.sprayMesh.frustumCulled = false;
    this.sprayMesh.renderOrder = 4;
    this.group.add(this.sprayMesh);
  }

  update(sunCol, amb, drift) {
    for (const m of [this.mat, this.sprayMat]) { m.uniforms.uSunCol.value.copy(sunCol); m.uniforms.uAmb.value.copy(amb); }
    const k = Math.min(drift[2] || 0, 6) * 0.5;
    this.sprayMat.uniforms.uDrift.value.set(drift[0] * k, drift[1] * k);
  }

  // loudness of the falls heard at a point, 0..1
  roarAt(x, y, z) {
    let s = 0;
    for (const f of this.sources) {
      const d = Math.hypot(x - f.x, y - f.y, z - f.z);
      s += f.loud * Math.min(1, 45 / Math.max(d, 1));
    }
    return Math.min(1, s);
  }
}

// ------------------------------------------------------------------ grass and wildflowers
// A patch of grass blades and flowers that travels with the camera over open meadows, placed
// on the terrain in the vertex shader from the height texture, swaying with the wind.
class Grass {
  constructor(scene, terrain, st) {
    const n1 = terrain.N + 1, m = new Uint8Array(n1 * n1);
    for (let k = 0; k < m.length; k++) { const c = terrain.cover[k]; m[k] = (c === COVER.MEADOW || c === COVER.FIELD) ? 255 : c === COVER.FOREST ? 60 : 0; }
    const mt = new THREE.DataTexture(m, n1, n1, THREE.RedFormat, THREE.UnsignedByteType);
    mt.magFilter = mt.minFilter = THREE.LinearFilter; mt.needsUpdate = true;
    const G = 170;
    this.G = G; this.spacing = 0.8;
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.05, 0, 0, 0.05, 0, 0, 0.0, 1, 0.03, -0.035, 0.45, 0.01, 0.035, 0.45, 0.01], 3));
    blade.setIndex([0, 1, 4, 0, 4, 3, 3, 4, 2]);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = blade.index; geo.attributes.position = blade.attributes.position;
    const cell = new Float32Array(G * G * 2);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { cell[(j * G + i) * 2] = i; cell[(j * G + i) * 2 + 1] = j; }
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
    geo.instanceCount = G * G;
    this.mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uOrigin: { value: new THREE.Vector2() }, uSpacing: { value: this.spacing }, uMask: { value: mt }, uFade: { value: 1 },
        uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.4) },
        // Lauterbrunnen's detailed area: 4 m heights, the aerial photo and land cover
        tHD: { value: st ? st.texH.demo : null }, tOD: { value: st ? st.tex.orthoD : null }, tCD: { value: st ? st.tex.coverD : null },
        uDemo: { value: st ? st.uniforms.uDemo.value : new THREE.Vector4(1e9, 1e9, -1e9, -1e9) }, uHD: { value: st ? new THREE.Vector3(L.D.DEMO.cell, L.D.demoW, L.D.demoH) : new THREE.Vector3(1, 1, 1) } }, cloudUniforms),
      side: THREE.DoubleSide,
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec2 aCell;
        uniform vec2 uOrigin; uniform float uSpacing, uFade, uTime; uniform vec2 uWind;
        uniform sampler2D uHMap, uMask; uniform vec4 uHMapInfo;
        uniform highp sampler2D tHD; uniform sampler2D tOD, tCD; uniform vec4 uDemo; uniform vec3 uHD;
        float hD(vec2 xz){ vec2 f = (xz - uDemo.xy) / uHD.x; ivec2 i = ivec2(floor(f)); vec2 t = f - vec2(i);
          float a = texelFetch(tHD, i, 0).r, b = texelFetch(tHD, i + ivec2(1, 0), 0).r, c = texelFetch(tHD, i + ivec2(0, 1), 0).r, d = texelFetch(tHD, i + ivec2(1, 1), 0).r;
          return mix(mix(a, b, t.x), mix(c, d, t.x), t.y); }
        varying vec3 vWPos; varying vec3 vCol; varying float vH;
        float hh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        void main(){
          vec2 gc = uOrigin + aCell;                       // integer cell in the world grid
          float r1 = hh(gc), r2 = hh(gc + 17.1), r3 = hh(gc + 41.7), r4 = hh(gc + 7.3);
          vec2 xz = (gc + vec2(r1, r2)) * uSpacing;
          vec2 uv = (xz - uHMapInfo.xy) / uHMapInfo.z;
          float meadow = texture(uMask, uv).r;
          float y0 = texture(uHMap, uv).r;
          vec3 photo = vec3(-1.0);
          if (xz.x > uDemo.x + 8.0 && xz.y > uDemo.y + 8.0 && xz.x < uDemo.z - 8.0 && xz.y < uDemo.w - 8.0) {
            vec2 duv = (xz - uDemo.xy) / (uDemo.zw - uDemo.xy);
            y0 = hD(xz);
            vec3 cv = texture(tCD, duv).rgb;
            photo = texture(tOD, duv).rgb;
            float green = clamp((photo.g - max(photo.r, photo.b)) * 30.0 + 0.3, 0.0, 1.0);
            meadow = (1.0 - cv.r) * (1.0 - step(0.5, cv.g)) * (1.0 - step(0.3, cv.b)) * green;
          }
          float dc = length(xz - cameraPosition.xz);
          float R = 0.5 * 170.0 * uSpacing;
          float s = smoothstep(R, R * 0.55, dc) * uFade * step(0.4 + 0.5 * r3, meadow);
          float flower = step(0.965, r4);
          float h = (0.28 + 0.45 * r3) * s * (flower > 0.5 ? 0.8 : 1.0);
          float ang = r1 * 6.2832; vec2 dir = vec2(cos(ang), sin(ang));
          vec3 p = position;
          float sway = (0.25 + 0.75 * sin(uTime * 1.7 + xz.x * 0.35 + xz.y * 0.27)) * p.y * p.y;
          vec3 wp = vec3(xz.x + dir.x * p.x - dir.y * p.z, y0 + p.y * h, xz.y + dir.y * p.x + dir.x * p.z);
          wp.xz += uWind * 6.0 * sway * h + vec2(0.05) * sway;
          if (flower > 0.5 && p.y > 0.9) wp.y += 0.02;
          vWPos = wp; vH = p.y;
          vec3 green = mix(vec3(0.10, 0.20, 0.04), vec3(0.30, 0.42, 0.10), r2) ;
          if (photo.x >= 0.0) green = photo * (0.7 + 0.6 * r2) * vec3(0.95, 1.05, 0.9);
          vec3 fl = r1 < 0.33 ? vec3(0.95, 0.85, 0.15) : r1 < 0.6 ? vec3(0.95, 0.95, 0.92) : r1 < 0.8 ? vec3(0.55, 0.35, 0.85) : vec3(0.85, 0.2, 0.2);
          vCol = mix(green, fl, flower * smoothstep(0.7, 1.0, p.y));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: NOISE_GLSL + `
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uSunCol, uAmb; varying vec3 vCol; varying float vH;
        void main(){
          #include <logdepthbuf_fragment>
          float cs = cloudShade();
          vec3 col = vCol * (uAmb * (0.5 + 0.5 * vH) + uSunCol * (0.35 + 0.5 * vH) * cs * max(uCloudSun.y, 0.0) * 1.2);
          gl_FragColor = vec4(applyHaze(col, vWPos), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.enabled = true;
  }
  update(cam, agl, sunCol, amb) {
    const u = this.mat.uniforms, s = this.spacing, G = this.G;
    u.uOrigin.value.set(Math.floor(cam.x / s) - G / 2, Math.floor(cam.z / s) - G / 2);
    const f = this.enabled ? 1 - smoothstep(60, 140, agl) : 0;
    u.uFade.value = f;
    this.mesh.visible = f > 0.01;
    u.uSunCol.value.copy(sunCol); u.uAmb.value.copy(amb);
  }
}

// ------------------------------------------------------------------ trees
function treeGeometries() {
  const R = mulberry32(17);
  // conifer: trunk + six drooping, ragged tiers; normals bent outward and up so the crown shades softly
  const conifer = [];
  const trunk = new THREE.CylinderGeometry(0.025, 0.045, 0.35, 5); trunk.translate(0, 0.175, 0);
  conifer.push(paint(trunk, srgb(0.25, 0.18, 0.12)));
  const tiers = 6;
  for (let k = 0; k < tiers; k++) {
    const t = k / tiers;
    const y = 0.12 + t * 0.78, hgt = 0.30 - t * 0.12, r = 0.44 * (1 - t * 0.82) + 0.03;
    let c = new THREE.ConeGeometry(r, hgt, 9, 1, true);
    c.translate(0, y + hgt / 2, 0);
    c.rotateY(R() * 6.28);
    c = c.toNonIndexed();
    const pa = c.attributes.position, na = c.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      let x = pa.getX(i), yy = pa.getY(i), z = pa.getZ(i);
      const rr = Math.hypot(x, z);
      if (rr > 0.01) {                      // ragged, drooping rim
        const f = 1 + (R() - 0.5) * 0.35;
        x *= f; z *= f; yy -= 0.05 * rr / r;
      }
      pa.setXYZ(i, x, yy, z);
      const nx = x, nz = z, ny = 0.55 * Math.max(rr, 0.05) / r + 0.35;
      const l = Math.hypot(nx, ny, nz) || 1;
      na.setXYZ(i, nx / l, ny / l, nz / l);
    }
    const dark = srgb(0.07, 0.15, 0.07).lerp(srgb(0.11, 0.22, 0.10), t);
    const lite = srgb(0.16, 0.29, 0.13).lerp(srgb(0.22, 0.37, 0.17), t);
    conifer.push(paintRim(c, dark, lite, r));
  }
  // broadleaf: trunk + a cluster of eight lumps sharing one soft crown normal
  const decid = [];
  const t2 = new THREE.CylinderGeometry(0.03, 0.055, 0.5, 5); t2.translate(0, 0.25, 0);
  decid.push(paint(t2, srgb(0.28, 0.21, 0.15)));
  const cc = new THREE.Vector3(0, 0.62, 0);
  for (let k = 0; k < 8; k++) {
    const a = R() * 6.28, el = (R() - 0.3) * 1.2, d = 0.16 + R() * 0.12;
    const ctr = new THREE.Vector3(Math.cos(a) * Math.cos(el) * d, 0.62 + Math.sin(el) * d * 0.8, Math.sin(a) * Math.cos(el) * d);
    if (k === 0) ctr.set(0, 0.7, 0);
    let g = new THREE.IcosahedronGeometry(0.17 + R() * 0.07, 0);
    g.translate(ctr.x, ctr.y, ctr.z);
    g = g.toNonIndexed();
    const pa = g.attributes.position, na = new Float32Array(pa.count * 3), col = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const v = new THREE.Vector3(pa.getX(i), pa.getY(i), pa.getZ(i));
      const n = v.clone().sub(cc).normalize().multiplyScalar(0.75).add(v.clone().sub(ctr).normalize().multiplyScalar(0.25)).normalize();
      na.set([n.x, n.y, n.z], i * 3);
      const out = Math.min(1, v.distanceTo(cc) / 0.42);           // darker inside the crown
      const c = srgb(0.10, 0.18, 0.07).lerp(srgb(0.30, 0.45, 0.16), 0.35 + 0.65 * out * clamp((v.y - 0.35) / 0.5, 0.3, 1));
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('normal', new THREE.BufferAttribute(na, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    decid.push(g);
  }
  if (!JUNGLE) return { conifer: merge(conifer), decid: merge(decid) };

  // ---- jungle: rainforest canopy trees, tall emergents with umbrella crowns, palms
  const crown = (list, n, cy, spread, flat, rMin, rMax, dark, lite, disk, detail = 0) => {
    const cc2 = new THREE.Vector3(0, cy, 0);
    for (let k = 0; k < n; k++) {
      const a = R() * 6.28, d = (disk ? 0.55 + 0.45 * R() : Math.sqrt(R())) * spread;
      const ctr = new THREE.Vector3(Math.cos(a) * d, cy + (R() - 0.4) * spread * flat, Math.sin(a) * d);
      if (k === 0) ctr.set(0, cy + spread * flat * 0.4, 0);
      let g = new THREE.IcosahedronGeometry(rMin + R() * (rMax - rMin), detail);
      g.scale(1, flat * 1.3, 1);
      g.translate(ctr.x, ctr.y, ctr.z);
      g = g.toNonIndexed();
      const pa = g.attributes.position, na = new Float32Array(pa.count * 3), col = new Float32Array(pa.count * 3);
      for (let i = 0; i < pa.count; i++) {
        const v = new THREE.Vector3(pa.getX(i), pa.getY(i), pa.getZ(i));
        const nn = v.clone().sub(cc2).multiply(new THREE.Vector3(1, 1 / flat, 1)).normalize().multiplyScalar(0.7)
          .add(v.clone().sub(ctr).normalize().multiplyScalar(0.3)).normalize();
        na.set([nn.x, nn.y, nn.z], i * 3);
        const top = clamp((v.y - (cy - spread * flat)) / (2 * spread * flat), 0, 1);
        const c = dark.clone().lerp(lite, 0.25 + 0.75 * top * (0.6 + 0.4 * R()));
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('normal', new THREE.BufferAttribute(na, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      list.push(g);
    }
  };
  const canopy = [];
  const tc = new THREE.CylinderGeometry(0.02, 0.04, 0.5, 5); tc.translate(0, 0.25, 0);
  canopy.push(paint(tc, srgb(0.30, 0.28, 0.20), srgb(0.24, 0.22, 0.15)));
  crown(canopy, 7, 0.66, 0.30, 0.62, 0.17, 0.24, srgb(0.05, 0.13, 0.04), srgb(0.24, 0.40, 0.11));
  crown(canopy, 3, 0.2, 0.32, 0.5, 0.14, 0.2, srgb(0.04, 0.10, 0.03), srgb(0.12, 0.24, 0.06), true);   // understory
  const emergent = [];
  const te = new THREE.CylinderGeometry(0.012, 0.026, 0.86, 6); te.translate(0, 0.43, 0);
  emergent.push(paint(te, srgb(0.62, 0.58, 0.50), srgb(0.48, 0.44, 0.36)));
  for (let k = 0; k < 4; k++) {    // a few limbs fanning out under the crown
    const a = k / 4 * 6.28 + R(), b = new THREE.CylinderGeometry(0.006, 0.011, 0.3, 4);
    b.translate(0, 0.15, 0); b.rotateZ(0.9); b.rotateY(a); b.translate(0, 0.74, 0);
    emergent.push(paint(b, srgb(0.55, 0.5, 0.42)));
  }
  crown(emergent, 6, 0.9, 0.34, 0.32, 0.15, 0.2, srgb(0.07, 0.15, 0.05), srgb(0.30, 0.44, 0.14), true);
  const palm = [];
  const segs = 6, lean = (R() - 0.5) * 0.12;
  for (let k = 0; k < segs; k++) {
    const y0 = k / segs * 0.86, y1 = (k + 1) / segs * 0.86;
    const g = new THREE.CylinderGeometry(0.016, 0.019, y1 - y0, 6);
    const xo0 = lean * (y0 / 0.86) ** 2, xo1 = lean * (y1 / 0.86) ** 2;
    g.translate(0, (y1 - y0) / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, (xo1 - xo0) / (y1 - y0), 0, 0, 0));
    g.translate(xo0, y0, 0);
    palm.push(paint(g, srgb(0.45, 0.40, 0.32), srgb(0.38, 0.33, 0.25)));
  }
  const topX = lean, topY = 0.86, fronds = 11;
  for (let k = 0; k < fronds; k++) {
    const a = k / fronds * 6.28 + R() * 0.4, up = 0.55 - R() * 0.75, len = 0.36 + R() * 0.12, n = 6;
    const P = [], N = [], C = [];
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const pt = (t) => {
      const h = t * len;
      return new THREE.Vector3(topX, topY, 0).addScaledVector(dir, h).add(new THREE.Vector3(0, up * h - 1.5 * h * h, 0));
    };
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      const w0 = 0.075 * Math.sin(Math.PI * Math.min(1, t0 * 1.2 + 0.08)), w1 = 0.075 * Math.sin(Math.PI * Math.min(1, t1 * 1.2 + 0.08));
      const c0 = pt(t0), c1 = pt(t1);
      const fold = new THREE.Vector3(0, -0.02, 0);
      const l0 = c0.clone().addScaledVector(side, w0).add(fold), r0 = c0.clone().addScaledVector(side, -w0).add(fold);
      const l1 = c1.clone().addScaledVector(side, w1).add(fold), r1 = c1.clone().addScaledVector(side, -w1).add(fold);
      for (const v of [c0, l0, c1, c1, l0, l1, c0, c1, r0, r0, c1, r1]) P.push(v.x, v.y, v.z);
      const col = srgb(0.12, 0.26, 0.07).lerp(srgb(0.36, 0.48, 0.14), t1);
      for (let q = 0; q < 12; q++) { N.push(dir.x * 0.4, 0.9, dir.z * 0.4); C.push(col.r, col.g, col.b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    palm.push(g);
  }
  return { conifer: merge(conifer), decid: merge(decid), canopy: merge(canopy), emergent: merge(emergent), palm: merge(palm) };

  function paintRim(g, c0, c1, r) {
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(Math.hypot(pos.getX(i), pos.getZ(i)) / r, 0, 1);  // lighter at the needle tips
      const c = c0.clone().lerp(c1, t);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }
  function paint(g, c0, c1) {
    if (g.index) g = g.toNonIndexed();
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = c1 ? clamp((pos.getY(i) - 0.15) / 0.8, 0, 1) : 0;
      const c = c1 ? c0.clone().lerp(c1, t) : c0;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g; // keep the smooth normals the geometry came with
  }
  function jitter(g, a) {
    const p = g.attributes.position, r = mulberry32(5);
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + (r() - 0.5) * a, p.getY(i) + (r() - 0.5) * a, p.getZ(i) + (r() - 0.5) * a);
  }
  function merge(list) {
    let n = 0; for (const g of list) n += g.attributes.position.count;
    const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), Cc = new Float32Array(n * 3);
    let o = 0;
    for (const g of list) {
      P.set(g.attributes.position.array, o * 3); Nn.set(g.attributes.normal.array, o * 3); Cc.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count;
    }
    const m = new THREE.BufferGeometry();
    m.setAttribute('position', new THREE.BufferAttribute(P, 3));
    m.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
    m.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
    return m;
  }
}

class TreeManager {
  constructor(scene, terrain) {
    this.scene = scene; this.terrain = terrain;
    this.geo = treeGeometries();
    // geometry is built 1 unit tall; scale per instance to the tree height
    this.mat = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }), { sway: true, foliage: true });
    this.blocks = new Map();
    this.B = 500;
    this.radius = 2000;
    this.shadows = true;
  }
  update(cx, cz) {
    const B = this.B, R = this.radius;
    const want = new Set();
    for (let i = Math.floor((cx - R) / B); i <= Math.floor((cx + R) / B); i++)
      for (let j = Math.floor((cz - R) / B); j <= Math.floor((cz + R) / B); j++) {
        const dx = Math.max(0, Math.abs(cx - (i + 0.5) * B) - B / 2), dz = Math.max(0, Math.abs(cz - (j + 0.5) * B) - B / 2);
        if (dx * dx + dz * dz < R * R) want.add(i + ',' + j);
      }
    let built = 0;
    // nearest first
    const list = [...want].filter((k) => !this.blocks.has(k)).map((k) => { const [i, j] = k.split(',').map(Number); return [k, i, j, Math.hypot(cx - (i + 0.5) * B, cz - (j + 0.5) * B)]; })
      .sort((a, b) => a[3] - b[3]);
    for (const [k, i, j] of list) {
      if (built++ >= 1) break;
      this.blocks.set(k, this._build(i, j));
    }
    for (const [k, objs] of this.blocks) if (!want.has(k)) {
      for (const o of objs) { this.scene.remove(o); o.dispose(); }
      this.blocks.delete(k);
    }
  }
  _build(bi, bj) {
    const T = Terrain.TILE, per = this.B / T;
    const trees = [];
    for (let a = 0; a < per; a++) for (let b = 0; b < per; b++) trees.push(...this.terrain.treeTile(bi * per + a, bj * per + b));
    const out = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
    for (const kind of Object.keys(this.geo)) {
      const list = trees.filter((t) => t.kind === kind);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(this.geo[kind], this.mat, list.length);
      list.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.s * 6.28);
        const w = t.r / 0.42;
        s.set(w, t.h, w);
        p.set(t.x, t.y - 0.3, t.z);
        m4.compose(p, q, s);
        im.setMatrixAt(i, m4);
        const v = 0.82 + 0.36 * ((t.s * 7.31) % 1);
        c.setRGB(v, v * (0.95 + 0.1 * ((t.s * 3.7) % 1)), v * 0.9);
        im.setColorAt(i, c);
      });
      im.castShadow = this.shadows; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.scene.add(im);
      out.push(im);
    }
    return out;
  }
  setRadius(r, shadows) {
    this.radius = r;
    if (shadows !== this.shadows) {
      this.shadows = shadows;
      for (const objs of this.blocks.values()) for (const o of objs) o.castShadow = shadows;
    }
  }
}

// ------------------------------------------------------------------ distant forest
// Beyond the 3D trees, the forest continues as cut-out tree clumps that turn to face the
// camera, out to several kilometres, so ridges and valley sides have a tree-lined texture.
class FarForest {
  constructor(scene, terrain) {
    this.scene = scene; this.terrain = terrain;
    this.B = 1000; this.radius = 5000; this.near = 2000;
    this.blocks = new Map();
    const base = new THREE.PlaneGeometry(1, 1); base.translate(0, 0.5, 0);
    this.base = base;
    this.mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ tAtlas: { value: forestAtlas(JUNGLE) }, uNear: { value: 2000 }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.3, 0.35, 0.4) } }, cloudUniforms),
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aPos; attribute vec2 aSize;
        varying vec2 vUv; varying vec3 vWPos; varying float vTint; varying float vVar;
        void main(){
          vec3 toCam = cameraPosition - aPos.xyz;
          vec2 d = normalize(toCam.xz + 1e-4);
          vec3 right = vec3(-d.y, 0.0, d.x);
          vec3 wp = aPos.xyz + right * position.x * aSize.x + vec3(0.0, position.y * aSize.y, 0.0);
          vWPos = wp; vVar = floor(aPos.w); vTint = fract(aPos.w);
          vUv = vec2((uv.x + vVar) * 0.25, uv.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: NOISE_GLSL + `
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D tAtlas; uniform float uNear; uniform vec3 uSunCol, uAmb;
        varying vec2 vUv; varying float vTint; varying float vVar;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(tAtlas, vUv);
          float dist = length(vWPos - cameraPosition);
          float fade = smoothstep(uNear - 150.0, uNear + 100.0, dist);
          if (t.a < 0.5 || h21(gl_FragCoord.xy) > fade) discard;
          // light as a rough upright volume: sunlit side, shaded underside
          float side = (fract(vUv.x * 4.0) - 0.5) * 2.0;
          vec3 toCam = normalize(cameraPosition - vWPos);
          vec3 right = normalize(vec3(-toCam.z, 0.0, toCam.x));
          vec3 n = normalize(right * side * 0.8 + vec3(0.0, 0.6, 0.0) + toCam * 0.5);
          float lam = max(dot(n, uCloudSun), 0.0) * cloudShade();
          vec3 col = t.rgb * (0.85 + 0.3 * vTint) * (uAmb + uSunCol * lam * 0.9) * (0.75 + 0.25 * vUv.y);
          col = applyHaze(col, vWPos);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }
  setRange(near, radius) {
    this.near = near; this.mat.uniforms.uNear.value = near;
    if (radius !== this.radius) { this.radius = radius; }
  }
  update(cx, cz) {
    const B = this.B, R = this.radius, want = new Set();
    for (let i = Math.floor((cx - R) / B); i <= Math.floor((cx + R) / B); i++)
      for (let j = Math.floor((cz - R) / B); j <= Math.floor((cz + R) / B); j++) {
        const dx = Math.max(0, Math.abs(cx - (i + 0.5) * B) - B / 2), dz = Math.max(0, Math.abs(cz - (j + 0.5) * B) - B / 2);
        const dd = dx * dx + dz * dz, farEdge = Math.hypot(Math.abs(cx - (i + 0.5) * B) + B / 2, Math.abs(cz - (j + 0.5) * B) + B / 2);
        if (dd < R * R && farEdge > this.near - 200) want.add(i + ',' + j);
      }
    const todo = [...want].filter((k) => !this.blocks.has(k)).map((k) => { const [i, j] = k.split(',').map(Number); return [k, i, j, Math.hypot(cx - (i + 0.5) * B, cz - (j + 0.5) * B)]; }).sort((a, b) => a[3] - b[3]);
    let n = 0;
    for (const [k, i, j] of todo) { if (n++ >= 1) break; this.blocks.set(k, this._build(i, j)); }
    for (const [k, m] of this.blocks) if (!want.has(k)) { if (m) { this.scene.remove(m); m.geometry.dispose(); } this.blocks.delete(k); }
  }
  _build(bi, bj) {
    const T = this.terrain, B = this.B, step = 28, r = mulberry32((bi * 92837111) ^ (bj * 689287499) ^ 0x1234);
    const pos = [], size = [];
    for (let a = 0; a < B; a += step) for (let b = 0; b < B; b += step) {
      const x = bi * B + a + r() * step, z = bj * B + b + r() * step;
      const r1 = r(), r2 = r(), r3 = r();
      if (!T.inside(x, z)) continue;
      const dens = T.forestAt(x, z);
      if (r1 > dens * 1.1) continue;
      const y = T.height(x, z);
      if (y < waterLevelAt(x, z) + 1.5) continue;
      const h = JUNGLE ? (24 + r2 * 12) * (1 - Math.max(0, (y - 1000) / 900)) : (20 + r2 * 10) * (1 - Math.max(0, (y - 850) / 900));
      pos.push(x, y - 2, z, Math.floor(r3 * 4) + r2 * 0.99);
      size.push(h * 1.7, h * 1.15);
    }
    if (!pos.length) return null;
    const g = new THREE.InstancedBufferGeometry();
    g.index = this.base.index; g.attributes.position = this.base.attributes.position; g.attributes.uv = this.base.attributes.uv;
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pos), 4));
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(size), 2));
    g.instanceCount = pos.length / 4;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3((bi + 0.5) * B, 700, (bj + 0.5) * B), B * 0.75 + 600);
    const m = new THREE.Mesh(g, this.mat);
    this.scene.add(m);
    return m;
  }
}

// ------------------------------------------------------------------ clouds
function puffTexture() {
  const S = 128, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const r = mulberry32(3);
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    const a = r() * 6.28, d = r() * S * 0.22;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, rad = S * (0.16 + r() * 0.18);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.28); ctx.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class CloudLayer {
  constructor(scene) {
    this.scene = scene;
    this.box = 40000;
    this.base = LAUT ? 3500 : 1750;
    this.tex = puffTexture();
    this.shadowSize = 256;
    this.shadowData = new Uint8Array(this.shadowSize * this.shadowSize * 4);
    this.shadowTex = new THREE.DataTexture(this.shadowData, this.shadowSize, this.shadowSize, THREE.RGBAFormat);
    this.shadowTex.wrapS = this.shadowTex.wrapT = THREE.RepeatWrapping;
    this.shadowTex.magFilter = THREE.LinearFilter; this.shadowTex.minFilter = THREE.LinearFilter;
    this.shadowTex.needsUpdate = true;
    cloudUniforms.uCloudTex.value = this.shadowTex;
    this.offset = new THREE.Vector2();
    this.mesh = null;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: this.tex }, uSunDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() },
        uAmb: { value: new THREE.Color() }, uOffset: { value: new THREE.Vector2() }, uBox: { value: this.box },
        uCam: { value: new THREE.Vector3() }, uFogCol: { value: new THREE.Color() }, uFogDensity: { value: 0.00004 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aPuff; attribute vec3 aCenter; attribute float aShade;
        uniform vec2 uOffset; uniform float uBox; uniform vec3 uCam, uSunDir;
        varying vec2 vUv; varying float vLight; varying float vDist; varying float vBase;
        void main(){
          vec3 c = aCenter; c.xz += uOffset;
          c.xz = mod(c.xz - uCam.xz + uBox * 0.5, uBox) - uBox * 0.5 + uCam.xz;
          vec3 wp = c + aPuff.xyz;
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          mv.xy += position.xy * aPuff.w;
          vUv = uv;
          vec3 dir = normalize(aPuff.xyz + vec3(0.0, 0.4 * aPuff.w, 0.0));
          vLight = clamp(0.5 + 0.5 * dot(dir, uSunDir), 0.0, 1.0) * aShade;
          vBase = clamp(aPuff.y / (aPuff.w * 1.4) + 0.4, 0.0, 1.0);
          vDist = length(wp - cameraPosition);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uTex; uniform vec3 uSunCol, uAmb, uFogCol; uniform float uFogDensity;
        varying vec2 vUv; varying float vLight; varying float vDist; varying float vBase;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(uTex, vUv);
          vec3 col = (uAmb * (0.6 + 0.4 * vBase) + uSunCol * vLight * (0.45 + 0.55 * vBase)) * 2.3;
          float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist * 0.5);
          col = mix(col, uFogCol, fogF);
          float a = t.a * smoothstep(60.0, 260.0, vDist);
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
  }

  build(cover) {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh = null; }
    const r = mulberry32(77);
    const nClusters = Math.round(cover * 260);
    const puffs = [];
    const sd = this.shadowData, S = this.shadowSize;
    const acc = new Float32Array(S * S);
    for (let i = 0; i < nClusters; i++) {
      const cx = (r() - 0.5) * this.box, cz = (r() - 0.5) * this.box;
      const size = 300 + r() * 700 * (0.6 + cover);
      const cy = this.base + r() * 120;
      const n = 8 + Math.floor(size / 45);
      for (let k = 0; k < n; k++) {
        const a = r() * 6.28, d = Math.sqrt(r()) * size * 0.55;
        const ox = Math.cos(a) * d, oz = Math.sin(a) * d * 0.8;
        const dome = 1 - (d / (size * 0.55)) ** 2;
        const oy = r() * size * 0.45 * dome + 20;
        const w = (0.34 + 0.25 * r()) * size * (0.6 + 0.6 * dome);
        puffs.push([cx, cy, cz, ox, oy, oz, w, 0.8 + 0.2 * r()]);
      }
      // shadow footprint
      const px = (cx / this.box + 0.5) * S, pz = (cz / this.box + 0.5) * S, pr = size / this.box * S * 0.8;
      for (let y = Math.floor(pz - pr * 1.5); y <= pz + pr * 1.5; y++) for (let x = Math.floor(px - pr * 1.5); x <= px + pr * 1.5; x++) {
        const dd = Math.hypot(x - px, y - pz) / pr;
        if (dd < 1.5) acc[((y % S + S) % S) * S + ((x % S + S) % S)] += Math.max(0, 1 - dd * dd / 2.25) * 1.2;
      }
    }
    for (let i = 0; i < S * S; i++) { const v = Math.min(1, acc[i]) * 255; sd[i * 4] = v; sd[i * 4 + 1] = v; sd[i * 4 + 2] = v; sd[i * 4 + 3] = 255; }
    this.shadowTex.needsUpdate = true;
    this.coverage = cover;
    if (!puffs.length) return;
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.attributes.position = base.attributes.position; g.attributes.uv = base.attributes.uv;
    const aC = new Float32Array(puffs.length * 3), aP = new Float32Array(puffs.length * 4), aS = new Float32Array(puffs.length);
    puffs.forEach((p, i) => { aC.set([p[0], p[1], p[2]], i * 3); aP.set([p[3], p[4], p[5], p[6]], i * 4); aS[i] = p[7]; });
    g.setAttribute('aCenter', new THREE.InstancedBufferAttribute(aC, 3));
    g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(aP, 4));
    g.setAttribute('aShade', new THREE.InstancedBufferAttribute(aS, 1));
    g.instanceCount = puffs.length;
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.scene.add(this.mesh);
  }

  // cloud shadow 0..1 at a world point, projected along the sun (same texture the terrain uses)
  shadowAt(x, y, z, sun) {
    const S = this.shadowSize;
    const k = Math.max(this.base - y, 0) / Math.max(sun[1], 0.08);
    x += sun[0] * k; z += sun[2] * k;
    const u = ((x - this.offset.x) / this.box + 0.5) * S, v = ((z - this.offset.y) / this.box + 0.5) * S;
    const i = ((Math.floor(u) % S) + S) % S, j = ((Math.floor(v) % S) + S) % S;
    return this.shadowData[(j * S + i) * 4] / 255;
  }
}

// ------------------------------------------------------------------ field props
function buildFieldProps(terrain) {
  const g = new THREE.Group();
  const metal = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.75, 0.75, 0.72), roughness: 0.5, metalness: 0.6 }));
  const red = addWorldShading(new THREE.MeshStandardMaterial({ color: JUNGLE ? srgb(0.48, 0.36, 0.24) : srgb(0.62, 0.16, 0.12), roughness: 0.8 }));
  const wood = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.45, 0.33, 0.22), roughness: 0.9 }));
  const roof = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.28, 0.30, 0.32), roughness: 0.6, metalness: 0.4 }));
  // mooring mast: three legs and a mast head
  const my = terrain.height(MAST.x, MAST.z);
  const mast = new THREE.Group();
  const headH = 5.1;
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2;
    const leg = new THREE.CylinderGeometry(0.05, 0.07, 5.4, 6);
    const m = new THREE.Mesh(leg, metal);
    m.position.set(Math.cos(a) * 0.9, 2.55, Math.sin(a) * 0.9);
    m.lookAt(0, 6.5, 0); m.rotateX(Math.PI / 2);
    m.castShadow = true; mast.add(m);
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, headH, 8), metal);
  pole.position.y = headH / 2; pole.castShadow = true; mast.add(pole);
  const cup = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.4, 12, 1, true), red);
  cup.position.y = headH; cup.rotation.x = Math.PI; mast.add(cup);
  mast.position.set(MAST.x, my, MAST.z);
  g.add(mast);
  // barn / hangar
  const bx = FIELD.x + 120, bz = FIELD.z - 110, by = terrain.height(bx, bz);
  const barn = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(18, 7, 12), red); body.position.y = 3.5; body.castShadow = body.receiveShadow = true; barn.add(body);
  const rf = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.6, 18.6, 3, 1), roof);
  rf.rotation.z = Math.PI / 2; rf.scale.set(1, 1, 0.55); rf.position.y = 7 + 1.6; rf.castShadow = true; barn.add(rf);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.2, 5, 5), wood); door.position.set(9.05, 2.5, 0); barn.add(door);
  barn.position.set(bx, by, bz); barn.rotation.y = 0.3;
  g.add(barn);
  // windsock
  const wsx = FIELD.x + 70, wsz = FIELD.z + 90, wsy = terrain.height(wsx, wsz);
  const ws = new THREE.Group();
  const wp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 6, 6), metal); wp.position.y = 3; wp.castShadow = true; ws.add(wp);
  const sockPivot = new THREE.Group(); sockPivot.position.y = 6; ws.add(sockPivot);
  const sockGeo = new THREE.CylinderGeometry(0.35, 0.16, 2.4, 12, 6, true); sockGeo.rotateZ(Math.PI / 2); sockGeo.translate(1.2, 0, 0);
  const sockCol = new Float32Array(sockGeo.attributes.position.count * 3);
  for (let i = 0; i < sockGeo.attributes.position.count; i++) {
    const band = Math.floor(sockGeo.attributes.position.getX(i) / 0.48) % 2;
    const c = band ? srgb(0.95, 0.95, 0.95) : srgb(0.95, 0.35, 0.05);
    sockCol.set([c.r, c.g, c.b], i * 3);
  }
  sockGeo.setAttribute('color', new THREE.BufferAttribute(sockCol, 3));
  const sock = new THREE.Mesh(sockGeo, addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })));
  sock.castShadow = true;
  sockPivot.add(sock);
  ws.position.set(wsx, wsy, wsz);
  g.add(ws);
  // a few hay bales
  const r = mulberry32(12);
  const baleG = new THREE.CylinderGeometry(0.75, 0.75, 1.2, 14); baleG.rotateZ(Math.PI / 2);
  const baleM = addWorldShading(new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.68, 0.40), roughness: 1 }));
  for (let i = 0; i < (JUNGLE ? 0 : 9); i++) {
    const x = FIELD.x - 150 + r() * 80, z = FIELD.z + 120 + r() * 70;
    const b = new THREE.Mesh(baleG, baleM); b.position.set(x, terrain.height(x, z) + 0.72, z); b.rotation.y = r() * 3; b.castShadow = true;
    g.add(b);
  }
  return { group: g, sockPivot, sock, sockPos: [wsx, wsy + 6, wsz] };
}

// ------------------------------------------------------------------ sky colours
function skyColors(el) {
  // horizon and zenith colours by sun elevation (approximate, matches the Preetham sky at low turbidity)
  const day = { h: srgb(0.74, 0.82, 0.92), z: srgb(0.30, 0.50, 0.86) };
  const low = { h: srgb(0.98, 0.72, 0.48), z: srgb(0.32, 0.42, 0.68) };
  const dusk = { h: srgb(0.32, 0.30, 0.40), z: srgb(0.08, 0.10, 0.20) };
  const t1 = smoothstep(-4, 12, el), t2 = smoothstep(8, 30, el);
  const h = dusk.h.clone().lerp(low.h, t1).lerp(day.h, t2);
  const z = dusk.z.clone().lerp(low.z, t1).lerp(day.z, t2);
  return { h, z };
}

// ------------------------------------------------------------------ world
export class World {
  constructor(renderer, terrain) {
    this.renderer = renderer;
    this.terrain = terrain;
    this.scene = new THREE.Scene();
    this.sky = new Sky();
    this.sky.scale.setScalar(90000);
    const su = this.sky.material.uniforms;
    su.turbidity.value = 3.2; su.rayleigh.value = 1.4; su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.82;
    this.scene.add(this.sky);
    this.skyScene = new THREE.Scene();
    this.skyForEnv = new Sky(); this.skyForEnv.scale.setScalar(1000);
    Object.assign(this.skyForEnv.material.uniforms.turbidity, { value: 3.2 });
    this.skyScene.add(this.skyForEnv);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -160; sc.right = 160; sc.top = 160; sc.bottom = -160; sc.near = 10; sc.far = 3000;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd4ff, 0x4a4030, 0.25);
    this.scene.add(this.hemi);
    this.scene.fog = new THREE.FogExp2(0xbfd0e0, 0.00004);

    this.terrainMat = addWorldShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }), { terrain: true });
    this.terrainStride = 0;
    this.far = buildFarTerrain(terrain);
    this.scene.add(this.far);
    this.waterMat = waterMaterial();
    this.water = buildWater(this.waterMat);
    this.scene.add(this.water);
    this.reflection = new WaterReflection(renderer, this.scene, this.water);
    if (LAUT) {
      this.falls = new Waterfalls(this.scene, terrain, L.D.falls.filter((f) => f.top - f.bottom > 45));
      su.turbidity.value = 2.4; su.rayleigh.value = 1.2;
    }
    if (JUNGLE) {
      this.pools = buildPoolWater(terrain, this.waterMat);
      this.scene.add(this.pools);
      this.reflection.hide.push(this.pools);
      this.falls = new Waterfalls(this.scene, terrain, J.FALLS);
      const fu = this.waterMat.uniforms;
      this.falls.foam.forEach((f, i) => fu.uFoam.value[i].copy(f));
      fu.uFoamN.value = this.falls.foam.length;
      su.turbidity.value = 5.5; su.mieCoefficient.value = 0.006;
      this.skyForEnv.material.uniforms.turbidity.value = 5.5;
    }
    if (LAUT) {
      // real terrain, aerial photo and surveyed trees (round 2)
      this.swissTerrain = new SwissTerrain(this);
      this.swissTrees = new SwissTrees(this);
      this.trees = { setRadius() {}, update() {} };
      this.farForest = null;
    } else {
      this.trees = new TreeManager(this.scene, terrain);
      this.farForest = new FarForest(this.scene, terrain);
    }
    const gt = groundTextures();
    groundUniforms.tGrass.value = gt.grass; groundUniforms.tForestFloor.value = gt.forest;
    groundUniforms.tRock.value = gt.rock; groundUniforms.tSnow.value = gt.snow;
    this.clouds = new CloudLayer(this.scene);
    this.vclouds = new VolumeClouds(this.scene, this.clouds.base, LAUT ? 1100 : 750);
    this.props = buildFieldProps(terrain);
    this.scene.add(this.props.group);
    this.lastEnvEl = -999;
    this.sunVec = new THREE.Vector3(0, 1, 0);
    this._heightTexture(terrain);
    this._night();
    this.grass = new Grass(this.scene, terrain, this.swissTerrain);
  }

  _night() {
    // stars and a moon for night flying
    const r = mulberry32(2718), P = [], C = [];
    for (let i = 0; i < 2600; i++) {
      const z = r() * 0.98 + 0.02, a = r() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      P.push(Math.cos(a) * rr * 60000, z * 60000, Math.sin(a) * rr * 60000);
      const b = Math.pow(r(), 3) * 0.9 + 0.1, t = r();
      C.push(b * (0.85 + 0.15 * t), b * 0.9, b * (1.05 - 0.15 * t));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
    this.stars.frustumCulled = false; this.stars.renderOrder = -2; this.stars.visible = false;
    this.scene.add(this.stars);
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d'), gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,252,240,1)'); gr.addColorStop(0.42, 'rgba(250,246,232,1)'); gr.addColorStop(0.5, 'rgba(200,210,255,0.25)'); gr.addColorStop(1, 'rgba(160,180,255,0)');
    c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
    c.fillStyle = 'rgba(180,175,165,0.35)'; for (const [x, y, rad] of [[52, 50, 9], [74, 70, 7], [60, 78, 5], [78, 48, 4]]) { c.beginPath(); c.arc(x, y, rad, 0, 7); c.fill(); }
    const mt = new THREE.CanvasTexture(cv); mt.colorSpace = THREE.SRGBColorSpace;
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: mt, transparent: true, depthWrite: false, fog: false }));
    this.moon.scale.setScalar(2600); this.moon.visible = false; this.moon.renderOrder = -1;
    this.scene.add(this.moon);
    this.moonDir = new THREE.Vector3(-0.45, 0.62, 0.64).normalize();
  }
  _heightTexture(T) {
    const n1 = T.N + 1, half = new Uint16Array(n1 * n1);
    for (let k = 0; k < half.length; k++) half[k] = THREE.DataUtils.toHalfFloat(T.h[k]);
    const tex = new THREE.DataTexture(half, n1, n1, THREE.RedFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    cloudUniforms.uHMap.value = tex;
    cloudUniforms.uHMapInfo.value.set(-T.half - T.cell / 2, -T.half - T.cell / 2, n1 * T.cell, 1);
    if (LAUT) {
      const s8 = new Uint8Array(n1 * n1);
      for (let k = 0; k < s8.length; k++) s8[k] = Math.round(L.D.sky[k] * 255);
      const st = new THREE.DataTexture(s8, n1, n1, THREE.RedFormat, THREE.UnsignedByteType);
      st.magFilter = st.minFilter = THREE.LinearFilter; st.needsUpdate = true;
      cloudUniforms.uSkyMap.value = st; cloudUniforms.uSkyOn.value = 1;
      cloudUniforms.uHazeBase.value = 800;
    } else {
      cloudUniforms.uSkyMap.value = tex;
    }
  }

  setQuality(q) {
    const s = { phone: [1024, 700, false, 2, 3000], low: [1024, 1000, false, 1, 4000], medium: [2048, 1500, true, 1, 5500], high: [4096, 2000, true, 1, 7000] }[q] || [2048, 1500, true, 1, 5500];
    if (this.farForest) this.farForest.setRange(s[1] - 100, s[4]);
    this.quality = q; this.applyReflection();
    if (this.swissTrees) this.swissTrees.setQuality(q);
    if (!LAUT && s[3] !== this.terrainStride) {
      if (this.terrainGroup) { this.scene.remove(this.terrainGroup); this.terrainGroup.traverse((o) => o.geometry && o.geometry.dispose()); }
      this.terrainGroup = buildTerrainChunks(this.terrain, this.terrainMat, s[3]);
      this.scene.add(this.terrainGroup);
      this.terrainStride = s[3];
    }
    cloudUniforms.uShSteps.value = { phone: 12, low: 16, medium: 24, high: 30 }[q] || 24;
    cloudUniforms.uShGrow.value = Math.pow(9000 / 22, 1 / cloudUniforms.uShSteps.value);
    this.sun.shadow.mapSize.set(s[0], s[0]);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    this.trees.setRadius(s[1], s[2]);
    this.grass.enabled = q === 'high' || q === 'medium';
    // volumetric clouds on Medium and High; flat puffs otherwise
    this.vclouds.enabled = q === 'high' || q === 'medium';
    this.vclouds.mat.uniforms.uSteps.value = q === 'high' ? 40 : 24;
    if (this.clouds.mesh) this.clouds.mesh.visible = !this.vclouds.enabled;
    if (this.falls) this.falls.setSprayCount({ phone: 24, low: 36, medium: 60, high: 80 }[q] || 60);
  }

  setReflections(on) { this.reflectionsOn = on; this.applyReflection(); }
  applyReflection() {
    const r = { phone: [0.25, 3], low: [0.33, 2], medium: [0.45, 1], high: [0.6, 1] }[this.quality] || [0.45, 1];
    this.reflection.configure(this.reflectionsOn !== false, r[0], r[1]);
  }
  // per-frame work that needs the camera: terrain detail levels and nearby trees
  preRender(camera) {
    if (this.swissTerrain) this.swissTerrain.update(camera, this.quality);
    if (this.swissTrees) this.swissTrees.update(camera);
  }
  renderReflection(camera) {
    if (this.pools) {
      // mirror in the water surface nearest the camera that lies below it
      const c = camera.position;
      let best = WORLD.waterLevel, bd = 1e9;
      for (const p of J.POOL_CENTRES) {
        if (p.L > c.y - 0.5) continue;
        const d = Math.max(0, Math.hypot(c.x - p.x, c.z - p.z) - p.r) + (c.y - p.L) * 0.5;
        if (d < bd) { bd = d; best = p.L; }
      }
      const here = waterLevelAt(c.x, c.z);
      if (here < c.y - 0.5 && Math.abs(here - WORLD.waterLevel) > 0.1) best = here;
      this.reflection.level = best;
    }
    this.reflection.render(camera);
  }

  setCloudCover(c) { if (c !== this.clouds.coverage) { this.clouds.build(c); if (this.clouds.mesh) this.clouds.mesh.visible = !this.vclouds.enabled; } }

  update(dt, simTime, sun, focus, windVec) {
    // sun direction and colours
    const sv = this.sunVec.set(sun.vec[0], sun.vec[1], sun.vec[2]);
    const el = sun.elevation;
    this.sky.material.uniforms.sunPosition.value.copy(sv);
    this.skyForEnv.material.uniforms.sunPosition.value.copy(sv);
    const warm = smoothstep(-2, 25, el);
    const sunCol = new THREE.Color().setRGB(1.0, 0.55 + 0.42 * warm, 0.30 + 0.62 * warm);
    const bright = smoothstep(-3, 6, el);
    this.sun.color.copy(sunCol);
    this.sun.intensity = 3.2 * bright;
    const night = 1 - smoothstep(-9, -3, el);
    const ld = night > 0.5 ? this.moonDir : sv;          // the light that shades the world: sun, or moon at night
    this.lightDir = ld;
    if (night > 0.5) { this.sun.color.setRGB(0.62, 0.72, 1.0); this.sun.intensity = 0.65 * night; }
    this.stars.visible = this.moon.visible = night > 0.02;
    if (night > 0.02) {
      this.stars.material.opacity = night; this.stars.position.copy(focus);
      this.moon.position.copy(focus).addScaledVector(this.moonDir, 55000); this.moon.material.opacity = night;
    }
    this.sun.position.set(focus.x + ld.x * 1500, focus.y + ld.y * 1500, focus.z + ld.z * 1500);
    // snap the shadow camera to its texel grid to stop shimmer
    const ts = 320 / this.sun.shadow.mapSize.x;
    this.sun.target.position.set(Math.round(focus.x / ts) * ts, Math.round(focus.y / ts) * ts, Math.round(focus.z / ts) * ts);
    this.sun.target.updateMatrixWorld();
    const sc = skyColors(el);
    const fogCol = sc.h.clone().multiplyScalar(0.55 + 0.45 * bright);
    this.scene.fog.color.copy(fogCol);
    this.hemi.intensity = 0.15 + 0.25 * bright;
    this.hemi.color.copy(sc.z); this.hemi.groundColor.setRGB(0.25, 0.22, 0.16);
    if (Math.abs(el - this.lastEnvEl) > 0.8) {
      this.lastEnvEl = el;
      if (this.envRT) this.envRT.dispose();
      this.envRT = this.pmrem.fromScene(this.skyScene, 0.04);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 0.35 + 0.45 * bright;
    }
    this.renderer.toneMappingExposure = 0.42 + 0.18 * (1 - bright) + 0.9 * night;
    if (night > 0.5) { this.hemi.color.setRGB(0.35, 0.45, 0.75); this.hemi.intensity = 0.25; }
    // water
    const wu = this.water.material.uniforms;
    wu.uSunDir.value.copy(ld); wu.uSunCol.value.copy(sunCol).multiplyScalar(bright);
    if (night > 0.5) wu.uSunCol.value.setRGB(0.25, 0.3, 0.42);
    wu.uHorizon.value.copy(sc.h).multiplyScalar(0.8 * (0.3 + 0.7 * bright)); wu.uZenith.value.copy(sc.z).multiplyScalar(0.3 + 0.7 * bright);
    wu.uFogCol.value.copy(fogCol); wu.uFogDensity.value = this.scene.fog.density;
    if (this.waterWind) { wu.uWindDir.value.set(this.waterWind[0], this.waterWind[1]); wu.uWindSpeed.value = this.waterWind[2]; }
    // clouds
    const cu = this.clouds.mat.uniforms;
    cu.uSunDir.value.copy(sv); cu.uSunCol.value.copy(sunCol).multiplyScalar(0.95 * bright);
    cu.uAmb.value.copy(sc.z).lerp(new THREE.Color(0.8, 0.82, 0.86), 0.5).multiplyScalar(0.25 + 0.6 * bright);
    this.clouds.offset.x += windVec[0] * 1.6 * dt; this.clouds.offset.y += windVec[1] * 1.6 * dt;
    cu.uOffset.value.copy(this.clouds.offset);
    cu.uCam.value.copy(focus);
    cu.uFogCol.value.copy(fogCol); cu.uFogDensity.value = this.scene.fog.density;
    cloudUniforms.uCloudOffset.value.copy(this.clouds.offset);
    if (this.vclouds.enabled && this.camPos) {
      const ambTop = sc.z.clone().lerp(new THREE.Color(0.85, 0.88, 0.95), 0.4).multiplyScalar(0.5 + 0.9 * bright);
      const ambBot = ambTop.clone().multiplyScalar(0.55);
      this.vclouds.update(this.camPos, ld, sunCol.clone().multiplyScalar(bright), ambTop, ambBot, fogCol);
      this.vclouds.mat.uniforms.uHazeDensity.value = cloudUniforms.uHazeDensity.value;
    }
    cloudUniforms.uCloudStrength.value = 0.75 * bright;
    cloudUniforms.uCloudSun.value.copy(ld);
    cloudUniforms.uCloudBase.value = this.clouds.base;
    cloudUniforms.uTime.value = simTime;
    cloudUniforms.uWind.value.set(windVec[0] * 0.05, windVec[1] * 0.05);
    this.trees.update(focus.x, focus.z);
    if (this.farForest) {
      this.farForest.update(focus.x, focus.z);
      const ff = this.farForest.mat.uniforms;
      ff.uSunCol.value.copy(sunCol).multiplyScalar(bright);
      ff.uAmb.value.copy(sc.z).lerp(new THREE.Color(0.55, 0.6, 0.55), 0.5).multiplyScalar(0.22 + 0.3 * bright);
    }
    // haze colour follows the sky's horizon; mist lies in the valley around dawn
    cloudUniforms.uHazeCol.value.copy(fogCol);
    cloudUniforms.uHazeSun.value.copy(sunCol).multiplyScalar(0.55 + 0.5 * bright).lerp(fogCol, 0.35);
    cloudUniforms.uMistCol.value.copy(fogCol).lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(0.6 + 0.4 * bright);
    const hr = this.hour ?? 12;
    if (this.camPos) {
      const ga = sc.z.clone().lerp(new THREE.Color(0.6, 0.7, 0.55), 0.5).multiplyScalar(0.35 + 0.5 * bright);
      this.grass.update(this.camPos, this.camPos.y - this.terrain.height(this.camPos.x, this.camPos.z), sunCol.clone().multiplyScalar(bright * 2.2), ga);
    }
    const mistBoost = this.preset === 'misty' ? 1.4 + 0.6 * smoothstep(9.5, 6.5, hr) : 0;
    cloudUniforms.uMist.value = mistBoost || this.mistOverride || (JUNGLE
      ? 1.2 * smoothstep(4.3, 5.6, hr) * (1 - smoothstep(7.2, 10.0, hr)) + 0.12 + 0.35 * smoothstep(18.5, 20.5, hr)
      : smoothstep(4.3, 5.6, hr) * (1 - smoothstep(6.4, 8.8, hr)) + 0.25 * smoothstep(19.5, 21, hr));
    if (this.falls) {
      const amb = sc.z.clone().lerp(new THREE.Color(0.75, 0.8, 0.82), 0.5).multiplyScalar(0.3 + 0.45 * bright);
      this.falls.update(sunCol.clone().multiplyScalar(bright), amb, this.waterWind || [0, 0, 0]);
      if (this.valley) this.valley.update(dt, simTime, sunCol.clone().multiplyScalar(bright), amb, this.waterWind || [0, 0, 0]);
    }
  }
}
