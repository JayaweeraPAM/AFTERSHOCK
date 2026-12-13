import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32, randRange, pick } from '../utils/math.js';

// Neon colours (sRGB hex) — tinted per sign instance, pushed into HDR so they bloom.
export const NEON = [0xff2fa8, 0x22e6ff, 0xa855ff, 0xff8a2a, 0x39ff88, 0xff3355, 0xffd23a, 0xff5ef0, 0x4d7cff];

const H_SIGNS = [
  { t: 'CAFE', icon: 'cup' }, { t: 'BAR', icon: 'glass' }, { t: 'HOTEL' }, { t: 'NOODLES', icon: 'bowl' },
  { t: '24/7' }, { t: 'PIZZA' }, { t: 'ARCADE', icon: 'star' }, { t: 'KARAOKE', icon: 'note' },
  { t: 'CLUB', icon: 'heart' }, { t: 'SUSHI' }, { t: 'DINER' }, { t: 'MOTEL' },
  { t: 'LIQUOR' }, { t: 'OPEN', frame: true }, { t: 'RAMEN', icon: 'bowl' }, { t: 'BOOKS' },
];
const V_SIGNS = [
  'HOTEL', 'BAR', 'ARCADE', 'CAFE', 'CLUB', 'DISCO', 'RAMEN', 'ラーメン',
  'カラオケ', '寿司', 'NEON', '24H', 'TATTOO', 'PAWN', 'LOTTO', '居酒屋',
];

const ATLAS = 2048;
const HW = 512; // horizontal cell 512x256 (top half: 4x4)
const HH = 256;
const VW = 128; // vertical cell 128x512 (bottom half: 16x2)
const VH = 512;

function drawIcon(g, icon, x, y, s) {
  g.beginPath();
  if (icon === 'cup') {
    g.moveTo(x - s * 0.5, y - s * 0.3);
    g.lineTo(x - s * 0.4, y + s * 0.45);
    g.lineTo(x + s * 0.3, y + s * 0.45);
    g.lineTo(x + s * 0.4, y - s * 0.3);
    g.closePath();
    g.moveTo(x + s * 0.4, y - s * 0.1);
    g.arc(x + s * 0.5, y + s * 0.05, s * 0.18, -Math.PI / 2, Math.PI / 2);
    g.moveTo(x - s * 0.15, y - s * 0.5);
    g.quadraticCurveTo(x, y - s * 0.75, x - s * 0.05, y - s * 0.95);
    g.moveTo(x + s * 0.12, y - s * 0.5);
    g.quadraticCurveTo(x + s * 0.27, y - s * 0.75, x + s * 0.22, y - s * 0.95);
  } else if (icon === 'glass') {
    g.moveTo(x - s * 0.5, y - s * 0.6);
    g.lineTo(x + s * 0.5, y - s * 0.6);
    g.lineTo(x, y);
    g.closePath();
    g.moveTo(x, y);
    g.lineTo(x, y + s * 0.6);
    g.moveTo(x - s * 0.3, y + s * 0.6);
    g.lineTo(x + s * 0.3, y + s * 0.6);
  } else if (icon === 'bowl') {
    g.arc(x, y - s * 0.1, s * 0.55, 0, Math.PI);
    g.closePath();
    g.moveTo(x - s * 0.1, y - s * 0.2);
    g.lineTo(x + s * 0.5, y - s * 0.9);
    g.moveTo(x + s * 0.1, y - s * 0.2);
    g.lineTo(x + s * 0.65, y - s * 0.8);
  } else if (icon === 'star') {
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? s * 0.25 : s * 0.6;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.closePath();
  } else if (icon === 'note') {
    g.arc(x - s * 0.25, y + s * 0.4, s * 0.18, 0, Math.PI * 2);
    g.moveTo(x - s * 0.07, y + s * 0.4);
    g.lineTo(x - s * 0.07, y - s * 0.6);
    g.lineTo(x + s * 0.45, y - s * 0.35);
  } else if (icon === 'heart') {
    g.moveTo(x, y + s * 0.6);
    g.bezierCurveTo(x - s * 0.9, y, x - s * 0.5, y - s * 0.8, x, y - s * 0.3);
    g.bezierCurveTo(x + s * 0.5, y - s * 0.8, x + s * 0.9, y, x, y + s * 0.6);
  }
}

