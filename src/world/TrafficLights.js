import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { DIRS, rightOf, axisOf } from './RoadNetwork.js';

const CYCLE = 18;
const GREEN = 8;
const YELLOW = 1;
// over-bright (HDR) so the signals bloom
const COLORS = {
  green: new THREE.Color(0.15, 3.0, 0.5),
  yellow: new THREE.Color(3.0, 1.8, 0.1),
  red: new THREE.Color(3.0, 0.1, 0.08),
};

// One signal per intersection, alternating x-axis / z-axis green.
export class TrafficLights {
  constructor(scene, network) {
    this.network = network;
    this.time = 0;
    const n = network.n;
    this.offsets = [];
    for (let i = 0; i < n; i++) {
      this.offsets.push([]);
      for (let j = 0; j < n; j++) this.offsets[i].push(((i * 7 + j * 13) % 5) * 3.1);
    }

    // visuals: a pole + signal head on the near-right corner of each approach
    const heads = [];
    const corner = CITY.roadWidth / 2 + 1.2;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
          const d = DIRS[dirIdx];
          if (!network.valid(i - d.x, j - d.z)) continue; // no approach from outside the grid
          const r = rightOf(d);
          const x = network.c[i] - d.x * corner + r.x * corner;
          const z = network.c[j] - d.z * corner + r.z * corner;
          heads.push({ i, j, dirIdx, x, z, yaw: Math.atan2(d.x, d.z) });
        }
      }
    }
    this.heads = heads;
    const dummy = new THREE.Object3D();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.6, metalness: 0.4 });
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.1, 4.2, 6), poleMat, heads.length);
    const housings = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 1.1, 0.35), poleMat, heads.length);
    const lamps = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.3, 0.3, 0.05),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      heads.length,
    );
    heads.forEach((h, k) => {
      dummy.rotation.set(0, h.yaw, 0);
      dummy.position.set(h.x, CITY.curbHeight + 2.1, h.z);
      dummy.updateMatrix();
      poles.setMatrixAt(k, dummy.matrix);
      dummy.position.y = CITY.curbHeight + 4.6;
      dummy.updateMatrix();
      housings.setMatrixAt(k, dummy.matrix);
      // lamp faces oncoming traffic (toward -d)
      const d = DIRS[h.dirIdx];
      dummy.position.set(h.x - d.x * 0.2, CITY.curbHeight + 4.6, h.z - d.z * 0.2);
      dummy.updateMatrix();
      lamps.setMatrixAt(k, dummy.matrix);
      lamps.setColorAt(k, COLORS.red);
    });
    for (const m of [poles, housings, lamps]) m.computeBoundingSphere();
    poles.castShadow = true;
    scene.add(poles, housings, lamps);
    this.lamps = lamps;
    this._refresh = 0;
  }

  // 'green' | 'yellow' | 'red' for traffic moving along axis at intersection (i,j)
  state(i, j, axis) {
    const t = (this.time + this.offsets[i][j]) % CYCLE;
    const half = CYCLE / 2;
    const local = axis === 'x' ? t : (t + half) % CYCLE;
    if (local < GREEN) return 'green';
    if (local < GREEN + YELLOW) return 'yellow';
    return 'red';
  }

  update(dt) {
    this.time += dt;
    this._refresh -= dt;
    if (this._refresh > 0) return;
    this._refresh = 0.2;
    this.heads.forEach((h, k) => {
      this.lamps.setColorAt(k, COLORS[this.state(h.i, h.j, axisOf(h.dirIdx))]);
    });
    this.lamps.instanceColor.needsUpdate = true;
  }
}
