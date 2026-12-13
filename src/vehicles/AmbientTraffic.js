// Instanced ambient traffic: hundreds of lightweight cars that drive the street grid beyond the
// physics traffic (no physics, no AI drivers, a few draw calls in total). They keep their lane,
// queue behind each other, stop at red lights and turn at intersections. Cars closer than NEAR to
// the player are hidden, because that zone belongs to the real (drivable, crashable) traffic.
import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { DIRS, rightOf, axisOf, LANE_INNER, LANE_OUTER, STOP_DIST } from '../world/RoadNetwork.js';

const MAX_CARS = 400;
const NEAR = 130; // m: inside this radius (of the player or the camera) they're hidden: the real traffic takes over
const FAR = 650; // m: beyond this the haze hides them anyway
const GAP = 7.5; // m bumper-to-bumper queue spacing
const COLORS = [0xe8e8e8, 0x1d1f24, 0x8a1d1d, 0x2a4f8a, 0x9aa0a6, 0xd9b24a, 0x3b3f45, 0xf2f2f2, 0x24503a, 0x5a2a6a, 0xc8642a];
// body shapes: [width, height scale, length]
const SHAPES = [
  [1, 1, 1], // car
  [1, 1, 1],
  [1.05, 1.25, 1.05], // SUV
  [1.1, 1.6, 1.35], // van
  [1.2, 1.9, 2.0], // box truck
];

