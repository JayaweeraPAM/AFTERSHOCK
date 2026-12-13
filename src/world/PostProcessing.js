import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

const _sp = new THREE.Vector3();
const _cf = new THREE.Vector3();

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// ---- cheap "dual filter" bloom -----------------------------------------------------------------
// prefilter (soft threshold) at half resolution, then a short down / up chain. Every pass is at half
// resolution or less: a fraction of UnrealBloomPass's cost, which matters a lot on integrated GPUs.
const PREFILTER = /* glsl */ `
  uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uThreshold; uniform float uKnee;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb * 4.0;
    c += texture2D(tDiffuse, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2( 1.0, -1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2(-1.0,  1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2( 1.0,  1.0) * uTexel).rgb;
    c = min(c / 8.0, vec3(24.0)); // clamp fireflies (sun glints) so the bloom doesn't flicker
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 1e-4);
    float w = max(soft, br - uThreshold) / max(br, 1e-4);
    gl_FragColor = vec4(c * w, 1.0);
  }`;
const DOWN = /* glsl */ `
  uniform sampler2D tDiffuse; uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb * 4.0;
    c += texture2D(tDiffuse, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2( 1.0, -1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2(-1.0,  1.0) * uTexel).rgb;
    c += texture2D(tDiffuse, vUv + vec2( 1.0,  1.0) * uTexel).rgb;
    gl_FragColor = vec4(c / 8.0, 1.0);
  }`;
const UP = /* glsl */ `
  uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uWeight;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel;
    vec3 c = texture2D(tDiffuse, vUv + vec2(-2.0, 0.0) * o).rgb;
    c += texture2D(tDiffuse, vUv + vec2(2.0, 0.0) * o).rgb;
    c += texture2D(tDiffuse, vUv + vec2(0.0, -2.0) * o).rgb;
    c += texture2D(tDiffuse, vUv + vec2(0.0, 2.0) * o).rgb;
    c += texture2D(tDiffuse, vUv + vec2(-1.0, -1.0) * o).rgb * 2.0;
    c += texture2D(tDiffuse, vUv + vec2(1.0, -1.0) * o).rgb * 2.0;
    c += texture2D(tDiffuse, vUv + vec2(-1.0, 1.0) * o).rgb * 2.0;
    c += texture2D(tDiffuse, vUv + vec2(1.0, 1.0) * o).rgb * 2.0;
    gl_FragColor = vec4(c / 12.0 * uWeight, 1.0);
  }`;

class DualBloom {
  constructor(levels = 5) {
    const opts = { type: THREE.HalfFloatType, depthBuffer: false };
    this.targets = Array.from({ length: levels }, () => new THREE.WebGLRenderTarget(1, 1, opts));
    const mat = (frag, extra = {}, blend = THREE.NoBlending) =>
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() }, ...extra },
        vertexShader: VERT,
        fragmentShader: frag,
        depthTest: false,
        depthWrite: false,
        blending: blend,
      });
    this.prefilter = mat(PREFILTER, { uThreshold: { value: 1.2 }, uKnee: { value: 0.5 } });
    this.down = mat(DOWN);
    this.up = mat(UP, { uWeight: { value: 0.75 } }, THREE.AdditiveBlending);
    this.quad = new FullScreenQuad(null);
  }

  get texture() {
    return this.targets[0].texture;
  }

  setSize(w, h) {
    this.targets.forEach((t, i) => t.setSize(Math.max(1, Math.floor(w / 2 ** (i + 1))), Math.max(1, Math.floor(h / 2 ** (i + 1)))));
  }

  render(renderer, source) {
    const t = this.targets;
    const q = this.quad;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false; // every pass covers the whole target (and the up chain blends)
    const p = this.prefilter;
    p.uniforms.tDiffuse.value = source.texture;
    p.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
    q.material = p;
    renderer.setRenderTarget(t[0]);
    q.render(renderer);
    const d = this.down;
    q.material = d;
    for (let i = 1; i < t.length; i++) {
      d.uniforms.tDiffuse.value = t[i - 1].texture;
      d.uniforms.uTexel.value.set(1 / t[i - 1].width, 1 / t[i - 1].height);
      renderer.setRenderTarget(t[i]);
      q.render(renderer);
    }
    const u = this.up;
    q.material = u;
    for (let i = t.length - 2; i >= 0; i--) {
      u.uniforms.tDiffuse.value = t[i + 1].texture;
      u.uniforms.uTexel.value.set(0.5 / t[i + 1].width, 0.5 / t[i + 1].height);
      renderer.setRenderTarget(t[i]);
      q.render(renderer);
    }
    renderer.autoClear = autoClear;
  }
}

