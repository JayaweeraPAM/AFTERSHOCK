import * as THREE from 'three';

// Planar reflection of the scene across the ground plane (y = 0), rendered at reduced
// resolution into an HDR target. Ground meshes live on layer 1 so they aren't reflected.
export class PlanarReflection {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.rt.texture.generateMipmaps = false;
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(0);
    this.textureMatrix = new THREE.Matrix4();
    this.enabled = true;
    this.scale = 0.5;
    this.uniforms = {
      tReflect: { value: this.rt.texture },
      uTexMatrix: { value: this.textureMatrix },
      uWet: { value: 0 },
      uTime: { value: 0 },
      uReflOn: { value: 1 },
    };
    this._w = 0;
    this._h = 0;
    this._normal = new THREE.Vector3(0, 1, 0);
    this._plane = new THREE.Plane();
    this._clip = new THREE.Vector4();
    this._q = new THREE.Vector4();
    this._view = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._rot = new THREE.Matrix4();
    this._camPos = new THREE.Vector3();
  }

  setSize(w, h) {
    this._w = w;
    this._h = h;
    this.rt.setSize(Math.max(4, Math.floor(w * this.scale)), Math.max(4, Math.floor(h * this.scale)));
  }

  setScale(s) {
    this.scale = s;
    if (this._w) this.setSize(this._w, this._h);
  }

  render(scene, camera) {
    this.uniforms.uReflOn.value = this.enabled ? 1 : 0;
    if (!this.enabled) return;
    const vc = this.camera;
    const n = this._normal;
    camera.updateMatrixWorld();
    this._camPos.setFromMatrixPosition(camera.matrixWorld);
    if (this._camPos.y <= 0.01) return;

    // mirrored camera position / target / up (Reflector math, plane through the origin)
    this._view.copy(this._camPos).negate().reflect(n).negate();
    this._rot.extractRotation(camera.matrixWorld);
    this._look.set(0, 0, -1).applyMatrix4(this._rot).add(this._camPos);
    this._target.copy(this._look).negate().reflect(n).negate();
    vc.position.copy(this._view);
    vc.up.set(0, 1, 0).applyMatrix4(this._rot).reflect(n);
    vc.lookAt(this._target);
    vc.far = Math.min(camera.far, 520);
    vc.near = camera.near;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);

    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);

    // oblique near plane: clip everything below the ground
    this._plane.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(0, 0.02, 0)).applyMatrix4(vc.matrixWorldInverse);
    const c = this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const pm = vc.projectionMatrix.elements;
    const q = this._q;
    q.x = (Math.sign(c.x) + pm[8]) / pm[0];
    q.y = (Math.sign(c.y) + pm[9]) / pm[5];
    q.z = -1;
    q.w = (1 + pm[10]) / pm[14];
    c.multiplyScalar(2 / c.dot(q));
    pm[2] = c.x;
    pm[6] = c.y;
    pm[10] = c.z + 1;
    pm[14] = c.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();

    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false; // reuse the main shadow map
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, vc);
    r.setRenderTarget(prevTarget);
    r.shadowMap.autoUpdate = prevShadow;
  }
}

const WET_COMMON = /* glsl */ `
  uniform sampler2D tReflect;
  uniform float uWet;
  uniform float uTime;
  uniform float uReflOn;
  uniform float uWetStrength;
  uniform float uPuddles;
  uniform sampler2D tMacro;
  uniform vec2 uMacro;
  varying vec4 vReflCoord;
  varying vec3 vWetPos;
  float wHash(vec2 p) { p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113)); return fract(p.x * p.y * (p.x + p.y)); }
  float wNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  // expanding rain-drop rings -> 2D normal offset
  vec2 wRipples(vec2 p, float t) {
    vec2 acc = vec2(0.0);
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      vec2 q = p * (1.1 + fk * 0.55) + fk * 17.3;
      vec2 cell = floor(q);
      vec2 f = fract(q) - 0.5;
      float h = wHash(cell + fk * 3.1);
      vec2 c = (vec2(wHash(cell + 1.7), wHash(cell + 5.3)) - 0.5) * 0.6;
      float ph = fract(t * (0.8 + h * 0.6) + h);
      vec2 d = f - c;
      float r = length(d);
      float R = ph * 0.42;
      float wave = exp(-pow((r - R) * 28.0, 2.0)) * (1.0 - ph) * sin((r - R) * 60.0);
      acc += d / max(r, 1e-3) * wave;
    }
    return acc;
  }
`;

