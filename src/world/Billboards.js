import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32, randRange } from '../utils/math.js';

// Giant LED billboards / video walls on street-facing facades (dense downtown, sparse elsewhere).
// One instanced draw call. Each screen cycles through procedurally painted, invented ads with a wipe,
// rendered with a visible LED pixel grid. Bright enough to read in daylight and bloom at night.

const COLS = 4;
const ROWS = 4;
const TW = 512;
const TH = 256;

const ADS = [
  { bg: ['#ff2a6d', '#ff9a3c'], t: 'ZEPHYR', s: 'SODA • ICE COLD', fg: '#fff', shape: 'circle' },
  { bg: ['#101010', '#2b2b2b'], t: 'NOVA X', s: 'THE NEW PHONE', fg: '#ffd23a', shape: 'phone' },
  { bg: ['#00c389', '#007a5a'], t: 'VERDE', s: 'FRESH EVERY DAY', fg: '#fff', shape: 'leaf' },
  { bg: ['#6b2fa0', '#ff5ef0'], t: 'PULSE FM', s: '98.4  LIVE NOW', fg: '#fff', shape: 'bars' },
  { bg: ['#f5f1e6', '#d9d2bf'], t: 'MAISON', s: 'FALL COLLECTION', fg: '#1a1a1a', shape: 'line' },
  { bg: ['#d01c1c', '#7a0909'], t: 'BURGER BOSS', s: '2 FOR $5', fg: '#ffd23a', shape: 'circle' },
  { bg: ['#06121f', '#0f3b57'], t: 'ORBITAL', s: 'NOW IN THEATERS', fg: '#22e6ff', shape: 'ring' },
  { bg: ['#ffd23a', '#ff8a2a'], t: 'SUNNY', s: 'SPF 50', fg: '#3a1d00', shape: 'sun' },
  { bg: ['#1a1a2e', '#e94560'], t: 'NIGHTRUN', s: 'SNEAKERS', fg: '#fff', shape: 'stripe' },
  { bg: ['#0f0f0f', '#3d3d3d'], t: 'CROSSTOWN', s: 'NEWS  •  TRAFFIC  •  WEATHER', fg: '#ff8a2a', shape: 'ticker' },
  { bg: ['#2f7a46', '#9be15d'], t: 'GREEN BANK', s: 'SAVE SMARTER', fg: '#fff', shape: 'ring' },
  { bg: ['#202020', '#c0c0c0'], t: 'KROMA', s: 'WATCHES', fg: '#fff', shape: 'ring' },
  { bg: ['#ff3355', '#2a0a12'], t: 'ROXY', s: 'LIVE • TONIGHT', fg: '#fff', shape: 'star' },
  { bg: ['#00b3c7', '#00566b'], t: 'AQUA', s: 'SPRING WATER', fg: '#fff', shape: 'wave' },
];

