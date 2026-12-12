import * as THREE from 'three';

// Soft additive "light shaft" material for open cones/cylinders: bright at the source (uv.y = 1),
// fading toward the far end, with soft silhouette edges. Fog-aware (fades with distance).
export function createHazeMaterial(color, { opacity = 0 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    ]),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: true,
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying float vEdge;
      void main() {
        vUv = uv;
        vec4 wp = vec4(position, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          n = mat3(instanceMatrix) * n;
        #endif
        wp = modelMatrix * wp;
        n = mat3(modelMatrix) * n;
        float nl = length(n);
        n = nl > 1e-5 ? n / nl : vec3(0.0, 1.0, 0.0);
        vec3 toCam = cameraPosition - wp.xyz;
        float tl = length(toCam);
        vec3 viewDir = tl > 1e-5 ? toCam / tl : vec3(0.0, 0.0, 1.0);
        vEdge = abs(dot(n, viewDir));
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vEdge;
      void main() {
        float y = clamp(vUv.y, 0.0, 1.0);
        float e = clamp(vEdge, 0.0, 1.0);
        float a = y * y * e * sqrt(e) * uOpacity;
        #ifdef USE_FOG
          a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        gl_FragColor = vec4(clamp(uColor * a, 0.0, 4.0), 1.0);
      }`,
  });
}
