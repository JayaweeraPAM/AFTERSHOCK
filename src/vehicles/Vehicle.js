import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { clamp, damp, lerp } from '../utils/math.js';
import { VehicleModel, VEHICLE_TYPES, BODY_BOTTOM, randomUnderglow } from './VehicleModel.js';
import { TankModel } from './tank/TankModel.js';
import { RELOAD_TIME } from './tank/TankGun.js';

// Sign conventions (verified in-game): +engine drives toward local +z, +steer turns left.
const ENGINE_SIGN = -1;
const STEER_SIGN = 1;
const _up3 = new THREE.Vector3(0, 1, 0);
const ENGINE_SCALE = 2.2;

const _q = new CANNON.Quaternion();
const _v = new CANNON.Vec3();
const _fwd = new CANNON.Vec3(0, 0, 1);
const _tv = new THREE.Vector3();
const _wq = new CANNON.Quaternion();
const _up = new CANNON.Vec3(0, 1, 0);
const _inv = new THREE.Quaternion();
const _lv = new THREE.Vector3();
const REAR_WHEELS = [2, 3];

// Visual suspension tuning (body pitch/roll from accelerations). Tuning knobs:
//   pitch/roll: radians per m/s² · max: clamp (rad) · stiffness/damping: spring response
export const SUSP = { pitch: 0.0055, roll: 0.0075, max: 0.075, stiffness: 140, damping: 14 };

let nextId = 1;

