import * as THREE from 'three';

// Aerial perspective for every material: replaces three's linear fog with exponential HEIGHT fog
// (dense haze at street level that thins with altitude, integrated analytically along the view ray).
// Distant street ends dissolve into the horizon colour while tower tops stay crisp against the sky.
//
// No per-material uniforms are needed: a plain THREE.Fog is used and its two numbers are repurposed:
//   fog.near = haze density at sea level (per metre), fog.far = height falloff (per metre).
// Custom shaders that fade by fog call aerialFogFactor() (declared in fog_pars_fragment).

const PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif`;

// view matrix = rigid transform, so world = R^T * (viewPos - t)
const VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorld = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
#endif`;

const PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
    float aerialFogFactor() { return 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth); }
  #else
    uniform float fogNear;
    uniform float fogFar;
    float aerialFogFactor() {
      vec3 ray = vFogWorld - cameraPosition;
      float dist = length(ray);
      float b = fogFar;
      float camH = max(cameraPosition.y, 0.0);
      float dy = clamp(ray.y, -200.0, 2000.0); // (rays down to the ground: bounded, no exp overflow)
      float k = abs(b * dy) > 1e-3 ? (1.0 - exp(-b * dy)) / (b * dy) : 1.0;
      float depth = fogNear * exp(-b * camH) * dist * k;
      return 1.0 - exp(-depth);
    }
  #endif
#endif`;

const FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, aerialFogFactor());
#endif`;

let installed = false;
export function installAerialFog() {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.fog_pars_vertex = PARS_VERTEX;
  THREE.ShaderChunk.fog_vertex = VERTEX;
  THREE.ShaderChunk.fog_pars_fragment = PARS_FRAGMENT;
  THREE.ShaderChunk.fog_fragment = FRAGMENT;
}