// Atlas encoding: R = bright tube core, G = soft glow halo. Tint applied in the shader.
function buildAtlas() {
  const core = document.createElement('canvas');
  const glow = document.createElement('canvas');
  core.width = core.height = glow.width = glow.height = ATLAS;
  const cc = core.getContext('2d');
  const gc = glow.getContext('2d');
  const font = (px) => `700 ${px}px "Segoe UI", "Yu Gothic", "Meiryo", "Hiragino Sans", Arial, sans-serif`;

  const paint = (draw) => {
    for (const [g, w] of [[cc, 1], [gc, 0]]) {
      g.save();
      g.strokeStyle = '#fff';
      g.fillStyle = '#fff';
      g.lineCap = g.lineJoin = 'round';
      if (w) {
        g.lineWidth = 4;
        draw(g, false);
      } else {
        g.filter = 'blur(14px)';
        g.lineWidth = 16;
        draw(g, true);
        g.filter = 'blur(4px)';
        g.lineWidth = 8;
        draw(g, true);
      }
      g.restore();
    }
  };

  H_SIGNS.forEach((s, k) => {
    const x0 = (k % 4) * HW;
    const y0 = Math.floor(k / 4) * HH;
    paint((g, isGlow) => {
      const hasIcon = !!s.icon;
      const size = s.t.length > 5 ? 92 : 120;
      g.font = font(size);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const tx = x0 + HW / 2 + (hasIcon ? 45 : 0);
      const ty = y0 + HH / 2 + 4;
      g.strokeText(s.t, tx, ty);
      if (!isGlow) {
        g.globalAlpha = 0.35;
        g.fillText(s.t, tx, ty);
        g.globalAlpha = 1;
      }
      if (hasIcon) {
        const w = g.measureText(s.t).width;
        drawIcon(g, s.icon, tx - w / 2 - 62, ty, 62);
        g.stroke();
      }
      if (s.frame || k % 3 === 0) {
        g.beginPath();
        g.roundRect(x0 + 18, y0 + 22, HW - 36, HH - 44, 26);
        g.stroke();
      }
    });
  });

  V_SIGNS.forEach((t, k) => {
    const x0 = (k % 16) * VW;
    const y0 = ATLAS / 2 + Math.floor(k / 16) * VH;
    paint((g) => {
      const chars = [...t];
      const n = chars.length;
      const step = Math.min(96, (VH - 60) / n);
      g.font = font(Math.min(88, step * 0.95));
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      chars.forEach((ch, i) => g.strokeText(ch, x0 + VW / 2, y0 + VH / 2 + (i - (n - 1) / 2) * step));
      g.beginPath();
      g.roundRect(x0 + 10, y0 + 10, VW - 20, VH - 20, 16);
      g.stroke();
    });
  });

  // combine into one RGBA texture: R core, G glow
  const ci = cc.getImageData(0, 0, ATLAS, ATLAS).data;
  const gi = gc.getImageData(0, 0, ATLAS, ATLAS).data;
  const out = document.createElement('canvas');
  out.width = out.height = ATLAS;
  const oc = out.getContext('2d');
  const img = oc.createImageData(ATLAS, ATLAS);
  for (let i = 0; i < ATLAS * ATLAS; i++) {
    img.data[i * 4] = ci[i * 4 + 3];
    img.data[i * 4 + 1] = Math.min(255, gi[i * 4 + 3] * 1.4);
    img.data[i * 4 + 2] = 0;
    img.data[i * 4 + 3] = 255;
  }
  oc.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const hRect = (k) => [((k % 4) * HW) / ATLAS, 1 - (Math.floor(k / 4) * HH + HH) / ATLAS, HW / ATLAS, HH / ATLAS];
const vRect = (k) => [((k % 16) * VW) / ATLAS, 1 - (ATLAS / 2 + Math.floor(k / 16) * VH + VH) / ATLAS, VW / ATLAS, VH / ATLAS];

// All neon signs in one instanced, additive draw call.
export class NeonSigns {
  constructor(group, city) {
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tAtlas: { value: null }, uTime: { value: 0 }, uIntensity: { value: 1 } }]);
    this.uniforms.tAtlas.value = buildAtlas();
    const rng = mulberry32(2024);
    const items = this._place(city, rng);
    const n = items.length;
    const geo = new THREE.PlaneGeometry(1, 1);
    const rect = new Float32Array(n * 4);
    const tint = new Float32Array(n * 3);
    const flick = new Float32Array(n * 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: true,
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        attribute vec4 aRect; attribute vec3 aTint; attribute vec2 aFlick;
        varying vec2 vUv; varying vec3 vTint; varying vec2 vFlick;
        void main() {
          vUv = aRect.xy + uv * aRect.zw;
          vTint = aTint; vFlick = aFlick;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform sampler2D tAtlas; uniform float uTime; uniform float uIntensity;
        varying vec2 vUv; varying vec3 vTint; varying vec2 vFlick;
        void main() {
          vec4 t = texture2D(tAtlas, vUv);
          float core = t.r; float glow = t.g;
          float fl = 0.93 + 0.07 * sin(uTime * 2.3 + vFlick.x * 6.28);
          if (vFlick.y > 0.5) {
            float s = fract(sin(floor(uTime * 9.0 + vFlick.x * 40.0) * 12.9898) * 43758.5453);
            fl *= s > 0.9 ? 0.12 : 1.0;
          }
          vec3 col = vTint * (glow * 0.7 + core * 1.4) + vec3(core * core) * 0.45;
          col *= uIntensity * fl;
          #ifdef USE_FOG
            col *= 1.0 - aerialFogFactor();
          #endif
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    items.forEach((it, k) => {
      dummy.position.copy(it.pos);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.set(it.w, it.h, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      rect.set(it.rect, k * 4);
      c.setHex(it.color).multiplyScalar(2.2);
      tint.set([c.r, c.g, c.b], k * 3);
      flick.set([rng(), rng() < 0.08 ? 1 : 0], k * 2);
    });
    geo.setAttribute('aRect', new THREE.InstancedBufferAttribute(rect, 4));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    geo.setAttribute('aFlick', new THREE.InstancedBufferAttribute(flick, 2));
    mesh.computeBoundingSphere();
    mesh.renderOrder = 6;
    this.mesh = mesh;
    this.count = n;
    group.add(mesh);
  }

  _place(city, rng) {
    const items = [];
    const special = new Set(['hospital', 'police']);
    for (const b of city.buildings) {
      const bi = Math.floor((b.x - CITY.origin) / CITY.cell);
      const bj = Math.floor((b.z - CITY.origin) / CITY.cell);
      const block = city.blockAt(bi, bj);
      if (!block || special.has(block.type)) continue;
      const faces = [
        { n: [1, 0], c: [b.x + b.w / 2, b.z], len: b.d, edge: block.x1 - (b.x + b.w / 2) },
        { n: [-1, 0], c: [b.x - b.w / 2, b.z], len: b.d, edge: b.x - b.w / 2 - block.x0 },
        { n: [0, 1], c: [b.x, b.z + b.d / 2], len: b.w, edge: block.z1 - (b.z + b.d / 2) },
        { n: [0, -1], c: [b.x, b.z - b.d / 2], len: b.w, edge: b.z - b.d / 2 - block.z0 },
      ];
      for (const f of faces) {
        if (f.edge > 9 || f.len < 6) continue; // not facing a street
        const [nx, nz] = f.n;
        const tx = -nz;
        const tz = nx;
        const yaw = Math.atan2(nx, nz);
        const tower = b.kind === 'tower'; // rises out of a podium: its lower faces are hidden
        // shop sign above the storefront
        if (rng() < 0.75 && !tower) {
          const w = Math.min(f.len - 2, randRange(rng, 3.2, 6));
          const along = randRange(rng, -(f.len - w) / 2 + 0.5, (f.len - w) / 2 - 0.5);
          const h = w / 2;
          items.push({
            pos: new THREE.Vector3(f.c[0] + nx * 0.14 + tx * along, 4.55 + h / 2 + rng() * 0.6, f.c[1] + nz * 0.14 + tz * along),
            yaw, w, h, rect: hRect(Math.floor(rng() * H_SIGNS.length)), color: pick(rng, NEON),
          });
        }
        // vertical blade sign sticking out of the wall
        if (b.h > (b.kind === 'podium' ? 11 : 14) && rng() < 0.45 && !tower) {
          const h = randRange(rng, 4, 7.5);
          const w = h / 4;
          const along = (rng() < 0.5 ? -1 : 1) * (f.len / 2 - 1.2);
          items.push({
            pos: new THREE.Vector3(f.c[0] + nx * (w / 2 + 0.2) + tx * along, Math.min(b.h - h / 2 - 1, 7 + h / 2 + rng() * 5), f.c[1] + nz * (w / 2 + 0.2) + tz * along),
            yaw: Math.atan2(tx, tz), w, h, rect: vRect(Math.floor(rng() * V_SIGNS.length)), color: pick(rng, NEON),
          });
        }
        // big rooftop sign on tall towers
        if (b.h > 40 && rng() < 0.22) {
          const w = Math.min(f.len * 0.8, randRange(rng, 10, 16));
          const h = w / 2;
          items.push({
            pos: new THREE.Vector3(f.c[0] + nx * 0.3, b.h + h / 2 + 0.8, f.c[1] + nz * 0.3),
            yaw, w, h, rect: hRect(Math.floor(rng() * H_SIGNS.length)), color: pick(rng, NEON),
          });
        }
      }
    }
    return items;
  }

  update(dt, night) {
    this.uniforms.uTime.value += dt;
    this.uniforms.uIntensity.value = 0.3 + 0.35 * night; // toned down: night neon was clipping to white
  }
}

// Glowing neon edge strips on some buildings (vertical corners, roof outline, a band over the shops).
export function buildNeonStrips(group, city) {
  const rng = mulberry32(99);
  const parts = [];
  for (const b of city.buildings) {
    if (rng() > 0.32 || b.h < 10) continue;
    const color = pick(rng, NEON);
    const hw = b.w / 2 + 0.06;
    const hd = b.d / 2 + 0.06;
    const t = 0.09;
    // (no vertical corner tubes: up close they read as stray lines across the screen)
    const y = b.h + 0.66;
    const tower = b.kind === 'tower';
    parts.push({ p: [b.x, y, b.z + hd], s: [b.w, t, t], color }, { p: [b.x, y, b.z - hd], s: [b.w, t, t], color });
    parts.push({ p: [b.x + hw, y, b.z], s: [t, t, b.d], color }, { p: [b.x - hw, y, b.z], s: [t, t, b.d], color });
    if (rng() < 0.4 && !tower) {
      const c2 = pick(rng, NEON);
      parts.push({ p: [b.x, 4.45, b.z + hd], s: [b.w, t, t], color: c2 }, { p: [b.x, 4.45, b.z - hd], s: [b.w, t, t], color: c2 });
      parts.push({ p: [b.x + hw, 4.45, b.z], s: [t, t, b.d], color: c2 }, { p: [b.x - hw, 4.45, b.z], s: [t, t, b.d], color: c2 });
    }
  }
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, Math.max(1, parts.length));
  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  parts.forEach((pt, k) => {
    dummy.position.fromArray(pt.p);
    dummy.scale.fromArray(pt.s);
    dummy.updateMatrix();
    mesh.setMatrixAt(k, dummy.matrix);
    mesh.setColorAt(k, c.setHex(pt.color).multiplyScalar(1.5));
  });
  mesh.count = parts.length;
  mesh.computeBoundingSphere();
  group.add(mesh);
  return { mesh, setNight: (n) => mat.color.setScalar(0.3 + 0.5 * n) };
}