// Drivable car: cannon-es RaycastVehicle + procedural model, with damage/fire/explosion state.
export class Vehicle {
  constructor(game, typeName = 'sedan', color = 0xb02a2a, livery = null) {
    this.livery = livery;
    this.id = nextId++;
    this.game = game;
    if (livery === 'police' && VEHICLE_TYPES.police) typeName = 'police'; // real police cruiser model
    if (!VEHICLE_TYPES[typeName]) typeName = 'sedan';
    this.type = typeName;
    const spec = (this.spec = VEHICLE_TYPES[typeName]);
    this.model = spec.tank ? new TankModel(spec, color) : new VehicleModel(spec, color, livery);
    game.scene.add(this.model.group);

    const [w, h, l] = spec.size;
    const ch = spec.cabin[1];
    const body = new CANNON.Body({
      mass: spec.mass,
      collisionFilterGroup: GROUPS.VEHICLE,
      linearDamping: 0.03,
      angularDamping: 0.4,
    });
    const hy = (h + ch) / 2;
    body.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, hy, l / 2)), new CANNON.Vec3(0, BODY_BOTTOM + hy, 0));
    body.userData = { vehicle: this };
    this.body = body;

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody: body,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });
    const r = spec.radius;
    const connY = r - 0.35;
    const opts = {
      radius: r,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      suspensionStiffness: 40,
      suspensionRestLength: 0.3,
      dampingRelaxation: 2.6,
      dampingCompression: 4.4,
      maxSuspensionForce: 1e6,
      maxSuspensionTravel: 0.3,
      frictionSlip: 2.4,
      rollInfluence: 0.05,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
      chassisConnectionPointLocal: new CANNON.Vec3(),
      ...(spec.wheelOpts || {}),
    };
    const wb = spec.wheelBase;
    const tr = spec.track;
    // 0 FL, 1 FR, 2 RL, 3 RR  (left = +x)
    for (const [x, z] of [[tr, wb], [-tr, wb], [tr, -wb], [-tr, -wb]]) {
      opts.chassisConnectionPointLocal = new CANNON.Vec3(x, connY, z);
      vehicle.addWheel({ ...opts });
    }
    this.raycast = vehicle;
    this.inWorld = false;

    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.steer = 0;
    this.health = 100;
    this.state = 'ok'; // ok | burning | wrecked
    this.burnTimer = 0;
    this.driver = null; // 'player' | 'ai' | null
    this.ai = null;
    this.lastHitTime = 0;
    this._impactPeak = 0;
    this._impactTime = 0;
    this.wreckTime = 0;
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.forward = new THREE.Vector3(0, 0, 1);

    body.addEventListener('collide', (e) => this._onCollide(e));

    // tanks: turret / gun state (hull-relative yaw, elevation), reload, skid-steer yaw controller
    if (spec.tank) {
      const t = spec.tank;
      this.turret = { yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0, reload: 0, recoil: 0 };
      this._yawTarget = 0;
      // runs every physics sub-step: tracks turn the hull at a commanded yaw rate (neutral steer)
      const up = new CANNON.Vec3();
      this._preStep = () => {
        const b = this.body;
        const w = b.angularVelocity;
        // low centre of mass: strong righting torque once tilted past ~15 degrees (never balances on its tail)
        b.quaternion.vmult(_up, up);
        if (up.y < 0.97) {
          const k = (0.97 - up.y) * 9;
          w.x += -up.z * k * (1 / 60) * 6;
          w.z += up.x * k * (1 / 60) * 6;
        }
        if (!this.raycast.numWheelsOnGround) return;
        w.y += (this._yawTarget - w.y) * t.yawResponse;
      };
    }
  }

  // Tank: aim the turret/gun at a world point (gun pivot -> target), clamped to the elevation limits.
  aimAt(point) {
    const t = this.spec.tank;
    const piv = this.model.gunPivotWorld(_tv);
    _lv.subVectors(point, piv).applyQuaternion(_inv.copy(this.quaternion).invert());
    this.turret.targetYaw = Math.atan2(_lv.x, _lv.z);
    this.turret.targetPitch = clamp(Math.atan2(_lv.y, Math.hypot(_lv.x, _lv.z)), t.minElev, t.maxElev);
  }

  // Tank: try to fire the main gun. Returns true if a round left the barrel.
  fireMainGun() {
    const tr = this.turret;
    if (!tr || tr.reload > 0 || this.state === 'wrecked') return false;
    tr.reload = RELOAD_TIME;
    tr.recoil = 1;
    const muzzle = this.model.muzzleWorld(new THREE.Vector3(), new THREE.Vector3());
    const [pos, dir] = muzzle;
    this.game.tankGun.spawn(pos, dir, this);
    // recoil: push the hull back along the gun line, slightly above the centre of mass (rocks it)
    const k = this.spec.tank.recoilImpulse;
    _v.set(-dir.x * k, -dir.y * k * 0.3, -dir.z * k);
    this.body.applyImpulse(_v, new CANNON.Vec3(this.body.position.x, this.body.position.y + 1.2, this.body.position.z));
    this.game.events.emit('tankFire', { vehicle: this, pos, dir });
    return true;
  }

  addToWorld() {
    if (this.inWorld) return;
    this.raycast.addToWorld(this.game.physics.world);
    if (this._preStep) this.game.physics.world.addEventListener('preStep', this._preStep);
    this.inWorld = true;
  }

  removeFromWorld() {
    if (!this.inWorld) return;
    this.raycast.removeFromWorld(this.game.physics.world);
    if (this._preStep) this.game.physics.world.removeEventListener('preStep', this._preStep);
    this.inWorld = false;
  }

  // Reset to a fresh car at position/heading (yaw around +y; yaw 0 faces +z).
  place(pos, yaw, color) {
    const b = this.body;
    b.position.set(pos.x, pos.y + 0.75, pos.z);
    b.quaternion.setFromEuler(0, yaw, 0);
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.previousPosition.copy(b.position);
    b.interpolatedPosition.copy(b.position);
    b.previousQuaternion.copy(b.quaternion);
    b.interpolatedQuaternion.copy(b.quaternion);
    this.health = 100;
    this.state = 'ok';
    this.burnTimer = 0;
    this.steer = 0;
    this._prevLV = null; // reset suspension state after teleports
    this._susp = null;
    this._ax = this._az = 0;
    this.controls.throttle = this.controls.brake = this.controls.steer = 0;
    this.controls.handbrake = false;
    if (color !== undefined) {
      this.model.setColor(color);
      // police/mission cars keep plain looks; some street cars get neon underglow
      this.model.setUnderglow(this.livery || this.homeRole === 'mission' ? null : randomUnderglow(this.type));
    }
    this.model.setDamageLook(1, false);
    this.model.group.visible = true;
    this.addToWorld();
    this.sync();
  }

  get speed() {
    const b = this.body;
    b.quaternion.vmult(_fwd, _v);
    return b.velocity.dot(_v);
  }

  get drivable() {
    return this.state !== 'wrecked';
  }

  isFlipped() {
    this.body.quaternion.vmult(_up, _v);
    return _v.y < 0.3;
  }

  flipUpright() {
    const b = this.body;
    const yaw = Math.atan2(this.forward.x, this.forward.z);
    b.quaternion.setFromEuler(0, yaw, 0);
    b.position.y += 1.2;
    b.angularVelocity.setZero();
    b.velocity.setZero();
  }

  damage(amount, source = null) {
    if (this.state === 'wrecked') return;
    this.health -= amount;
    this.lastHitTime = performance.now();
    if (this.health <= 0 && this.state === 'ok') {
      this.state = 'burning';
      this.burnTimer = 4 + Math.random() * 2;
    }
    this.model.setDamageLook(clamp(this.health / 100, 0, 1), false);
    this.game.events?.emit('vehicleDamaged', { vehicle: this, amount, source });
  }

  explode() {
    if (this.state === 'wrecked') return;
    this.state = 'wrecked';
    this.health = 0;
    this.wreckTime = 0;
    this.model.setDamageLook(0, true);
    this.model.driver.visible = false;
    const p = this.position;
    this.game.explosion(p, this, 1);
    this.body.applyImpulse(new CANNON.Vec3((Math.random() - 0.5) * 3000, this.spec.mass * 7, (Math.random() - 0.5) * 3000));
    this.body.angularVelocity.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 3 - 1.5);
  }

  _onCollide(e) {
    const impact = Math.abs(e.contact.getImpactVelocityAlongNormal());
    const other = e.body === this.body ? e.target : e.body;
    if (other?.collisionFilterGroup !== GROUPS.PLAYER) {
      const now = performance.now();
      this.contactTime = now; // drives the scrape loop while grinding along something
      // soft bumps (below the damage threshold) still make a sound, throttled
      if (impact > 2.5 && impact < 6 && now - (this._bumpTime || 0) > 150) {
        this._bumpTime = now;
        this.game.events?.emit('vehicleBump', { vehicle: this, impact });
      }
    }
    if (impact < 6) return;
    // don't take damage when gently bumping the player character
    if (other?.collisionFilterGroup === GROUPS.PLAYER) return;
    // one crash produces many contact events: within a short window only the
    // strongest impact counts
    const now = performance.now();
    if (now - this._impactTime > 400) this._impactPeak = 0;
    if (impact <= this._impactPeak) return;
    // police cars have reinforced bodies (they ram for a living)
    const k = this.homeRole === 'police' ? 2.2 : 4.5;
    const dmg = (impact - 6) * k - Math.max(0, (this._impactPeak - 6) * k);
    this._impactPeak = impact;
    this._impactTime = now;
    this.damage(dmg, other?.userData?.vehicle?.driver === 'player' ? 'player' : null);
    if (impact > 9) {
      const ri = e.contact.bi === this.body ? e.contact.ri : e.contact.rj;
      _tv.set(ri.x, ri.y, ri.z).applyQuaternion(this.quaternion).add(this.position);
      this.game.effects.sparks(_tv, { x: 0, y: 1, z: 0 }, 8);
    }
  }

  applyControls(dt) {
    if (this.spec.tank) return this._applyTankControls(dt);
    const v = this.raycast;
    const c = this.controls;
    const spec = this.spec;
    const speed = this.speed;
    const absSpeed = Math.abs(speed);
    const dead = this.state === 'wrecked';

    const maxSteer = lerp(0.6, 0.16, clamp(absSpeed / 35, 0, 1));
    this.steer += ((dead ? 0 : c.steer) * maxSteer - this.steer) * damp(7, dt);
    v.setSteeringValue(STEER_SIGN * this.steer, 0);
    v.setSteeringValue(STEER_SIGN * this.steer, 1);

    let engine = dead ? 0 : c.throttle * spec.engine * ENGINE_SCALE;
    if (c.throttle > 0 && speed > spec.maxSpeed) engine = 0;
    if (c.throttle < 0 && speed < -12) engine = 0;
    if (this.state === 'burning') engine *= 0.5;
    v.applyEngineForce(ENGINE_SIGN * engine, 2);
    v.applyEngineForce(ENGINE_SIGN * engine, 3);

    const brakeBase = (spec.mass / 30) * (spec.brake ?? 1);
    let brake = (dead ? 1 : c.brake) * brakeBase;
    // gentle rolling resistance when coasting
    if (!dead && c.throttle === 0 && c.brake === 0) brake = brakeBase * 0.04;
    for (let i = 0; i < 4; i++) v.setBrake(brake, i);
    const hb = c.handbrake && !dead;
    if (hb) {
      v.setBrake(brakeBase * 1.4, 2);
      v.setBrake(brakeBase * 1.4, 3);
    }
    // per-vehicle tyre grip (front), rear slightly looser; handbrake breaks the rear loose
    const grip = spec.grip ?? 2.6;
    const rearGrip = hb ? grip * 0.52 : grip * 0.885;
    v.wheelInfos[2].frictionSlip = v.wheelInfos[3].frictionSlip = rearGrip;
    v.wheelInfos[0].frictionSlip = v.wheelInfos[1].frictionSlip = grip;
  }

  // Tracks: all wheels driven, no wheel steering; turning = commanded hull yaw rate (pivot at rest,
  // wider arcs at speed). Turret and gun traverse toward their targets at realistic rates.
  _applyTankControls(dt) {
    const v = this.raycast;
    const c = this.controls;
    const spec = this.spec;
    const t = spec.tank;
    const speed = this.speed;
    const dead = this.state === 'wrecked';
    const sp = clamp(Math.abs(speed) / spec.maxSpeed, 0, 1);
    this.steer += ((dead ? 0 : c.steer) - this.steer) * damp(5, dt);
    this._yawTarget = this.steer * lerp(t.pivotRate, t.pivotRate * 0.55, sp) * (speed < -1 && c.throttle < 0 ? -1 : 1);
    let engine = dead ? 0 : c.throttle * spec.engine * ENGINE_SCALE;
    if (c.throttle > 0 && speed > spec.maxSpeed) engine = 0;
    if (c.throttle < 0 && speed < -t.maxReverse) engine = 0;
    if (this.state === 'burning') engine *= 0.4;
    // turning on the spot drives both tracks a little (keeps the hull from stalling against friction)
    for (let i = 0; i < 4; i++) {
      v.setSteeringValue(0, i);
      v.applyEngineForce((ENGINE_SIGN * engine) / 2, i);
    }
    const brakeBase = (spec.mass / 30) * (spec.brake ?? 1);
    let brake = (dead ? 1 : c.brake) * brakeBase;
    if (!dead && c.throttle === 0 && c.brake === 0) brake = brakeBase * (Math.abs(c.steer) > 0.1 ? 0.05 : 0.35); // tracks stop quickly
    for (let i = 0; i < 4; i++) {
      v.setBrake(brake, i);
      v.wheelInfos[i].frictionSlip = spec.grip;
    }

    // turret traverse / gun elevation (rate limited), reload, barrel recoil recovery
    const tr = this.turret;
    if (!dead) {
      let dy = tr.targetYaw - tr.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      tr.yaw += clamp(dy, -t.traverseRate * dt, t.traverseRate * dt);
      tr.yaw = Math.atan2(Math.sin(tr.yaw), Math.cos(tr.yaw));
      tr.pitch += clamp(tr.targetPitch - tr.pitch, -t.elevRate * dt, t.elevRate * dt);
    }
    tr.reload = Math.max(0, tr.reload - dt);
    tr.recoil = Math.max(0, tr.recoil - dt * 1.6);
  }

  update(dt) {
    const fx = this.game.effects;
    if (this.state === 'ok' && this.health < 45 && Math.random() < dt * (this.health < 20 ? 25 : 10)) {
      _tv.set(0, this.spec.tank ? 1.4 : 0.4, this.spec.size[2] * (this.spec.tank ? -0.36 : 0.38)).applyQuaternion(this.quaternion).add(this.position);
      fx.damageSmoke(_tv, this.health < 20);
    }
    if (this.state === 'burning') {
      this.burnTimer -= dt;
      _tv.set(0, 0.5, this.spec.size[2] * 0.35).applyQuaternion(this.quaternion).add(this.position);
      for (let i = 0; i < 3; i++) fx.flame(_tv);
      if (Math.random() < dt * 20) fx.damageSmoke(_tv, true);
      if (this.burnTimer <= 0) this.explode();
    }
    if (this.state === 'wrecked') {
      this.wreckTime += dt;
      if (this.wreckTime < 12 && Math.random() < dt * 12) {
        fx.damageSmoke(this.position, true);
      }
    }
  }

  // Copy interpolated physics pose to the model, plus visual "juice":
  // body squat/dive/lean, brake & reverse lights, tire smoke and skid marks.
  sync(dt = 1 / 60) {
    const b = this.body;
    const p = b.interpolatedPosition;
    const q = b.interpolatedQuaternion;
    this.position.set(p.x, p.y, p.z);
    this.quaternion.set(q.x, q.y, q.z, q.w);
    this.forward.set(0, 0, 1).applyQuaternion(this.quaternion);
    const model = this.model;
    const g = model.group;
    g.position.copy(this.position);
    g.quaternion.copy(this.quaternion);

    // wheels: convert world transforms into chassis-local space (no per-frame allocations)
    b.quaternion.inverse(_q);
    for (let i = 0; i < 4; i++) {
      this.raycast.updateWheelTransform(i);
      const t = this.raycast.wheelInfos[i].worldTransform;
      t.position.vsub(b.position, _v);
      _q.vmult(_v, _v);
      _q.mult(t.quaternion, _wq);
      const w = model.wheels[i];
      w.position.set(_v.x, _v.y, _v.z);
      w.quaternion.set(_wq.x, _wq.y, _wq.z, _wq.w);
      // brake calipers: follow suspension + steering, but don't spin
      const hub = model.hubs?.[i];
      if (hub) {
        hub.position.copy(w.position);
        hub.quaternion.setFromAxisAngle(_up3, this.raycast.wheelInfos[i].steering);
      }
    }
    model.updateLOD?.(VehicleModel.camera?.position);
    if (this.spec.tank) {
      model.setTurret(this.turret.yaw, this.turret.pitch, this.turret.recoil);
      // track surface speed per side: hull speed +- yaw rate * half track width (left = +x)
      const wy = b.angularVelocity.y;
      const half = this.spec.track;
      const sp = this.speed;
      model.driveTracks((sp - wy * half) * dt, (sp + wy * half) * dt);
    }
    // drivers are real characters now (player: CharacterModel, NPCs: CrowdRenderer); the marker
    // only provides the seat position
    model.driver.visible = false;

    // --- local-frame velocity & acceleration
    _inv.copy(this.quaternion).invert();
    _lv.set(b.velocity.x, b.velocity.y, b.velocity.z).applyQuaternion(_inv);
    if (!this._prevLV) this._prevLV = _lv.clone();
    const k = Math.min(1, dt * 10);
    const ax = ((_lv.x - this._prevLV.x) / Math.max(dt, 1e-3)) || 0; // + = accelerating to the left
    const az = ((_lv.z - this._prevLV.z) / Math.max(dt, 1e-3)) || 0; // + = speeding up
    this._prevLV.copy(_lv);
    this._ax = (this._ax || 0) + (ax - (this._ax || 0)) * k;
    this._az = (this._az || 0) + (az - (this._az || 0)) * k;

    // --- sprung body: squat on throttle, dive on braking, lean out of turns (spring-damper)
    const pitchT = clamp(-this._az * SUSP.pitch, -SUSP.max, SUSP.max);
    const rollT = clamp(this._ax * SUSP.roll, -SUSP.max, SUSP.max);
    const s = (this._susp ||= { p: 0, pv: 0, r: 0, rv: 0 });
    s.pv += ((pitchT - s.p) * SUSP.stiffness - s.pv * SUSP.damping) * dt;
    s.rv += ((rollT - s.r) * SUSP.stiffness - s.rv * SUSP.damping) * dt;
    s.p += s.pv * dt;
    s.r += s.rv * dt;
    model.body.rotation.set(s.p, 0, s.r);

    // --- lights
    const c = this.controls;
    const speed = _lv.z;
    if (this.state === 'wrecked') {
      model.tailMat.emissiveIntensity = 0;
      model.reverseMat.emissiveIntensity = 0;
    } else {
      const braking = (c.brake > 0.1 && Math.abs(speed) > 0.3) || c.handbrake || (c.throttle < 0 && speed > 0.5);
      model.setLights(braking, speed < -0.4 && c.throttle < 0, dt);
    }

    // --- tire smoke + skid marks when sliding or doing a burnout
    const slip = Math.abs(_lv.x);
    const burnout = c.throttle > 0.8 && Math.abs(speed) < 6 && Math.abs(this._az) > 2;
    const sliding = !this.spec.tank && this.inWorld && this.state !== 'wrecked' && ((slip > 3.8 && Math.abs(speed) > 5) || burnout || (c.handbrake && Math.abs(speed) > 6));
    const fx = this.game.effects;
    const skids = this.game.skidMarks;
    for (const i of REAR_WHEELS) {
      const w = model.wheels[i];
      _tv.copy(w.position).applyQuaternion(this.quaternion).add(this.position);
      _tv.y -= this.spec.radius - 0.02;
      if (sliding) {
        if (Math.random() < dt * (burnout ? 45 : 25)) fx.tireSmoke(_tv, b.velocity);
        skids?.add(this.id * 4 + i, _tv, Math.min(1, slip / 10 + (burnout ? 0.6 : 0.3)));
      } else skids?.lift(this.id * 4 + i);
    }
    this.sliding = sliding;
  }
}
