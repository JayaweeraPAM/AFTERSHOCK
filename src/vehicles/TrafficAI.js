import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { clamp } from '../utils/math.js';
import { DIRS, axisOf, LANE_INNER } from '../world/RoadNetwork.js';

const _to = new THREE.Vector3();
const _left = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

const distXZ = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Lane-following driver: pure pursuit on lane waypoints, obeys traffic lights,
// brakes for obstacles ahead, picks a random turn at each intersection.
export class TrafficDriver {
  constructor(manager, vehicle) {
    this.manager = manager;
    this.vehicle = vehicle;
    this.net = manager.network;
    this.path = [];
    this.plan = null;
    this.cruise = 11;
    this.stuck = 0;
    this.reverse = 0;
  }

  // Start on the segment leaving intersection (i,j) in direction dir, `along` meters from its center.
  start(i, j, dir, along) {
    this.off = LANE_INNER;
    this.cruise = 9 + Math.random() * 4;
    this.path = this.net.segmentPoints(i, j, dir, this.off, along + 4);
    const d = DIRS[dir];
    this.plan = { i: i + d.x, j: j + d.z, dir, committed: false, stop: this.path[this.path.length - 1].p };
    this.stuck = 0;
    this.reverse = 0;
  }

  _commit() {
    const plan = this.plan;
    const exits = this.net.exits(plan.i, plan.j, plan.dir);
    let out = plan.dir;
    if (exits.length) {
      const r = Math.random();
      out = exits.includes(plan.dir) && r < 0.55 ? plan.dir : exits[Math.floor(Math.random() * exits.length)];
    }
    this.path.push(...this.net.turnPoints(plan.i, plan.j, plan.dir, out, this.off));
    const seg = this.net.segmentPoints(plan.i, plan.j, out, this.off);
    this.path.push(...seg);
    const d = DIRS[out];
    this.plan = { i: plan.i + d.x, j: plan.j + d.z, dir: out, committed: false, stop: seg[seg.length - 1].p };
  }

  update(dt) {
    const v = this.vehicle;
    const c = v.controls;
    const pos = v.position;
    const speed = v.speed;
    const look = 4.5 + Math.abs(speed) * 0.35;

    while (this.path.length > 1 && distXZ(pos, this.path[0].p) < look) this.path.shift();
    if (!this.path.length || !this.plan) {
      this.manager.requestRecycle(v);
      return;
    }

    let target = this.cruise;
    const plan = this.plan;
    const dStop = distXZ(pos, plan.stop);
    if (!plan.committed) {
      const light = this.manager.lights.state(plan.i, plan.j, axisOf(plan.dir));
      const go = light === 'green' || (light === 'yellow' && dStop < 7);
      if (go && dStop < 25) this._commit();
      else if (!go) {
        target = Math.min(target, Math.max(0, dStop - 2.5) * 0.7);
        // stop exactly at the line: once close, hold
        if (dStop < 3) target = 0;
      }
    }
    for (let k = 0; k < Math.min(5, this.path.length); k++) {
      if (this.path[k].slow) {
        target = Math.min(target, 6);
        break;
      }
    }

    // obstacle ahead
    const fwd = v.forward;
    const half = v.spec.size[2] / 2;
    _a.copy(pos).addScaledVector(fwd, half + 0.3);
    _a.y = pos.y + 0.2;
    const range = 5 + Math.abs(speed) * 1.3;
    _b.copy(_a).addScaledVector(fwd, range);
    const hit = this.manager.game.physics.raycast(_a, _b, GROUPS.VEHICLE | GROUPS.PLAYER | GROUPS.NPC);
    if (hit) target = Math.min(target, Math.max(0, hit.distance - 3) * 0.8);
    const npcs = this.manager.game.npcs;
    if (npcs) {
      const pd = npcs.pedAhead(_a, fwd, range * 0.8);
      if (pd < Infinity) target = Math.min(target, Math.max(0, pd - 3) * 0.8);
    }

    // steering
    const wp = this.path[0].p;
    _to.set(wp.x - pos.x, 0, wp.z - pos.z);
    _left.set(1, 0, 0).applyQuaternion(v.quaternion);
    const angle = Math.atan2(_to.dot(_left), _to.dot(fwd));
    c.steer = clamp(angle / 0.5, -1, 1);
    c.handbrake = false;

    // speed control
    if (this.reverse > 0) {
      this.reverse -= dt;
      c.throttle = -0.6;
      c.brake = 0;
      c.steer = -c.steer;
      return;
    }
    const err = target - speed;
    if (target < 0.3 && Math.abs(speed) < 1.5) {
      c.throttle = 0;
      c.brake = 1;
    } else if (err > 0.4) {
      c.throttle = clamp(err * 0.35, 0.15, 1);
      c.brake = 0;
    } else if (err < -1) {
      c.throttle = 0;
      c.brake = clamp(-err * 0.3, 0.1, 1);
    } else {
      c.throttle = 0;
      c.brake = 0;
    }

    // stuck detection (wants to move but isn't, and not blocked by a car ahead)
    if (target > 2 && Math.abs(speed) < 0.4) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > 5) {
      this.stuck = 0;
      if (!this.manager.requestRecycle(v)) this.reverse = 1.5;
    }
  }
}
