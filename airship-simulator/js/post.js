// Post-processing for the medium and high settings: restrained bloom, light shafts from the
// sun streaming past ridges and clouds, and a gentle colour grade with a vignette. Uses the
// stock three.js EffectComposer passes (MIT, vendored from three 0.170.0).
import * as THREE from '../lib/three.module.min.js';
import { EffectComposer } from '../lib/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../lib/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from '../lib/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from '../lib/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../lib/jsm/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uSunVis: { value: 0 }, uRays: { value: 0.35 },
    uSunCol: { value: new THREE.Color(1, 0.9, 0.75) }, uAspect: { value: 1 }, uGrade: { value: 1 },
    uShadowTint: { value: new THREE.Color(0.96, 0.98, 1.04) }, uHighTint: { value: new THREE.Color(1.04, 1.0, 0.95) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uSunVis, uRays, uAspect, uGrade;
    uniform vec3 uSunCol, uShadowTint, uHighTint; varying vec2 vUv;
    float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    void main(){
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      // light shafts: march toward the sun over the bright sky only
      if (uSunVis > 0.01 && uRays > 0.0) {
        vec2 d = (uSun - vUv); float L = length(d * vec2(uAspect, 1.0));
        vec2 st = d / 40.0; vec2 p = vUv; float acc = 0.0, w = 1.0;
        for (int i = 0; i < 40; i++) {
          p += st;
          vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb;
          float b = max(luma(s) - 1.2, 0.0);
          acc += b * w; w *= 0.975;
        }
        acc /= 40.0;
        col += uSunCol * acc * uRays * uSunVis * smoothstep(1.4, 0.0, L);
      }
      // grade: cool shadows, warm highlights, a touch more saturation, soft vignette
      float l = luma(col);
      float hi = smoothstep(0.05, 1.2, l);
      vec3 g = col * mix(uShadowTint, uHighTint, hi);
      g = mix(vec3(luma(g)), g, 1.07);
      vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0);
      g *= 1.0 - 0.22 * smoothstep(0.35, 1.05, length(v));
      gl_FragColor = vec4(mix(col, g, uGrade), 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.enabled = false;
    const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.55, 1.9);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.tmp = new THREE.Vector3();
  }
  configure(quality) {
    this.enabled = quality === 'high' || quality === 'medium';
    this.bloom.enabled = this.enabled;
    this.grade.uniforms.uRays.value = quality === 'high' ? 0.4 : 0.0;
  }
  setSize(w, h, pr) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); this.grade.uniforms.uAspect.value = w / h; }
  render(sunVec, sunCol) {
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    const c = this.camera, p = this.tmp.set(sunVec.x, sunVec.y, sunVec.z).multiplyScalar(50000).add(c.position);
    p.project(c);
    const u = this.grade.uniforms;
    const inFront = p.z < 1 && sunVec.y > -0.02;
    u.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    u.uSunVis.value = inFront ? (1 - Math.min(1, Math.max(0, Math.hypot(p.x, p.y) - 1) / 0.8)) * Math.min(1, sunVec.y * 6 + 0.2) : 0;
    if (sunCol) u.uSunCol.value.copy(sunCol);
    this.composer.render();
  }
}