// ---- final pass: bloom add + grade + ACES tone mapping + sRGB, in one full-screen pass -----------
const RAW_VERT = /* glsl */ `
  precision highp float;
  uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix;
  attribute vec3 position; attribute vec2 uv;
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FINAL_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse; uniform sampler2D tBloom; uniform float uBloom;
  uniform float uVignette; uniform float uNight; uniform float uTime;
  uniform vec2 uSunUv; uniform float uSunVis; uniform float uGolden; uniform float uAspect;
  uniform float uContrast; uniform float uSaturation; uniform float uDay;
  varying vec2 vUv;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  float grainHash(vec2 p) { p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113)); return fract(p.x * p.y * (p.x + p.y)); }
  void main() {
    vec2 p = vUv - 0.5;
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    #ifdef USE_BLOOM
      c += texture2D(tBloom, vUv).rgb * uBloom;
    #endif
    c *= clamp(1.0 - dot(p, p) * uVignette, 0.0, 1.0);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // split toning: day = cool (teal) shadows + warm sunlit highlights; night = teal shadows, magenta highlights
    vec3 shadowTint = mix(vec3(1.0), vec3(0.93, 0.99, 1.05), uDay);
    shadowTint = mix(shadowTint, vec3(0.82, 0.98, 1.16), uNight);
    vec3 highTint = mix(vec3(1.0), vec3(1.06, 1.0, 0.92), uDay);
    highTint = mix(highTint, vec3(1.08, 0.94, 1.02), uNight);
    // very faint film grain, only in the shadows
    c += (grainHash(vUv * 1013.0 + fract(uTime * 7.31) * 97.0) - 0.5) * 0.008 * (1.0 - smoothstep(0.05, 0.35, l));
    c = max(mix(vec3(l), c, uSaturation), 0.0);
    c *= mix(shadowTint, highTint, smoothstep(0.05, 0.8, l));
    // contrast around mid grey (in log-ish space so it doesn't clip the HDR highlights)
    c = pow(c / 0.18, vec3(uContrast)) * 0.18;
    // golden hour: warm veiling glare around the low sun + lifted, hazy shadows (camera looking into the light)
    vec2 d = (vUv - uSunUv) * vec2(uAspect, 1.0);
    float r = length(d);
    vec3 sunCol = mix(vec3(1.0, 0.86, 0.66), vec3(1.0, 0.62, 0.3), uGolden);
    float glare = (exp(-r * 3.2) * 0.45 + exp(-r * 10.0) * 1.6) * uSunVis;
    c += sunCol * glare * (0.3 + 0.7 * uGolden);
    float veil = uSunVis * (0.03 + uGolden * 0.05) + uGolden * 0.015;
    c = mix(c, sunCol * 0.9, veil * (1.0 - smoothstep(0.0, 1.2, l)));
    c *= mix(vec3(1.0), vec3(1.09, 0.99, 0.86), uGolden);
    gl_FragColor = vec4(c, 1.0);
    #ifdef ACES_FILMIC_TONE_MAPPING
      gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);
    #endif
    #ifdef SRGB_TRANSFER
      gl_FragColor = sRGBTransferOETF(gl_FragColor);
    #endif
  }`;

