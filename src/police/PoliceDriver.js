import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { clamp } from '../utils/math.js';

const _to = new THREE.Vector3();
const _left = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _aim = new THREE.Vector3();

// Police car driver: routes along the street grid toward the player (or their last known
// position), switches to direct pursuit/ramming with line of sight, and stops to deploy
// officers when the player is on foot nearby.
export class PoliceDriver {
  constructor(manager, vehicle) {
    this.m = manager;
    this.v = vehicle;
    this.game = manager.game;
    this.net = this.game.network;
    this.route = [];
    this.repath = 0;
    this.reverse = 0;
    this.stuck = 0;
    this.mode = 'route';
    this.losTimer = 0;
    this.hasLOS = false;
    this.deployed = false;
    this.crew = 2;
    this.shootCooldown = 2;
  }

  reset(crew) {
    this.route = [];
    this.repath = 0;
    this.reverse = 0;
    this.stuck = 0;
    this.deployed = false;
    this.crew = crew;
    this.shootCooldown = 2 + Math.random() * 2;
  }

  _plan(target) {
    this.route = this.net.planRoute(this.v.position, this.v.forward, target);
  }

  _checkLOS(targetPos) {
    _a.copy(this.v.position);
    _a.y += 1.2;
    _b.copy(targetPos);
    _b.y += 1.0;
    return !this.game.physics.raycast(_a, _b, GROUPS.STATIC);
  }

  update(dt) {
    const v = this.v;
    const c = v.controls;
    const game = this.game;
    const wanted = game.wanted;
    const player = game.player;
    const pos = v.position;
    const speed = v.speed;

    // leaving: wanted level dropped to 0
    if (wanted.level === 0) {
      c.throttle = 0.5;
      c.brake = 0;
      c.steer = 0;
      c.handbrake = false;
      if (Math.abs(speed) > 10) c.throttle = 0;
      return;
    }

    const targetPos = player.position;
    const dist = Math.hypot(targetPos.x - pos.x, targetPos.z - pos.z);
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.3;
      this.hasLOS = dist < 90 && this._checkLOS(targetPos);
    }
    if (this.hasLOS && dist < 70) wanted.reportSeen();
    const chaseTarget = this.hasLOS ? targetPos : wanted.lastKnown;

    // deploy officers when close to a player on foot
    if (!player.inVehicle && !player.dead && dist < 22 && this.hasLOS) {
      c.throttle = 0;
      c.steer = 0;
      c.handbrake = Math.abs(speed) > 6;
      c.brake = 1;
      if (!this.deployed && Math.abs(speed) < 4) {
        this.deployed = true;
        this.m.deployCrew(this);
      }
      return;
    }
    // crew re-boards if the player drives off
    if (this.deployed && player.inVehicle && dist > 40) this.m.recallCrew(this);

    // pick steering target
    this.repath -= dt;
    let aim;
    let maxSpeed = 40; // ~145 km/h: fast enough to catch most cars
    if (this.hasLOS && dist < 55) {
      this.mode = 'pursue';
      // lead the target (ram the player's car)
      const tv = player.vehicle ? player.vehicle.body.velocity : player.body.velocity;
      const lead = Math.min(1.2, dist / 25);
      aim = _aim.set(targetPos.x + tv.x * lead, 0, targetPos.z + tv.z * lead);
      if (!player.inVehicle) maxSpeed = Math.max(8, dist * 0.8);
    } else {
      this.mode = 'route';
      if (this.repath <= 0 || !this.route.length) {
        this.repath = 1.5;
        this._plan(chaseTarget);
      }
      while (this.route.length > 1 && Math.hypot(this.route[0].x - pos.x, this.route[0].z - pos.z) < 9) this.route.shift();
      aim = this.route[0];
      // slow for the corner at the next waypoint
      const d0 = Math.hypot(aim.x - pos.x, aim.z - pos.z);
      if (this.route.length > 1 && d0 < 28) maxSpeed = 11 + d0 * 0.4;
      if (this.route.length === 1 && wanted.evading && d0 < 10) maxSpeed = 3; // search the last known spot
    }

    // don't plough through people while the suspect is on foot (officers and bystanders)
    if (!player.inVehicle) {
      _a.copy(pos).addScaledVector(v.forward, v.spec.size[2] / 2);
      const pd = game.npcs.pedAhead(_a, v.forward, 6 + Math.abs(speed) * 0.9, 1.6);
      if (pd < Infinity) maxSpeed = Math.min(maxSpeed, Math.max(0, (pd - 2.5) * 0.9));
    }

    _to.set(aim.x - pos.x, 0, aim.z - pos.z);
    _left.set(1, 0, 0).applyQuaternion(v.quaternion);
    const fwd = v.forward;
    let angle = Math.atan2(_to.dot(_left), _to.dot(fwd));

    if (this.reverse > 0) {
      this.reverse -= dt;
      c.throttle = -0.8;
      c.brake = 0;
      c.steer = -Math.sign(angle);
      c.handbrake = false;
      return;
    }

    // target behind us: reverse-turn if slow, otherwise handbrake turn
    c.steer = clamp(angle / 0.45, -1, 1);
    const sharp = Math.abs(angle) > 0.9;
    c.handbrake = sharp && speed > 9;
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

    // stuck: wanted to go but isn't moving -> back up
    if (c.throttle > 0.5 && Math.abs(speed) < 1) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.stuck > 1.5) {
      this.stuck = 0;
      this.reverse = 1.3;
      if (v.isFlipped()) v.flipUpright();
    }

    // passenger shoots from the car at 3+ stars when the player is in sight
    this.shootCooldown -= dt;
    if (wanted.level >= 3 && this.hasLOS && dist < 45 && this.shootCooldown <= 0 && this.crew > 1) {
      this.shootCooldown = 0.9 + Math.random() * 0.8;
      _a.copy(pos);
      _a.y += 1.3;
      this.m.npcFire(_a, { accuracy: 0.22, damage: 7, shooter: v });
    }
  }
}