function paintAd(ctx, ad, x, y) {
  const g = ctx.createLinearGradient(x, y, x + TW, y + TH);
  g.addColorStop(0, ad.bg[0]);
  g.addColorStop(1, ad.bg[1]);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, TW, TH);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, TW, TH);
  ctx.clip();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = ad.fg;
  ctx.strokeStyle = ad.fg;
  ctx.lineWidth = 10;
  const cx = x + TW * 0.78;
  const cy = y + TH * 0.5;
  switch (ad.shape) {
    case 'circle': ctx.beginPath(); ctx.arc(cx, cy, 95, 0, 7); ctx.fill(); break;
    case 'ring': ctx.beginPath(); ctx.arc(cx, cy, 80, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, 45, 0, 7); ctx.stroke(); break;
    case 'sun': for (let i = 0; i < 12; i++) { ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, 130, i * 0.52, i * 0.52 + 0.22); ctx.fill(); } break;
    case 'phone': ctx.globalAlpha = 0.8; ctx.fillRect(cx - 40, cy - 100, 80, 200); ctx.fillStyle = ad.bg[1]; ctx.fillRect(cx - 32, cy - 88, 64, 170); break;
    case 'bars': for (let i = 0; i < 9; i++) ctx.fillRect(x + TW * 0.6 + i * 20, cy + 70 - ((i * 37) % 110), 12, ((i * 37) % 110) + 20); break;
    case 'wave': for (let k = 0; k < 3; k++) { ctx.beginPath(); for (let i = 0; i <= 40; i++) ctx.lineTo(x + TW * 0.55 + i * 6, cy + k * 34 - 34 + Math.sin(i * 0.5) * 14); ctx.stroke(); } break;
    case 'stripe': for (let i = 0; i < 6; i++) ctx.fillRect(x + TW * 0.55 + i * 40, y, 18, TH); break;
    case 'star': ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 40 : 100; ctx.lineTo(cx + Math.sin(i * 0.628) * r, cy - Math.cos(i * 0.628) * r); } ctx.fill(); break;
    case 'leaf': ctx.beginPath(); ctx.ellipse(cx, cy, 55, 105, 0.6, 0, 7); ctx.fill(); break;
    case 'wing': ctx.beginPath(); ctx.moveTo(x + TW * 0.5, cy + 60); ctx.lineTo(x + TW, y + 20); ctx.lineTo(x + TW * 0.75, cy + 70); ctx.fill(); break;
    case 'line': ctx.fillRect(x + 40, y + TH * 0.72, TW * 0.5, 4); break;
    case 'ticker': ctx.globalAlpha = 0.9; ctx.fillStyle = ad.fg; ctx.fillRect(x, y + TH - 58, TW, 58); break;
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = ad.fg;
  ctx.textBaseline = 'middle';
  const big = ad.t.length > 8 ? 62 : 84;
  ctx.font = `900 ${big}px Arial Black, Impact, sans-serif`;
  ctx.fillText(ad.t, x + 34, y + TH * 0.42, TW - 60);
  ctx.font = '700 30px Arial, sans-serif';
  if (ad.shape === 'ticker') {
    ctx.fillStyle = ad.bg[0];
    ctx.fillText(ad.s, x + 20, y + TH - 29, TW - 40);
  } else ctx.fillText(ad.s, x + 38, y + TH * 0.72, TW - 60);
  ctx.restore();
}

