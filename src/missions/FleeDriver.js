import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { clamp } from '../utils/math.js';

const _to = new THREE.Vector3();
const _left = new THREE.Vector3();

// Getaway driver: picks far-away destinations (away from the player) and races there along the grid.
export class FleeDriver {
  constructor(game, vehicle) {
    this.game = game;
    this.v = vehicle;
    this.route = [];
    this.stuck = 0;
    this.reverse = 0;
    this.topSpeed = 30;
  }

  _newDestination() {
    const net = this.game.network;
    const pp = this.game.player.position;
    const pos = this.v.position;
    let best = null;
    let bestScore = -Infinity;
    for (let k = 0; k < 12; k++) {
      const i = Math.floor(Math.random() * net.n);
      const j = Math.floor(Math.random() * net.n);
      const p = new THREE.Vector3(net.c[i], 0, net.c[j]);
      const dSelf = p.distanceTo(pos);
      if (dSelf < CITY.cell * 2) continue;
      // far from the player, and not straight through them
      const score = p.distanceTo(pp) - dSelf * 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    this.route = net.planRoute(pos, this.v.forward, best || new THREE.Vector3(0, 0, 0));
  }

  update(dt) {
    const v = this.v;
    const c = v.controls;
    const pos = v.position;
    const speed = v.speed;
    while (this.route.length && Math.hypot(this.route[0].x - pos.x, this.route[0].z - pos.z) < 9) this.route.shift();
    if (!this.route.length) this._newDestination();
    const aim = this.route[0];

    // panic when the player is close: drive faster
    const dp = pos.distanceTo(this.game.player.position);
    let maxSpeed = dp < 40 ? this.topSpeed + 6 : this.topSpeed;
    const d0 = Math.hypot(aim.x - pos.x, aim.z - pos.z);
    if (this.route.length > 1 && d0 < 30) maxSpeed = Math.min(maxSpeed, 12 + d0 * 0.45);

    _to.set(aim.x - pos.x, 0, aim.z - pos.z);
    _left.set(1, 0, 0).applyQuaternion(v.quaternion);
    const angle = Math.atan2(_to.dot(_left), _to.dot(v.forward));

    if (this.reverse > 0) {
      this.reverse -= dt;
      c.throttle = -0.8;
      c.brake = 0;
      c.steer = -Math.sign(angle);
      c.handbrake = false;
      return;
    }
    c.steer = clamp(angle / 0.45, -1, 1);
    const sharp = Math.abs(angle) > 0.9;
    c.handbrake = sharp && speed > 10;
    const want = sharp ? Math.min(maxSpeed, 9) : maxSpeed;
    if (speed < want - 1) {
      c.throttle = 1;
      c.brake = 0;
    } else if (speed > want + 2) {
      c.throttle = 0;
      c.brake = clamp((speed - want) * 0.15, 0.2, 1);
    } else {
      c.throttle = 0.3;
      c.brake = 0;
    }
    if (c.throttle > 0.5 && Math.abs(speed) < 1) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.stuck > 1.5) {
      this.stuck = 0;
      this.reverse = 1.2;
      if (v.isFlipped()) v.flipUpright();
      this.route = [];
    }
  }
}
