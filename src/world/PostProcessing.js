import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const _sp = new THREE.Vector3();
const _cf = new THREE.Vector3();

// Linear-space grade before tone mapping: vignette + gentle warm/cool split toning.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uVignette: { value: 0.9 }, uNight: { value: 0 }, uTime: { value: 0 },
    uSunUv: { value: new THREE.Vector2(0.5, 0.5) }, uSunVis: { value: 0 }, uGolden: { value: 0 }, uAspect: { value: 1.7 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uVignette; uniform float uNight; uniform float uTime;
    uniform vec2 uSunUv; uniform float uSunVis; uniform float uGolden; uniform float uAspect;
    varying vec2 vUv;
    float grainHash(vec2 p) { p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113)); return fract(p.x * p.y * (p.x + p.y)); }
    void main() {
      vec2 p = vUv - 0.5;
      // (chromatic aberration off: it split thin dark edges into red/cyan double lines)
      vec2 ca = vec2(0.0);
      vec4 c = texture2D(tDiffuse, vUv);
      c.r = texture2D(tDiffuse, vUv + ca).r;
      c.b = texture2D(tDiffuse, vUv - ca).b;
      c.rgb *= clamp(1.0 - dot(p, p) * uVignette, 0.0, 1.0);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // night: teal shadows, magenta-warm highlights
      vec3 shadowTint = mix(vec3(1.0, 1.0, 1.02), vec3(0.82, 0.98, 1.16), uNight);
      vec3 highTint = mix(vec3(1.05, 1.01, 0.94), vec3(1.08, 0.94, 1.02), uNight);
      // film grain (luma-weighted)
      // very faint film grain, only in the shadows (on bright signs / billboards it read as crawling noise)
      c.rgb += (grainHash(vUv * 1013.0 + fract(uTime * 7.31) * 97.0) - 0.5) * 0.008 * (1.0 - smoothstep(0.05, 0.35, l));
      // slight saturation boost
      c.rgb = mix(vec3(l), c.rgb, 1.08);
      c.rgb *= mix(shadowTint, highTint, smoothstep(0.05, 0.8, l));
      // golden hour: warm veiling glare around the low sun + lifted, hazy shadows (camera looking into the light)
      vec2 d = (vUv - uSunUv) * vec2(uAspect, 1.0);
      float r = length(d);
      vec3 sunCol = vec3(1.0, 0.62, 0.3);
      float glare = (exp(-r * 3.2) * 0.45 + exp(-r * 10.0) * 1.6) * uSunVis;
      c.rgb += sunCol * glare * (0.35 + 0.65 * uGolden);
      float veil = uSunVis * uGolden * 0.06 + uGolden * 0.015;
      c.rgb = mix(c.rgb, sunCol * 0.9, veil * (1.0 - smoothstep(0.0, 1.2, l)));
      c.rgb *= mix(vec3(1.0), vec3(1.09, 0.99, 0.86), uGolden);
      gl_FragColor = c;
    }`,
};

// Post-processing chain: scene (4x MSAA, HDR) -> GTAO (ultra) -> bloom -> grade -> tone map/sRGB.
export class PostProcessing {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));

    this.gtao = new GTAOPass(scene, camera, size.x, size.y);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.blendIntensity = 0.85;
    this.gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 12 });
    this.gtao.enabled = false;
    this.composer.addPass(this.gtao);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.4, 0.55, 0.92);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
  }

  setQuality({ post, ao }) {
    this.enabled = post;
    this.gtao.enabled = ao;
  }

  setPixelRatio(pr) {
    this.composer.setPixelRatio(pr);
  }

  setSize(w, h) {
    this.composer.setSize(w, h);
  }

  // sunDir: world direction toward the sun
  update(night, sunDir) {
    const u = this.grade.uniforms;
    let golden = 0;
    let vis = 0;
    if (sunDir) {
      // golden hour when the sun is low but above the horizon
      golden = sunDir.y > -0.03 ? Math.max(0, 1 - Math.abs(sunDir.y - 0.1) / 0.28) : 0;
      _sp.copy(this.camera.position).addScaledVector(sunDir, 1000).project(this.camera);
      const facing = _cf.set(0, 0, -1).applyQuaternion(this.camera.quaternion).dot(sunDir);
      if (_sp.z < 1 && facing > 0) {
        u.uSunUv.value.set(_sp.x * 0.5 + 0.5, _sp.y * 0.5 + 0.5);
        const off = Math.max(Math.abs(_sp.x), Math.abs(_sp.y));
        vis = Math.max(0, 1 - Math.max(0, off - 0.8) / 0.9) * Math.min(1, facing * 2.5) * Math.max(0, Math.min(1, sunDir.y * 8 + 0.4));
      }
      u.uAspect.value = this.camera.aspect;
    }
    u.uGolden.value += (golden * (1 - night) - u.uGolden.value) * 0.1;
    u.uSunVis.value += (vis * (1 - night) * (1 - (this.rain || 0) * 0.8) - u.uSunVis.value) * 0.2;
    this.bloom.strength = 0.2 + 0.15 * night + 0.2 * u.uGolden.value;
    this.bloom.radius = 0.35;
    // only genuinely bright things glow: sun, lamps, neon, signals, explosions (tight halos, not haze)
    this.bloom.threshold = 1.4 - 0.15 * night;
    this.grade.uniforms.uNight.value = night;
    this.grade.uniforms.uTime.value = performance.now() / 1000;
  }

  render() {
    if (this.enabled) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