function buildAtlas() {
  const c = document.createElement('canvas');
  c.width = TW * COLS;
  c.height = TH * ROWS;
  const ctx = c.getContext('2d');
  ADS.forEach((ad, k) => paintAd(ctx, ad, (k % COLS) * TW, Math.floor(k / COLS) * TH));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

export class Billboards {
  constructor(group, city) {
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tAtlas: { value: null }, uTime: { value: 0 }, uBright: { value: 1 } }]);
    this.uniforms.tAtlas.value = buildAtlas();
    const rng = mulberry32(777);
    const items = this._place(city, rng);
    const n = items.length;
    const geo = new THREE.PlaneGeometry(1, 1);
    const data = new Float32Array(n * 4); // first ad, cycle offset, period, pixel density
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      fog: true,
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        attribute vec4 aData; attribute vec2 aSize;
        varying vec2 vUv; varying vec4 vData; varying vec2 vSize; varying float vDist;
        void main() {
          vUv = uv; vData = aData; vSize = aSize;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          vDist = -mvPosition.z;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform sampler2D tAtlas; uniform float uTime; uniform float uBright;
        varying vec2 vUv; varying vec4 vData; varying vec2 vSize; varying float vDist;
        // explicit gradients: the per-cell atlas offset would otherwise break mip selection (sparkle)
        vec3 ad(float k, vec2 uv, vec2 dx, vec2 dy) {
          k = mod(k, ${ADS.length}.0); // cycle only the ads that exist
          vec2 cell = vec2(mod(k, 4.0), 3.0 - floor(k / 4.0));
          return textureGrad(tAtlas, (cell + clamp(uv, 0.004, 0.996)) / 4.0, dx, dy).rgb;
        }
        void main() {
          float t = uTime / vData.z + vData.y;
          float slot = floor(t);
          float f = fract(t);
          // horizontal wipe in the last 6% of each period
          float wipe = smoothstep(0.94, 1.0, f);
          vec2 uv = vUv;
          // pre-filter: sample ~1 mip softer than the raw derivatives so small text doesn't sparkle /
          // crawl at a distance (the bloom pass was amplifying that shimmer into visible noise)
          // (stronger with distance: the internal render runs below native resolution on Low / Medium,
          // so fine bars / stripes in the art crawl unless they're pre-filtered away)
          float far = smoothstep(20.0, 70.0, vDist);
          vec2 dx = dFdx(vUv) / 4.0 * mix(1.8, 5.0, far);
          vec2 dy = dFdy(vUv) / 4.0 * mix(1.8, 5.0, far);
          vec3 a = ad(vData.x + slot, uv, dx, dy);
          vec3 b = ad(vData.x + slot + 1.0, uv, dx, dy);
          vec3 col = uv.x < wipe ? b : a;
          // LED pixel grid (fades out with distance via derivatives so it doesn't moire)
          vec2 px = uv * vSize * vData.w;
          vec2 g = abs(fract(px) - 0.5);
          // the grid is only resolvable up close: fade it out well before it aliases into noise
          // (fully gone by ~6 screen pixels per LED; below that it moires on any camera movement)
          float fw = smoothstep(0.03, 0.09, length(fwidth(px)));
          float led = mix(smoothstep(0.5, 0.32, max(g.x, g.y)) * 0.22 + 0.78, 0.9, max(fw, far));
          // far away: stay just under the bloom threshold, so thin bright details (rays, yellow text)
          // don't feed the half-res bloom and sparkle frame to frame
          col *= led * mix(uBright, min(uBright, 0.95), far);
          col = mix(col, min(col, vec3(0.92)), far);
          // dark bezel
          vec2 e = min(vUv, 1.0 - vUv) * vSize;
          col *= smoothstep(0.05, 0.18, min(e.x, e.y));
          #ifdef USE_FOG
            col = mix(col, fogColor, aerialFogFactor() * 0.85);
          #endif
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const size = new Float32Array(n * 2);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const dummy = new THREE.Object3D();
    items.forEach((it, k) => {
      dummy.position.copy(it.pos);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.set(it.w, it.h, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      data.set([Math.floor(rng() * ADS.length), rng() * 10, randRange(rng, 6, 11), 9], k * 4);
      size.set([it.w, it.h], k * 2);
    });
    geo.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 2));
    mesh.computeBoundingSphere();
    this.mesh = mesh;
    this.count = n;
    group.add(mesh);
  }

  _place(city, rng) {
    const items = [];
    const special = new Set(['hospital', 'police', 'park']);
    const half = (CITY.cell * CITY.blocks) / 2 || 300;
    for (const b of city.buildings) {
      if (b.h < 14) continue;
      const bi = Math.floor((b.x - CITY.origin) / CITY.cell);
      const bj = Math.floor((b.z - CITY.origin) / CITY.cell);
      const block = city.blockAt(bi, bj);
      if (!block || special.has(block.type)) continue;
      // downtown (near the city centre) gets a Times-Square density of screens
      const cx = CITY.origin + half;
      const dc = Math.hypot(b.x - cx, b.z - cx) / half;
      const chance = dc < 0.35 ? 0.85 : dc < 0.6 ? 0.35 : 0.1;
      const faces = [
        { n: [1, 0], c: [b.x + b.w / 2, b.z], len: b.d, edge: block.x1 - (b.x + b.w / 2) },
        { n: [-1, 0], c: [b.x - b.w / 2, b.z], len: b.d, edge: b.x - b.w / 2 - block.x0 },
        { n: [0, 1], c: [b.x, b.z + b.d / 2], len: b.w, edge: block.z1 - (b.z + b.d / 2) },
        { n: [0, -1], c: [b.x, b.z - b.d / 2], len: b.w, edge: b.z - b.d / 2 - block.z0 },
      ];
      for (const f of faces) {
        if (f.edge > 9 || f.len < 8 || rng() > chance) continue;
        const [nx, nz] = f.n;
        const tx = -nz;
        const tz = nx;
        const yaw = Math.atan2(nx, nz);
        // one or two stacked screens, starting above the shop signs
        let y0 = Math.max(8.2, (b.signBase ?? 0) + 1.5) + rng() * 2; // (towers: above their podium)
        const stack = dc < 0.35 && b.h > 28 && rng() < 0.6 ? 2 : 1;
        for (let s = 0; s < stack; s++) {
          const w = Math.min(f.len - 1.2, randRange(rng, 8, 15));
          const h = Math.min(w / 2, randRange(rng, 4, 7));
          if (y0 + h > b.h - 1) break;
          const along = randRange(rng, -(f.len - w) / 2, (f.len - w) / 2);
          items.push({
            pos: new THREE.Vector3(f.c[0] + nx * 0.35 + tx * along, y0 + h / 2, f.c[1] + nz * 0.35 + tz * along),
            yaw, w, h,
          });
          y0 += h + 0.8 + rng() * 2;
        }
      }
    }
    return items;
  }

  update(dt, night) {
    this.uniforms.uTime.value += dt;
    // emissive: readable in sunlight, blooming at night
    this.uniforms.uBright.value = 1.25 - 0.45 * night; // dimmer at night: full brightness blew out to white
  }
}
