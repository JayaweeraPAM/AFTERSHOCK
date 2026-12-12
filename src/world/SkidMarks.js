import * as THREE from 'three';

const MAX = 1400;
const WIDTH = 0.24;
const _a = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

// Tire skid marks: a ring buffer of thin dark quads laid between successive wheel contact points.
// One instanced draw call; old marks fade out and get recycled.
export class SkidMarks {
  constructor(scene) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0x050505,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    // per-instance fade via instance colour (white = full mark, black = faded)
    this.mesh = new THREE.InstancedMesh(geo, this.mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.layers.set(1); // ground decal: not reflected
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, _zero);
    scene.add(this.mesh);
    this.next = 0;
    this.last = new Map(); // wheel key -> last contact point
    this.age = new Float32Array(MAX).fill(1e9);
    this.dirty = false;
  }

  // Extend the mark for a sliding wheel. strength 0..1 controls darkness (via width).
  add(key, point, strength = 1) {
    const prev = this.last.get(key);
    if (!prev) {
      this.last.set(key, point.clone());
      return;
    }
    const dx = point.x - prev.x;
    const dz = point.z - prev.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) return; // wait until the wheel has moved a bit
    if (len > 3) {
      prev.copy(point); // teleported / too far: start a new strip
      return;
    }
    _a.set((point.x + prev.x) / 2, Math.max(point.y, prev.y) + 0.012, (point.z + prev.z) / 2);
    _q.setFromAxisAngle(Y, Math.atan2(dx, dz));
    _s.set(WIDTH * (0.6 + 0.4 * strength), 1, len + 0.04);
    _m.compose(_a, _q, _s);
    const i = this.next;
    this.mesh.setMatrixAt(i, _m);
    this.age[i] = 0;
    this.next = (i + 1) % MAX;
    this.dirty = true;
    prev.copy(point);
  }

  // wheel stopped sliding: next mark starts a fresh strip
  lift(key) {
    this.last.delete(key);
  }

  update(dt) {
    // marks older than ~90 s disappear (ring buffer usually recycles them first)
    for (let i = 0; i < MAX; i++) {
      if (this.age[i] < 1e8) {
        this.age[i] += dt;
        if (this.age[i] > 90) {
          this.mesh.setMatrixAt(i, _zero);
          this.age[i] = 1e9;
          this.dirty = true;
        }
      }
    }
    if (this.dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.dirty = false;
    }
  }
}
