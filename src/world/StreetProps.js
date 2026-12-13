import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';

// Street furniture placed on fixed "slots" so it never blocks lanes or the pedestrian line:
//   curb line (inset 0.45-0.8 m): bins, hydrants, bollards at corners
//   building side of the sidewalk (inset ~3.3 m): benches
//   lot edge (inset ~4.6 m): crates / pallets
// Lamps sit at t = 10/30/50 m and street trees at 20/40 m along each block side, so props use other t's.
// Every prop type is one InstancedMesh; colliders go into the per-cell compound bodies.

const cyl = (r1, r2, h, y, seg = 10) => new THREE.CylinderGeometry(r1, r2, h, seg).translate(0, y, 0).toNonIndexed();
const bx = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();

function propGeometries() {
  return {
    bin: mergeGeometries([cyl(0.3, 0.27, 0.85, 0.43, 8), cyl(0.33, 0.33, 0.08, 0.89, 8), bx(0.06, 0.06, 0.3, 0, 0.95, 0)]),
    hydrant: mergeGeometries([cyl(0.13, 0.15, 0.6, 0.3, 8), cyl(0.16, 0.16, 0.08, 0.62, 8), cyl(0.07, 0.11, 0.14, 0.72, 6), bx(0.38, 0.09, 0.09, 0, 0.42, 0)]),
    bollard: mergeGeometries([cyl(0.09, 0.1, 0.85, 0.425, 6), cyl(0.1, 0.1, 0.06, 0.88, 6)]),
    bench: mergeGeometries([
      bx(1.7, 0.06, 0.45, 0, 0.45, 0),
      bx(1.7, 0.42, 0.05, 0, 0.72, -0.2),
      bx(0.06, 0.45, 0.4, -0.75, 0.22, 0),
      bx(0.06, 0.45, 0.4, 0.75, 0.22, 0),
    ]),
    crate: mergeGeometries([bx(0.95, 0.85, 0.95, 0, 0.425, 0), bx(1.0, 0.1, 1.0, 0, 0.05, 0)]),
    // concrete planter: body + rim + dark soil
    planter: mergeGeometries([bx(2.2, 0.5, 0.8, 0, 0.25, 0), bx(2.3, 0.08, 0.9, 0, 0.52, 0)]),
    soil: bx(2.05, 0.04, 0.65, 0, 0.54, 0),
  };
}