// Post-processing: scene (HDR, optional MSAA) -> [GTAO] -> dual bloom -> one final grade/tone-map pass
// -> [FXAA]. The scene renders at `renderScale` x the canvas resolution (dynamic resolution): only the
// internal targets are resized, never the canvas, so scale changes are cheap and don't hitch.
// mode: 'off' (direct render, renderer tone mapping) | 'lite' | 'full'.
export class PostProcessing {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;
    this.mode = 'lite';
    this.renderScale = 1;
    this.fxaa = true;
    this._w = 1;
    this._h = 1;
    this._pr = renderer.getPixelRatio();

    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.aoRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.ldrRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }); // sRGB-encoded values for FXAA
    this.ldrRT.texture.colorSpace = THREE.NoColorSpace;

    this.gtao = new GTAOPass(scene, camera, 1, 1);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.blendIntensity = 0.85;
    this.gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 12 });
    this.gtao.enabled = false;

    this.bloom = new DualBloom(5);
    this.bloomStrength = 0.6;

    this.final = new THREE.RawShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tBloom: { value: null },
        uBloom: { value: 0.6 },
        uVignette: { value: 0.9 },
        uNight: { value: 0 },
        uDay: { value: 1 },
        uTime: { value: 0 },
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uSunVis: { value: 0 },
        uGolden: { value: 0 },
        uAspect: { value: 1.7 },
        uContrast: { value: 1.0 },
        uSaturation: { value: 1.08 },
        toneMappingExposure: { value: 1 },
      },
      defines: { USE_BLOOM: '', ACES_FILMIC_TONE_MAPPING: '', SRGB_TRANSFER: '' },
      vertexShader: RAW_VERT,
      fragmentShader: FINAL_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.fxaaMat = new THREE.ShaderMaterial({
      ...FXAAShader,
      uniforms: THREE.UniformsUtils.clone(FXAAShader.uniforms),
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(null);
    this.grade = { uniforms: this.final.uniforms }; // (old API: post.grade.uniforms)
  }

  // q: quality preset ({ post: 'off'|'lite'|'full', msaa, fxaa, ao })
  setQuality(q) {
    this.mode = q.post === false ? 'off' : q.post === true ? 'lite' : q.post;
    this.enabled = this.mode !== 'off';
    this.gtao.enabled = !!q.ao && this.mode === 'full';
    this.fxaa = q.fxaa ?? !q.msaa;
    const samples = q.msaa || 0;
    if (this.sceneRT.samples !== samples) {
      this.sceneRT.samples = samples;
      this.sceneRT.dispose();
    }
    this._resize();
  }

  setPixelRatio(pr) {
    this._pr = pr;
    this._resize();
  }

  setSize(w, h) {
    this._w = w;
    this._h = h;
    this._resize();
  }

  // dynamic resolution: fraction of the canvas resolution the scene is rendered at
  setRenderScale(s) {
    if (Math.abs(s - this.renderScale) < 1e-3) return;
    this.renderScale = s;
    this._resize();
  }

  get renderSize() {
    return [this.sceneRT.width, this.sceneRT.height];
  }

  _resize() {
    const cw = Math.max(1, Math.floor(this._w * this._pr));
    const ch = Math.max(1, Math.floor(this._h * this._pr));
    const s = this.enabled ? this.renderScale : 1;
    const w = Math.max(1, Math.round(cw * s));
    const h = Math.max(1, Math.round(ch * s));
    if (this.sceneRT.width === w && this.sceneRT.height === h) return;
    this.sceneRT.setSize(w, h);
    this.aoRT.setSize(w, h);
    this.ldrRT.setSize(w, h);
    this.gtao.setSize(w, h);
    this.bloom.setSize(w, h);
    this.fxaaMat.uniforms.resolution.value.set(1 / w, 1 / h);
  }

  // sunDir: world direction toward the sun
  update(night, sunDir, day = 1 - night) {
    const u = this.final.uniforms;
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
    // only genuinely bright things glow: sun, lamps, neon, signals, explosions
    this.bloom.prefilter.uniforms.uThreshold.value = 1.25 - 0.2 * night;
    u.uBloom.value = this.bloomStrength * (0.55 + 0.3 * night + 0.35 * u.uGolden.value);
    u.uNight.value = night;
    const clear = day * (1 - (this.rain || 0) * 0.6);
    u.uDay.value = clear;
    // punchier by day (sunlit colour + contrast), gentler at night / in rain
    u.uContrast.value = 1.0 + 0.1 * clear;
    u.uSaturation.value = 1.05 + 0.07 * clear;
    u.uTime.value = performance.now() / 1000;
  }

  render() {
    const r = this.renderer;
    if (!this.enabled) {
      r.setRenderTarget(null);
      r.render(this.scene, this.camera);
      return;
    }
    r.setRenderTarget(this.sceneRT);
    r.render(this.scene, this.camera);
    let src = this.sceneRT;
    if (this.gtao.enabled) {
      this.gtao.render(r, this.aoRT, this.sceneRT);
      src = this.aoRT;
    }
    this.bloom.render(r, src);
    const u = this.final.uniforms;
    u.tDiffuse.value = src.texture;
    u.tBloom.value = this.bloom.texture;
    u.toneMappingExposure.value = r.toneMappingExposure;
    const q = this.quad;
    q.material = this.final;
    if (this.fxaa) {
      r.setRenderTarget(this.ldrRT);
      q.render(r);
      this.fxaaMat.uniforms.tDiffuse.value = this.ldrRT.texture;
      q.material = this.fxaaMat;
    }
    r.setRenderTarget(null);
    q.render(r);
  }
}
