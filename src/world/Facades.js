import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';
import { facadeCells, FACADE_MARGIN, FACADE_GROUND } from './buildingMaterial.js';

// Architectural add-ons that break up the box silhouettes (all instanced, a handful of draw calls):
//  - cantilevered canopies over the storefronts on street-facing faces (+ a light strip under the front edge)
//  - vertical fins on some towers, placed exactly on the window-grid lines (same numbers as the facade shader)
//  - lit crowns (stacked frames) on the tallest towers
// No colliders: canopies are above head height (3.4 m), fins and crowns are out of reach.

const CANOPY_Y = 3.42; // between the storefront glass top (3.3) and the painted sign band (3.55)
const CANOPY_DEPTH = 1.9;
const SPECIAL = new Set(['hospital', 'police', 'park', 'mall']);

// faces of a building that look onto a street: [{ n:[nx,nz], c:[x,z], len, along:'x'|'z' }]
export function streetFaces(city, b, maxEdge = 9) {
  const bi = Math.floor((b.x - CITY.origin) / CITY.cell);
  const bj = Math.floor((b.z - CITY.origin) / CITY.cell);
  const block = city.blockAt(bi, bj);
  if (!block || SPECIAL.has(block.type)) return [];
  const faces = [
    { n: [1, 0], c: [b.x + b.w / 2, b.z], len: b.d, edge: block.x1 - (b.x + b.w / 2) },
    { n: [-1, 0], c: [b.x - b.w / 2, b.z], len: b.d, edge: b.x - b.w / 2 - block.x0 },
    { n: [0, 1], c: [b.x, b.z + b.d / 2], len: b.w, edge: block.z1 - (b.z + b.d / 2) },
    { n: [0, -1], c: [b.x, b.z - b.d / 2], len: b.w, edge: b.z - b.d / 2 - block.z0 },
  ];
  return faces.filter((f) => f.edge <= maxEdge);
}

function allFaces(b) {
  return [
    { n: [1, 0], c: [b.x + b.w / 2, b.z], len: b.d },
    { n: [-1, 0], c: [b.x - b.w / 2, b.z], len: b.d },
    { n: [0, 1], c: [b.x, b.z + b.d / 2], len: b.w },
    { n: [0, -1], c: [b.x, b.z - b.d / 2], len: b.w },
  ];
}

