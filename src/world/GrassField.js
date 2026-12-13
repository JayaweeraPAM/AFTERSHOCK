// 3D grass on the park lawns: instanced clumps of photo-scanned grass sprites (Poly Haven CC0,
// foliage/grass_clumps.webp), two crossed cards per clump, swaying in the wind.
//
// The clumps live in one TILE x TILE patch that wraps around the camera in the vertex shader (an
// endless field with a fixed instance count). A tiny block mask texture keeps them on park lawns only,
// and clumps shrink into the ground between FADE0 and FADE1 metres so there's no visible edge.
import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';
import { foliageMap } from './TextureLibrary.js';

const TILE = 100; // m
const MAX = 48000; // clumps at density 1.5
const FADE0 = 32;
const FADE1 = 48;
// grass clump sprites in grass_clumps.webp (1024 x 264): [x, y, w, h]
const CLUMPS = [
  [207, 9, 351, 157],
  [601, 16, 335, 109],
  [612, 123, 196, 141],
  [35, 132, 171, 132],
  [258, 151, 250, 113],
];

export class GrassField {
  constructor(scene, city) {
    const tex = foliageMap('grass_clumps');
    this.ok = !!tex;
    if (!this.ok) return;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;

    // block mask: 1 where the block is a park (blocks are laid out on a CITY.blocks^2 grid)
    const n = CITY.blocks;
    const mask = new Uint8Array(n * n * 4);
    for (const b of city.blocks) if (b.type === 'park') mask[(b.j * n + b.i) * 4] = 255;
    this.mask = new THREE.DataTexture(mask, n, n);
    this.mask.needsUpdate = true;

    // one clump = two crossed quads, pivot at the ground; uv.y = 0 at the root
    const quad = (rot) => {
      const g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
      g.rotateY(rot);
      return g;
    };
    const a = quad(0);
    const b = quad(Math.PI / 2);
    const geo = new THREE.InstancedBufferGeometry();
    const merge = (k) => new Float32Array([...a.attributes[k].array, ...b.attributes[k].array]);
    geo.setAttribute('position', new THREE.BufferAttribute(merge('position'), 3));
    // lawn-like shading: all normals point up
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(Array.from({ length: 8 }, () => [0, 1, 0]).flat()), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(merge('uv'), 2));
    const ia = a.index.array;
    geo.setIndex([...ia, ...Array.from(ia, (v) => v + 4)]);

    // per clump: x, z in the tile, yaw, size; sprite rect (u0, v0, du, dv); tint
    const rng = mulberry32(2718);
    const off = new Float32Array(MAX * 4);
    const rect = new Float32Array(MAX * 4);
    const tint = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) {
      off[i * 4] = rng() * TILE;
      off[i * 4 + 1] = rng() * TILE;
      off[i * 4 + 2] = rng() * Math.PI * 2;
      off[i * 4 + 3] = 0.7 + rng() * 0.6;
      const [x, y, w, h] = CLUMPS[Math.floor(rng() * CLUMPS.length)];
      rect[i * 4] = x / 1024;
      rect[i * 4 + 1] = 1 - (y + h) / 264; // texture v runs bottom-up
      rect[i * 4 + 2] = w / 1024;
      rect[i * 4 + 3] = h / 264;
      tint[i] = rng();
    }
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
    geo.setAttribute('aRect', new THREE.InstancedBufferAttribute(rect, 4));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 1));
    geo.instanceCount = 0;
    this.geo = geo;

    this.uniforms = {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector2() },
      uMask: { value: this.mask },
    };
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, color: 0xffffff });
    const U = this.uniforms;
    const top = CITY.curbHeight + 0.06;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime; uniform vec2 uCam; uniform sampler2D uMask;
          attribute vec4 aOff; attribute vec4 aRect; attribute float aTint;
          varying float vTint; varying float vH;`,
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          #ifdef USE_MAP
            vMapUv = aRect.xy + uv * aRect.zw;
          #endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = vec3(position);
          {
            // wrap the tile around the camera
            vec2 wp = uCam + mod(aOff.xy - uCam + ${TILE / 2}.0, ${TILE}.0) - ${TILE / 2}.0;
            // park lawn mask: block grid cell + inside the sidewalk ring
            vec2 g = (wp - ${CITY.origin}.0 - ${CITY.roadWidth}.0) / ${CITY.cell}.0;
            vec2 cellI = floor(g);
            vec2 loc = (g - cellI) * ${CITY.cell}.0; // 0..cell, block is 0..blockSize
            float inLawn = step(${CITY.sidewalk + 0.6}, min(loc.x, loc.y)) * step(max(loc.x, loc.y), ${CITY.blockSize - CITY.sidewalk - 0.6});
            float inCity = step(0.0, min(cellI.x, cellI.y)) * step(max(cellI.x, cellI.y), ${CITY.blocks - 1}.0);
            float park = texture2D(uMask, (cellI + 0.5) / ${CITY.blocks}.0).r * inLawn * inCity;
            float d = distance(wp, uCam);
            float s = aOff.w * park * (1.0 - smoothstep(${FADE0}.0, ${FADE1}.0, d));
            float cs = cos(aOff.z), sn = sin(aOff.z);
            vec3 p = position;
            p.xz = mat2(cs, -sn, sn, cs) * p.xz;
            p *= vec3(0.6, 0.38, 0.6) * s; // clumps ~0.35 m tall
            // wind: bend the tips
            float w = sin(uTime * 1.7 + wp.x * 0.35 + wp.y * 0.27) * 0.6 + sin(uTime * 3.3 + wp.x * 1.3) * 0.25;
            p.xz += vec2(0.09, 0.06) * w * uv.y * uv.y * s;
            transformed = vec3(wp.x, ${top.toFixed(2)}, wp.y) + p;
            vTint = aTint;
            vH = uv.y;
          }`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <normal_fragment_begin>', '#undef DOUBLE_SIDED\n#include <normal_fragment_begin>') // normals are all up: no back-face flip
        .replace('#include <common>', '#include <common>\nvarying float vTint; varying float vH;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          // natural variation between clumps (fresher / drier green), darker at the roots
          diffuseColor.rgb *= mix(vec3(1.35, 1.65, 1.0), vec3(1.7, 1.75, 1.05), vTint) * mix(0.6, 1.0, smoothstep(0.0, 0.6, vH));`,
        );
    };
    mat.customProgramCacheKey = () => 'streetline-grass-field';
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.layers.set(2); // small-prop layer: not drawn into reflections
    scene.add(this.mesh);
  }

  // density 0..1.5 (quality preset)
  setDensity(k) {
    if (!this.ok) return;
    this.geo.instanceCount = Math.round(Math.min(1.5, k) / 1.5 * MAX);
    this.mesh.visible = this.geo.instanceCount > 0;
  }

  update(dt, camera) {
    if (!this.ok) return;
    this.uniforms.uTime.value += dt;
    this.uniforms.uCam.value.set(camera.position.x, camera.position.z);
  }
}
