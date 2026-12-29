// Volumetric clouds for the Medium and High settings.
//
// A slab of cloud between a base and a top height, drawn on a large plane that follows the camera.
// Each pixel marches through the slab along the view ray: the coverage comes from the same
// weather map that casts the cloud shadows on the ground (so shadows and clouds match), eroded by
// 3D noise into billowing tops and ragged bases. Light is marched a few steps toward the sun
// (self-shadowing), with forward scattering for the silver lining and a sky-coloured ambient.

import * as THREE from '../lib/three.module.min.js';
import { cloudUniforms } from './scene.js';
import { mulberry32 } from './noise.js';

function noise3D(N) {
  // tileable value-noise fbm in a small 3D texture
  const r = mulberry32(4711), G = 8, lat = new Float32Array(G * G * G).map(() => r());
  const at = (x, y, z) => lat[((z % G + G) % G) * G * G + ((y % G + G) % G) * G + ((x % G + G) % G)];
  const vn = (x, y, z, f) => {
    const X = x * f, Y = y * f, Z = z * f, i = Math.floor(X), j = Math.floor(Y), k = Math.floor(Z);
    const u = X - i, v = Y - j, w = Z - k, s = (t) => t * t * (3 - 2 * t);
    const a = s(u), b = s(v), c = s(w);
    const l = (p, q, t) => p + (q - p) * t;
    return l(l(l(at(i, j, k), at(i + 1, j, k), a), l(at(i, j + 1, k), at(i + 1, j + 1, k), a), b),
      l(l(at(i, j, k + 1), at(i + 1, j, k + 1), a), l(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), a), b), c);
  };
  const d = new Uint8Array(N * N * N);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const p = [x / N * G, y / N * G, z / N * G];
    // Worley-ish puffiness from the inverted value noise, plus octaves
    let v = 0.55 * vn(...p, 1) + 0.28 * vn(...p, 2) + 0.17 * vn(...p, 4);
    v = Math.pow(v, 1.3);
    d[(z * N + y) * N + x] = Math.round(Math.min(1, v) * 255);
  }
  const t = new THREE.Data3DTexture(d, N, N, N);
  t.format = THREE.RedFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

const VS = `
varying vec3 vWorld;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`;
const FS = `
precision highp sampler3D;
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uCloudTex; uniform vec2 uCloudOffset; uniform float uCloudScale;
uniform sampler3D tNoise; uniform float uBase, uTop, uCover, uSteps, uTime;
uniform vec3 uSunDir, uSunCol, uAmbTop, uAmbBot, uHazeCol; uniform float uHazeDensity; uniform vec2 uWind;
varying vec3 vWorld;
float hg(float c, float g){ float g2 = g * g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
float density(vec3 p, bool detail){
  float h = (p.y - uBase) / (uTop - uBase);
  if (h < 0.0 || h > 1.0) return 0.0;
  float wm = texture2D(uCloudTex, (p.xz - uCloudOffset) * uCloudScale + 0.5).r;
  // rounded tops and flat-ish bases
  float prof = smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.45, h);
  float cov = clamp(wm * 1.25, 0.0, 1.0);
  vec3 q = p * 0.00055 + vec3(uTime * 0.004, 0.0, uTime * 0.002);
  float n = texture(tNoise, q).r;
  float d = cov * prof - (1.0 - n) * 0.62 - h * 0.15;
  if (detail && d > 0.0) {
    float n2 = texture(tNoise, p * 0.0031 + vec3(0.0, uTime * 0.01, 0.0)).r;
    d -= (1.0 - n2) * 0.16 * (1.0 - h * 0.5);
  }
  return max(d, 0.0) * 4.0;
}
void main(){
  #include <logdepthbuf_fragment>
  vec3 ro = cameraPosition, rd = normalize(vWorld - cameraPosition);
  // the ray's stretch through the slab
  float t0, t1;
  if (abs(rd.y) < 1e-3) discard;
  float ta = (uBase - ro.y) / rd.y, tb = (uTop - ro.y) / rd.y;
  t0 = max(min(ta, tb), 0.0); t1 = max(ta, tb);
  if (t1 <= 0.0) discard;
  t1 = min(t1, t0 + 9000.0);
  float steps = uSteps, dt = (t1 - t0) / steps;
  float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float T = 1.0; vec3 L = vec3(0.0);
  float cosT = dot(rd, uSunDir);
  float phase = mix(hg(cosT, 0.6), hg(cosT, -0.2), 0.3) * 4.0 * 3.14159;
  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps || T < 0.02) break;
    float t = t0 + (float(i) + jit) * dt;
    vec3 p = ro + rd * t;
    float d = density(p, t < 6000.0);
    if (d <= 0.0) continue;
    // light: a few steps toward the sun
    float ld = 0.0;
    for (int j = 1; j <= 4; j++) ld += density(p + uSunDir * (float(j * j) * 45.0), false) * float(j) * 45.0;
    float sunT = max(exp(-ld * 0.006), 0.4 * exp(-ld * 0.0015));   // with a cheap multiple-scattering tail
    float powder = 1.0 - exp(-d * 0.6);
    float h = (p.y - uBase) / (uTop - uBase);
    vec3 amb = mix(uAmbBot, uAmbTop, h);
    vec3 S = uSunCol * sunT * phase * mix(0.6, 1.0, powder) + amb;
    float ext = d * 0.0065 * dt;
    float a = 1.0 - exp(-ext);
    L += T * a * S;
    T *= 1.0 - a;
  }
  float alpha = 1.0 - T;
  if (alpha < 0.003) discard;
  // haze over distance
  float dist = t0 + 200.0;
  float hz = 1.0 - exp(-dist * uHazeDensity * 0.7);
  vec3 col = L / max(alpha, 1e-3);
  col = mix(col, uHazeCol, hz);
  // fade toward the horizon so the plane's edge never shows
  alpha *= smoothstep(0.015, 0.08, abs(rd.y));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class VolumeClouds {
  constructor(scene, base, thick) {
    this.base = base; this.top = base + thick;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uCloudTex: cloudUniforms.uCloudTex, uCloudOffset: cloudUniforms.uCloudOffset, uCloudScale: cloudUniforms.uCloudScale, uTime: cloudUniforms.uTime,
        tNoise: { value: noise3D(64) }, uBase: { value: this.base }, uTop: { value: this.top }, uCover: { value: 0.3 }, uSteps: { value: 32 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmbTop: { value: new THREE.Color(0.6, 0.65, 0.75) }, uAmbBot: { value: new THREE.Color(0.35, 0.38, 0.45) },
        uHazeCol: { value: new THREE.Color(0.7, 0.78, 0.88) }, uHazeDensity: { value: 1 / 40000 }, uWind: cloudUniforms.uWind,
      },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(90000, 90000).rotateX(-Math.PI / 2), this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.enabled = true;
  }
  update(cam, sunDir, sunCol, ambTop, ambBot, hazeCol) {
    const u = this.mat.uniforms;
    // draw on the face of the slab the camera looks into
    const inside = cam.y > this.base && cam.y < this.top;
    this.mesh.position.set(cam.x, cam.y < this.base ? this.base : this.top, cam.z);
    if (inside) this.mesh.position.y = cam.y + (sunDir.y > 0 ? -1 : 1);
    u.uSunDir.value.copy(sunDir); u.uSunCol.value.copy(sunCol).multiplyScalar(2.2);
    u.uAmbTop.value.copy(ambTop); u.uAmbBot.value.copy(ambBot); u.uHazeCol.value.copy(hazeCol);
    this.mesh.visible = this.enabled;
  }
}