export function buildStreetProps(group, city, physics) {
  const rng = mulberry32(5150);
  const items = { bin: [], hydrant: [], bollard: [], bench: [], crate: [] };
  const y = CITY.curbHeight;
  const S = CITY.blockSize;
  for (const b of city.blocks) {
    // [axis point function, rotation facing the street]
    const sides = [
      { at: (t, inset) => [b.x0 + t, b.z0 + inset], yaw: Math.PI }, // north edge, street at -z
      { at: (t, inset) => [b.x0 + t, b.z1 - inset], yaw: 0 },
      { at: (t, inset) => [b.x0 + inset, b.z0 + t], yaw: -Math.PI / 2 },
      { at: (t, inset) => [b.x1 - inset, b.z0 + t], yaw: Math.PI / 2 },
    ];
    for (const s of sides) {
      if (rng() < 0.65) items.bin.push([...s.at(rng() < 0.5 ? 15 : 46, 0.75), s.yaw]);
      if (rng() < 0.35) items.hydrant.push([...s.at(33.5, 0.6), s.yaw]);
      if (b.type !== 'park' && rng() < 0.3) items.bench.push([...s.at(25, 3.25), s.yaw]); // street benches face the road
      if (b.type === 'park' && rng() < 0.7) items.bench.push([...s.at(rng() < 0.5 ? 18 : 44, 3.4), s.yaw + Math.PI]); // park benches face into the park
      if (b.type === 'buildings' && rng() < 0.4) {
        const t = 12 + rng() * (S - 24);
        const n = 1 + Math.floor(rng() * 3);
        for (let k = 0; k < n; k++) items.crate.push([...s.at(t + k * 1.05, 4.55), rng() * 0.3]);
      }
    }
    // bollards guarding each corner (beside the crosswalks)
    for (const [cx, cz, sx, sz] of [[b.x0, b.z0, 1, 1], [b.x1, b.z0, -1, 1], [b.x0, b.z1, 1, -1], [b.x1, b.z1, -1, -1]]) {
      for (const d of [2.6, 3.8]) {
        items.bollard.push([cx + sx * 0.45, cz + sz * d, 0]);
        items.bollard.push([cx + sx * d, cz + sz * 0.45, 0]);
      }
    }
  }

  // planters: City._buildParks picks their spots (shrubs on top are tree instances); y may be a roof
  for (const p of city.planters || []) {
    items.planter ||= [];
    items.planter.push([p.x, p.z, p.yaw, p.y]);
  }
  if (items.planter) items.soil = items.planter;
  const geos = propGeometries();
  const mats = {
    bin: new THREE.MeshStandardMaterial({ color: 0x2f4a3a, roughness: 0.6, metalness: 0.3 }),
    hydrant: new THREE.MeshStandardMaterial({ color: 0xb8231d, roughness: 0.45, metalness: 0.2 }),
    bollard: new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.5, metalness: 0.6 }),
    bench: new THREE.MeshStandardMaterial({ color: 0x6a4a30, roughness: 0.8 }),
    crate: new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.9 }),
    planter: new THREE.MeshStandardMaterial({ color: 0xbab3a6, roughness: 0.85 }),
    soil: new THREE.MeshStandardMaterial({ color: 0x2e2419, roughness: 1 }),
  };
  const half = { bin: [0.3, 0.45], hydrant: [0.15, 0.4], bollard: [0.1, 0.45], bench: [0.85, 0.4], crate: [0.48, 0.45], planter: [1.15, 0.28] };
  const dummy = new THREE.Object3D();
  for (const [type, list] of Object.entries(items)) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geos[type], mats[type], list.length);
    list.forEach(([x, z, yaw, py], k) => {
      const by = py ?? y;
      dummy.position.set(x, by, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      if (!half[type]) return; // (soil: visual only)
      const [hw, hh] = half[type];
      const hd = type === 'bench' ? 0.25 : type === 'planter' ? 0.42 : hw;
      physics.addStaticBox(x, by + hh, z, Math.abs(Math.cos(yaw)) > 0.5 ? hw : hd, hh, Math.abs(Math.cos(yaw)) > 0.5 ? hd : hw);
    });
    mesh.castShadow = type !== 'bollard' && type !== 'soil';
    mesh.userData.detailShadow = mesh.castShadow;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return items;
}

// Antennas / masts on tall towers with blinking red aircraft-warning lights.
export function buildRooftopMasts(group, city) {
  const rng = mulberry32(808);
  const masts = [];
  for (const b of city.buildings) {
    if (b.h < 42 || rng() > 0.55) continue;
    const n = 1 + (rng() < 0.4 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const h = 5 + rng() * 9;
      masts.push({ x: b.x + (rng() - 0.5) * b.w * 0.5, z: b.z + (rng() - 0.5) * b.d * 0.5, y: b.h + 0.6, h });
    }
  }
  if (!masts.length) return { update() {} };
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.4, metalness: 0.8 });
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.12, 1, 6).translate(0, 0.5, 0), metal, masts.length);
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.2, 0.15) });
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 8, 6), lampMat, masts.length);
  const dummy = new THREE.Object3D();
  masts.forEach((m, k) => {
    dummy.position.set(m.x, m.y, m.z);
    dummy.scale.set(1, m.h, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(k, dummy.matrix);
    dummy.position.y = m.y + m.h;
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lamps.setMatrixAt(k, dummy.matrix);
  });
  poles.computeBoundingSphere();
  lamps.computeBoundingSphere();
  group.add(poles, lamps);
  let t = 0;
  return {
    update(dt) {
      t += dt;
      const on = t % 1.6 < 0.35; // slow blink
      lampMat.color.setRGB(on ? 4 : 0.25, on ? 0.2 : 0.02, on ? 0.15 : 0.02);
    },
  };
}