function instanced(geo, mat, items, fn, { shadow = true } = {}) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let colors = false;
  items.forEach((it, k) => {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    const c = fn(it, dummy);
    dummy.updateMatrix();
    mesh.setMatrixAt(k, dummy.matrix);
    if (c !== undefined) {
      mesh.setColorAt(k, col.set(c));
      colors = true;
    }
  });
  if (!colors) mesh.instanceColor = null;
  mesh.castShadow = shadow;
  mesh.userData.detailShadow = shadow;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function buildFacades(group, city) {
  const rng = mulberry32(9090);
  const canopies = [];
  const fins = [];
  const crowns = [];
  const lights = []; // emissive strips (canopy undersides, crown rings)
  const tmp = new THREE.Color();

  for (const b of city.buildings) {
    // ---- canopies over shops (ground-standing buildings only)
    if (b.kind !== 'tower' && b.h >= 7) {
      for (const f of streetFaces(city, b)) {
        if (f.len < 8 || rng() > 0.6) continue;
        const len = f.len - 1.2;
        const [nx, nz] = f.n;
        // light soffits (white / warm timber / grey): seen from below they're lit only by bounce light
        const r = rng();
        canopies.push({ x: f.c[0] + nx * (CANOPY_DEPTH / 2), z: f.c[1] + nz * (CANOPY_DEPTH / 2), nx, nz, len, color: r < 0.45 ? 0xe8e4dc : r < 0.75 ? 0xb08660 : 0x8e9298 });
        lights.push({
          x: f.c[0] + nx * (CANOPY_DEPTH - 0.12), y: CANOPY_Y - 0.12, z: f.c[1] + nz * (CANOPY_DEPTH - 0.12),
          sx: nx ? 0.08 : len - 0.6, sy: 0.04, sz: nx ? len - 0.6 : 0.08, color: 0xffe2b8,
        });
      }
    }
    // ---- vertical fins on the window-grid lines
    if (b.fins && b.style) {
      const y0 = (b.signBase ?? 0) + (b.signBase ? 0.2 : FACADE_GROUND);
      const y1 = b.h - 0.3;
      if (y1 - y0 > 6) {
        const finColor = tmp.set(b.color).multiplyScalar(0.55).getHex();
        for (const f of allFaces(b)) {
          const { n, cellW } = facadeCells(f.len, b.style[0]);
          const step = n > 14 ? 2 : 1; // very wide faces: every other grid line
          const [nx, nz] = f.n;
          const tx = -nz;
          const tz = nx;
          for (let k = step; k < n; k += step) {
            const along = -f.len / 2 + FACADE_MARGIN + k * cellW;
            // face-local coordinate runs along +x / +z; tangent (tx,tz) may point the other way
            const s = Math.abs(tx) > 0.5 ? Math.sign(tx) : Math.sign(tz);
            fins.push({ x: f.c[0] + nx * 0.28 + tx * along * s, z: f.c[1] + nz * 0.28 + tz * along * s, y0, y1, nx, color: finColor });
          }
        }
      }
    }
    // ---- lit crowns on the tallest towers
    if (b.crown) {
      const rings = 3;
      for (let i = 0; i < rings; i++) {
        const inset = 0.4 + i * 1.6;
        const y = b.h + 1.4 + i * 2.2;
        const w = b.w - inset * 2;
        const d = b.d - inset * 2;
        if (w < 4 || d < 4) break;
        const t = 0.35;
        crowns.push({ x: b.x, y, z: b.z + d / 2, sx: w, sy: t, sz: t }, { x: b.x, y, z: b.z - d / 2, sx: w, sy: t, sz: t });
        crowns.push({ x: b.x + w / 2, y, z: b.z, sx: t, sy: t, sz: d }, { x: b.x - w / 2, y, z: b.z, sx: t, sy: t, sz: d });
        lights.push({ x: b.x, y: y + 0.2, z: b.z + d / 2, sx: w, sy: 0.06, sz: 0.06, color: 0xcfe8ff });
        lights.push({ x: b.x, y: y + 0.2, z: b.z - d / 2, sx: w, sy: 0.06, sz: 0.06, color: 0xcfe8ff });
        lights.push({ x: b.x + w / 2, y: y + 0.2, z: b.z, sx: 0.06, sy: 0.06, sz: d, color: 0xcfe8ff });
        lights.push({ x: b.x - w / 2, y: y + 0.2, z: b.z, sx: 0.06, sy: 0.06, sz: d, color: 0xcfe8ff });
      }
      // corner posts carrying the frames
      const h = 2.2 * rings + 0.8;
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        crowns.push({ x: b.x + sx * (b.w / 2 - 0.4), y: b.h + h / 2, z: b.z + sz * (b.d / 2 - 0.4), sx: 0.4, sy: h, sz: 0.4 });
      }
    }
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.05 });
  const finMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.6 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x5f656d, roughness: 0.4, metalness: 0.7 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const meshes = [
    instanced(box, canopyMat, canopies, (c, d) => {
      d.position.set(c.x, CANOPY_Y, c.z);
      d.scale.set(c.nx ? CANOPY_DEPTH : c.len, 0.2, c.nx ? c.len : CANOPY_DEPTH);
      return c.color;
    }),
    instanced(box, finMat, fins, (f, d) => {
      d.position.set(f.x, (f.y0 + f.y1) / 2, f.z);
      d.scale.set(f.nx ? 0.56 : 0.22, f.y1 - f.y0, f.nx ? 0.22 : 0.56);
      return f.color;
    }),
    instanced(box, crownMat, crowns, (c, d) => {
      d.position.set(c.x, c.y, c.z);
      d.scale.set(c.sx, c.sy, c.sz);
    }),
    instanced(
      box,
      lightMat,
      lights,
      (l, d) => {
        d.position.set(l.x, l.y, l.z);
        d.scale.set(l.sx, l.sy, l.sz);
        return l.color;
      },
      { shadow: false },
    ),
  ].filter(Boolean);
  for (const m of meshes) group.add(m);
  return {
    canopies,
    setNight(n) {
      // light strips: dim by day, glowing (bloom) at night
      lightMat.color.setScalar(0.55 + 2.6 * n);
    },
  };
}
