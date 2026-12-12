import * as THREE from 'three';
import { CITY } from '../utils/constants.js';

// Beach + ocean around the (unchanged) city: a flat sand promenade from the city edge out to the
// waterline, a wet-sand slope into the sea, and an animated ocean (sum-of-waves normals, fresnel
// sky/city reflections from the scene environment, shore foam that laps in and out).
export const BEACH = {
  shore: CITY.size / 2 + 62, // waterline (chebyshev distance from the centre)
  slope: 26, // wet sand slope width into the water
};
const SAND_Y = -0.03;
const SEA_Y = -0.9;

export class Beach {
  constructor(scene) {
    this.uniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
    scene.add(this._sand());
    scene.add(this._ocean());
  }

  _sand() {
    const outer = BEACH.shore + BEACH.slope + 6;
    const geo = new THREE.PlaneGeometry(outer * 2, outer * 2, 220, 220).rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    const col = new Float32Array(p.count * 3);
    const dry = new THREE.Color(0xd8c39a);
    const wet = new THREE.Color(0x8f7a58);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const d = Math.max(Math.abs(x), Math.abs(z));
      const t = Math.min(1, Math.max(0, (d - BEACH.shore + 8) / (BEACH.slope + 8)));
      // gentle dunes on the dry sand, then the slope down under the sea
      const dune = d < BEACH.shore - 10 && d > CITY.size / 2 + 6 ? Math.sin(x * 0.07) * Math.cos(z * 0.05) * 0.18 : 0;
      p.setY(i, SAND_Y + dune - Math.max(0, d - BEACH.shore) * 0.11);
      c.copy(dry).lerp(wet, t * t * (3 - 2 * t));
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: sandTexture(), roughness: 0.95, metalness: 0 });
    mat.map.repeat.set(outer / 3, outer / 3);
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.name = 'beachSand';
    return m;
  }

  _ocean() {
    const geo = new THREE.PlaneGeometry(6000, 6000, 1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x0b3d52, roughness: 0.06, metalness: 0.0 });
    const u = this.uniforms;
    const shore = BEACH.shore.toFixed(2);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.uniforms.uNight = u.uNight;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSeaPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSeaPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vSeaPos; uniform float uTime; uniform float uNight;
          // directional wave train: returns height gradient (d/dx, d/dz)
          vec2 wave(vec2 p, vec2 dir, float k, float speed, float amp) {
            float ph = dot(p, dir) * k + uTime * speed;
            return dir * cos(ph) * k * amp;
          }
          float sHash(vec2 p) { p = fract(p * vec2(0.1031, 0.103)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
          float sNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x), mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y); }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float sd = max(abs(vSeaPos.x), abs(vSeaPos.z)) - ${shore};
          // deeper water further out
          diffuseColor.rgb = mix(vec3(0.06, 0.32, 0.36), diffuseColor.rgb, smoothstep(0.0, 60.0, sd));
          // shore foam: bands that roll in toward the sand and fade
          float lap = sin(sd * 0.55 - uTime * 1.6) * 0.5 + 0.5;
          float foamN = sNoise(vSeaPos.xz * 0.35 + uTime * 0.15);
          float foam = (1.0 - smoothstep(0.0, 9.0, sd)) * smoothstep(0.55, 0.95, lap * 0.7 + foamN * 0.5);
          foam = max(foam, (1.0 - smoothstep(0.0, 1.6, sd + sin(uTime * 0.9 + foamN * 4.0) * 0.8)) * 0.9);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.95), foam);
          float seaFoam = foam;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec2 sp = vSeaPos.xz;
            vec2 g = wave(sp, normalize(vec2(1.0, 0.35)), 0.11, 1.3, 0.35)
                   + wave(sp, normalize(vec2(-0.4, 1.0)), 0.19, 1.9, 0.18)
                   + wave(sp, normalize(vec2(0.8, -0.6)), 0.37, 2.7, 0.07)
                   + wave(sp, normalize(vec2(-0.9, -0.2)), 0.83, 3.9, 0.025);
            g += (vec2(sNoise(sp * 1.7 + uTime * 0.6), sNoise(sp * 1.7 - uTime * 0.5 + 7.0)) - 0.5) * 0.12;
            // calmer right at the shore
            g *= mix(0.35, 1.0, smoothstep(0.0, 25.0, max(abs(sp.x), abs(sp.y)) - ${shore}));
            vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));
            normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          }`,
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.9, seaFoam);');
    };
    mat.customProgramCacheKey = () => 'streetline-ocean-v1';
    const m = new THREE.Mesh(geo, mat);
    m.position.y = SEA_Y;
    m.name = 'ocean';
    return m;
  }

  update(dt, night) {
    this.uniforms.uTime.value += dt;
    this.uniforms.uNight.value = night;
  }
}

function sandTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const img = g.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const n = 200 + Math.random() * 55;
    const ripple = Math.sin(((i % s) / s) * Math.PI * 12 + Math.sin(Math.floor(i / s) / 9) * 2) * 10;
    const v = Math.min(255, n + ripple);
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v * 0.97;
    img.data[i * 4 + 2] = v * 0.9;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
