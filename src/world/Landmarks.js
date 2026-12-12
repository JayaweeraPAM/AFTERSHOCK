import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from '../utils/constants.js';

const UP = new THREE.Vector3(0, 1, 0);

// cylinder "tube" between two points
function tube(a, b, r) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r, r, len, 6, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

// pointed arch outline in the local XY plane, spanning `half` either side, at depth z
function archTubes(half, legH, apex, z, r) {
  const p = [
    new THREE.Vector3(-half, 0, z),
    new THREE.Vector3(-half, legH, z),
    new THREE.Vector3(0, apex, z),
    new THREE.Vector3(half, legH, z),
    new THREE.Vector3(half, 0, z),
  ];
  const out = [];
  for (let i = 0; i < p.length - 1; i++) out.push(tube(p[i], p[i + 1], r));
  return out;
}

// Neon arch tunnels over avenues + glowing light pillars along the sidewalks.
export function buildLandmarks(group, city, physics) {
  // removed: the neon arches and light pillars read as stray pink / cyan bars across the screen
  if (!buildLandmarks.enabled) return { setNight() {} };
  const c = city.roadCenters;
  const mid = (j) => c[j] + CITY.cell / 2;
  // [x, z, yaw] gate centres: avenue x = c[5] (runs along z), and cross street z = c[5] (runs along x)
  const gates = [
    [c[5], mid(5) - 6, 0],
    [c[5], mid(2), 0],
    [mid(6), c[5], Math.PI / 2],
    [mid(2), c[7], Math.PI / 2],
  ];
  const pink = [];
  const cyan = [];
  const pillarsPink = [];
  const pillarsCyan = [];
  const half = CITY.roadWidth / 2 + 2.6;
  for (const [gx, gz, yaw] of gates) {
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(gx, CITY.curbHeight, gz);
    for (let k = 0; k < 5; k++) {
      const z = (k - 2) * 4.2;
      const s = 1 - Math.abs(k - 2) * 0.06;
      const parts = archTubes(half * s, 8.5 * s, 15.5 * s, z, 0.12);
      // inner echo line
      parts.push(...archTubes(half * s - 0.7, 8.5 * s - 0.4, 15.5 * s - 1.1, z, 0.07));
      for (const g of parts) g.applyMatrix4(m);
      (k % 2 ? cyan : pink).push(...parts);
    }
    // light pillars flanking the tunnel entrances
    for (const ez of [-12, 12]) {
      for (const sx of [-1, 1]) {
        const pos = new THREE.Vector3(sx * (half + 0.6), 0, ez).applyMatrix4(m);
        const g = new THREE.CylinderGeometry(0.16, 0.16, 6.5, 8).translate(pos.x, CITY.curbHeight + 3.25, pos.z);
        (sx < 0 ? pillarsPink : pillarsCyan).push(g);
        physics?.addStaticBox(pos.x, 3, pos.z, 0.2, 3, 0.2);
      }
    }
    // collide with the arch legs
    for (let k = 0; k < 5; k++) {
      for (const sx of [-1, 1]) {
        const s = 1 - Math.abs(k - 2) * 0.06;
        const pos = new THREE.Vector3(sx * half * s, 0, (k - 2) * 4.2).applyMatrix4(m);
        physics?.addStaticBox(pos.x, 4, pos.z, 0.15, 4, 0.15);
      }
    }
  }
  const mats = [];
  const add = (geos, hex, k) => {
    if (!geos.length) return;
    const base = new THREE.Color(hex).multiplyScalar(k);
    const mat = new THREE.MeshBasicMaterial({ color: base.clone() });
    mat.userData.base = base;
    mats.push(mat);
    const mesh = new THREE.Mesh(mergeGeometries(geos.map((g) => g.toNonIndexed())), mat);
    group.add(mesh);
  };
  add(pink, 0xff2fa8, 4);
  add(cyan, 0x22e6ff, 4);
  add(pillarsPink, 0xff3fd0, 5);
  add(pillarsCyan, 0x40f0ff, 5);
  return {
    setNight(n) {
      for (const m of mats) m.color.copy(m.userData.base).multiplyScalar(0.3 + 0.7 * n);
    },
  };
}

buildLandmarks.enabled = false;