// Patch a MeshStandardMaterial (optionally instanced) into a wet, reflective surface.
// strength: how wet it gets (roads 1, sidewalks less). puddles: 0..1 amount of mirror puddles.
// macro: optional large-scale variation texture (Textures.js `macro`) multiplied over the albedo to hide
// the tiling of photo textures; macroScale = 1 / metres per macro tile, macroAmt = 0..1.
export function makeWet(material, reflection, { strength = 1, puddles = 1, key = 'wet', macro = null, macroScale = 1 / 64, macroAmt = 1 } = {}) {
  const extra = {
    uWetStrength: { value: strength },
    uPuddles: { value: puddles },
    tMacro: { value: macro },
    uMacro: { value: new THREE.Vector2(macroScale, macroAmt) },
  };
  if (macro) material.defines = { ...(material.defines || {}), WET_MACRO: 1 };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, reflection.uniforms, extra);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform mat4 uTexMatrix;\nvarying vec4 vReflCoord;\nvarying vec3 vWetPos;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          wp = modelMatrix * wp;
          vWetPos = wp.xyz;
          vReflCoord = uTexMatrix * vec4(wp.xyz, 1.0);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WET_COMMON}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef WET_MACRO
          diffuseColor.rgb *= mix(1.0, texture2D(tMacro, vWetPos.xz * uMacro.x).r * 1.6, uMacro.y);
        #endif
        // (dry ground skips all of the wet work below: uniform branch, coherent across the screen)
        float wWet = uWet * uWetStrength;
        float wPud = 0.0;
        if (wWet > 0.001) {
          wPud = smoothstep(0.5, 0.64, wNoise(vWetPos.xz * 0.055) * 0.65 + wNoise(vWetPos.xz * 0.21) * 0.35) * uPuddles;
          diffuseColor.rgb *= mix(1.0, 0.45, wWet) * (1.0 - 0.4 * wPud * wWet);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // damp asphalt keeps a broken-up, partly rough sheen; puddles go glassy
        if (wWet > 0.001) {
          float wDamp = 0.2 + 0.3 * wNoise(vWetPos.xz * 0.9) + 0.12 * wNoise(vWetPos.xz * 4.3);
          roughnessFactor = mix(roughnessFactor, mix(wDamp, 0.04, wPud), wWet);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (wWet > 0.001 && uReflOn > 0.5) {
          // anti-aliasing: fine detail fades out where a pixel covers more ground than the detail size
          // (distance / grazing angles) — otherwise ripples and breakup alias into crawling noise
          float wFoot = length(fwidth(vWetPos.xz));
          float ripAA = 1.0 - smoothstep(0.04, 0.12, wFoot);
          float brkAA = 1.0 - smoothstep(0.12, 0.35, wFoot);
          vec2 rip = ripAA > 0.0 ? wRipples(vWetPos.xz, uTime) * wWet * ripAA : vec2(0.0);
          vec2 ruv = vReflCoord.xy / vReflCoord.w;
          // rough asphalt breaks the reflection up; puddles stay mirror-like
          ruv += rip * 0.014 + (vec2(wNoise(vWetPos.xz * 2.3), wNoise(vWetPos.zx * 2.6)) - 0.5) * vec2(0.03, 0.012) * (1.0 - wPud) * brkAA;
          float streak = mix(0.07, 0.01, wPud);
          vec3 refl = vec3(0.0);
          float ws = 0.0;
          for (int i = 0; i < 7; i++) {
            float o = float(i) / 6.0;
            float w = 1.0 - o * 0.8;
            refl += texture2D(tReflect, ruv + vec2(0.0, o * streak)).rgb * w;
            ws += w;
          }
          refl /= ws;
          float ndv = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
          float fres = 0.25 + 0.75 * pow(1.0 - ndv, 3.0);
          // damp areas reflect less where the surface is rougher (breakup), puddles reflect crisply
          float dampRefl = 0.28 * (1.0 - smoothstep(0.25, 0.55, wNoise(vWetPos.xz * 0.9) * 0.3 + 0.2));
          float k = wWet * mix(0.08 + dampRefl, 0.9, wPud) * fres * uReflOn;
          outgoingLight = outgoingLight * (1.0 - k * 0.6) + refl * k;
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `streetline-${key}`;
  return material;
}