function carGeometry() {
  const body = new THREE.BoxGeometry(1.8, 0.7, 4.3).translate(0, 0.55, 0);
  const cabin = new THREE.BoxGeometry(1.6, 0.55, 2.2).translate(0, 1.15, -0.2);
  const a = body.toNonIndexed();
  const b = cabin.toNonIndexed();
  const merge = (k) => new Float32Array([...a.attributes[k].array, ...b.attributes[k].array]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(merge('position'), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(merge('normal'), 3));
  return geo;
}

export class AmbientTraffic {
  constructor(game) {
    this.game = game;
    this.net = game.network;
    this.lights = game.lights;
    this.n = this.net.n;
    this.count = 0;

    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.45 });
    this.mesh = new THREE.InstancedMesh(carGeometry(), mat, MAX_CARS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // instances span the whole city
    this.mesh.layers.enable(2); // small-prop layer: skipped by the reflection passes
    const lgeo = new THREE.BoxGeometry(1.5, 0.12, 0.05);
    this.tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.05, 0.04) });
    this.headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.3, 1.1) });
    this.tails = new THREE.InstancedMesh(lgeo, this.tailMat, MAX_CARS);
    this.heads = new THREE.InstancedMesh(lgeo, this.headMat, MAX_CARS);
    for (const m of [this.tails, this.heads]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
    }
    game.scene.add(this.mesh, this.tails, this.heads);

    this.cars = [];
    const c = new THREE.Color();
    for (let k = 0; k < MAX_CARS; k++) {
      const car = { shape: SHAPES[Math.floor(Math.random() * SHAPES.length)], x: 0, z: 0, yaw: 0, fresh: true };
      this._place(car, true);
      this.mesh.setColorAt(k, c.set(COLORS[Math.floor(Math.random() * COLORS.length)]));
      this.cars.push(car);
    }
    this._d = new THREE.Object3D();
    this._buckets = new Map();
    this.setCount(0);
  }

  setCount(n) {
    this.count = Math.min(MAX_CARS, n);
    for (const m of [this.mesh, this.tails, this.heads]) {
      m.count = this.count;
      m.visible = this.count > 0;
    }
  }

  // random lane on a random road segment
  _place(car, anywhere) {
    const n = this.n;
    for (let tries = 0; tries < 20; tries++) {
      const i = Math.floor(Math.random() * n);
      const j = Math.floor(Math.random() * n);
      const dir = Math.floor(Math.random() * 4);
      const d = DIRS[dir];
      if (!this.net.valid(i + d.x, j + d.z)) continue;
      // respawn only far from the player, so nobody sees a car appear
      const pp = this.game.player.position;
      const mx = this.net.c[i] + d.x * CITY.cell * 0.5;
      const mz = this.net.c[j] + d.z * CITY.cell * 0.5;
      if (!anywhere && Math.hypot(mx - pp.x, mz - pp.z) < 260) continue;
      car.i = i;
      car.j = j;
      car.dir = dir;
      car.lane = Math.random() < 0.5 ? LANE_INNER : LANE_OUTER;
      car.along = 10 + Math.random() * (CITY.cell - STOP_DIST - 12);
      car.v = car.vMax = 10 + Math.random() * 5;
      car.fresh = true;
      return;
    }
  }

  _turn(car) {
    // arrived at the next intersection: go straight mostly, sometimes turn (never a U-turn)
    const d = DIRS[car.dir];
    car.i += d.x;
    car.j += d.z;
    const opts = [];
    for (const [dd, w] of [[0, 6], [1, 1.5], [3, 1.5]]) {
      const nd = (car.dir + dd) % 4;
      const D = DIRS[nd];
      if (this.net.valid(car.i + D.x, car.j + D.z)) opts.push([nd, w]);
    }
    let r = Math.random() * opts.reduce((s, o) => s + o[1], 0);
    for (const [nd, w] of opts) if ((r -= w) <= 0) {
      car.dir = nd;
      break;
    }
    car.along = 0;
  }

  update(dt, night = 0) {
    if (!this.count) return;
    const cars = this.cars;
    const N = this.count;
    const cell = CITY.cell;
    const stopAt = cell - STOP_DIST;
    const pp = this.game.player.position;
    const cam = this.game.camera.position;

    // per-lane queues so cars don't drive through each other
    const buckets = this._buckets;
    for (const b of buckets.values()) b.length = 0;
    for (let k = 0; k < N; k++) {
      const c = cars[k];
      const key = ((c.i * 16 + c.j) * 4 + c.dir) * 2 + (c.lane === LANE_INNER ? 0 : 1);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = []));
      b.push(c);
    }
    for (const b of buckets.values()) {
      if (!b.length) continue;
      b.sort((a, c) => c.along - a.along); // leader first
      for (let q = 0; q < b.length; q++) {
        const c = b[q];
        const d = DIRS[c.dir];
        let limit = Infinity; // how far this car may go this frame
        if (q > 0) limit = b[q - 1].along - GAP - c.along;
        // traffic light at the far intersection
        if (c.along <= stopAt) {
          const st = this.lights.state(c.i + d.x, c.j + d.z, axisOf(c.dir));
          if (st !== 'green') limit = Math.min(limit, stopAt - c.along);
        }
        const want = limit < 12 ? Math.max(0, limit / 12) * c.vMax : c.vMax;
        c.v += (want - c.v) * Math.min(1, dt * 2.5);
        c.along += Math.max(0, Math.min(c.v * dt, Math.max(0, limit)));
        if (c.along >= cell) this._turn(c);
      }
    }

    // matrices (+ smoothed pose, which also rounds off the turns)
    const D = this._d;
    const kPos = 1 - Math.exp(-dt * 5);
    const kYaw = 1 - Math.exp(-dt * 6);
    for (let k = 0; k < N; k++) {
      const c = cars[k];
      const d = DIRS[c.dir];
      const r = rightOf(d);
      const tx = this.net.c[c.i] + d.x * c.along + r.x * c.lane;
      const tz = this.net.c[c.j] + d.z * c.along + r.z * c.lane;
      const tyaw = Math.atan2(d.x, d.z);
      if (c.fresh) {
        c.x = tx;
        c.z = tz;
        c.yaw = tyaw;
        c.fresh = false;
      } else {
        c.x += (tx - c.x) * kPos;
        c.z += (tz - c.z) * kPos;
        let dy = tyaw - c.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        c.yaw += dy * kYaw;
      }
      const dist = Math.hypot(c.x - pp.x, c.z - pp.z);
      const cdist = Math.hypot(c.x - cam.x, c.z - cam.z);
      // hidden near the player AND near the camera (title screen / free camera), and in the far haze
      const s = dist < NEAR || cdist < NEAR || cdist > FAR ? 0 : 1;
      const [sw, sh, sl] = c.shape;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      D.rotation.set(0, c.yaw, 0);
      D.position.set(c.x, 0, c.z);
      D.scale.set(sw * s, sh * s, sl * s);
      D.updateMatrix();
      this.mesh.setMatrixAt(k, D.matrix);
      const half = 2.17 * sl;
      D.scale.set(sw * s, s, s);
      D.position.set(c.x - fx * half, 0.75 * sh, c.z - fz * half);
      D.updateMatrix();
      this.tails.setMatrixAt(k, D.matrix);
      D.position.set(c.x + fx * half, 0.62 * sh, c.z + fz * half);
      D.updateMatrix();
      this.heads.setMatrixAt(k, D.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tails.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    // brake lights glow brighter at night
    this.tailMat.color.setRGB(0.5 + 1.6 * night, 0.03 + 0.04 * night, 0.03 + 0.03 * night);
    this.headMat.color.setRGB(0.4 + 1.2 * night, 0.4 + 1.1 * night, 0.38 + 0.9 * night);
  }
}
