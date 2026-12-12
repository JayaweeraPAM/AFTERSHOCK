import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { damp, angleDelta } from '../utils/math.js';
import { CharacterModel } from '../characters/CharacterModel.js';
import { validLook } from '../characters/CharacterLibrary.js';

const WALK_SPEED = 4.5;
const SPRINT_SPEED = 9;
const JUMP_VELOCITY = 7.5;

// On-foot player: cannon-es capsule (two spheres), origin at the feet.
export class Player {
  constructor(scene, physics, input, spawn, events) {
    this.physics = physics;
    this.input = input;
    this.events = events;
    this.look = validLook(localStorage.getItem('streetline.look'));
    this.model = new CharacterModel(this.look);
    scene.add(this.model.group);

    const body = new CANNON.Body({
      mass: 70,
      fixedRotation: true,
      material: physics.materials.player,
      collisionFilterGroup: GROUPS.PLAYER,
      linearDamping: 0,
    });
    body.addShape(new CANNON.Sphere(0.4), new CANNON.Vec3(0, 0.4, 0));
    body.addShape(new CANNON.Sphere(0.4), new CANNON.Vec3(0, 1.3, 0));
    body.position.set(spawn.x, spawn.y, spawn.z);
    body.userData = { player: this };
    physics.world.addBody(body);
    this.body = body;
    body.addEventListener('collide', (e) => this._onCollide(e));

    this.position = new THREE.Vector3().copy(spawn);
    this.facing = 0;
    this.vehicle = null;
    this.grounded = false;
    this.jumpCooldown = 0;
    this._move = new THREE.Vector3();

    this.health = 100;
    this.maxHealth = 100;
    this.armor = 0;
    this.dead = false;
    this.deathFall = 0;
    this.hurtTimer = 0; // brief invulnerability after car hits
    this.aiming = false; // set by Weapons each frame
    this.aimPitch = 0;
    this.weaponName = null;
    this.punchT = 0;
  }

  get inVehicle() {
    return !!this.vehicle;
  }

  get alive() {
    return !this.dead;
  }

  // prescaled: already reduced by the multiplayer server (hero damage rules)
  damage(amount, source = null, prescaled = false) {
    if (this.dead || amount <= 0) return;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, amount * 0.7);
      this.armor -= absorbed;
      amount -= absorbed;
    }
    if (this.hero?.active && !prescaled) amount *= this.hero.damageScale; // superheroes shrug off most harm
    this.health -= amount;
    this.events?.emit('playerDamaged', { amount, source });
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.deathFall = 0;
      if (this.vehicle) this.exitVehicle();
      this.events?.emit('playerDied', { source });
    }
  }

  heal(amount) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  revive(pos, yaw = 0) {
    this.dead = false;
    this.health = this.maxHealth;
    this.deathFall = 0;
    if (this.vehicle) this.exitVehicle();
    this.teleport(pos);
    this.facing = yaw;
  }

  _onCollide(e) {
    if (this.vehicle || this.dead) return;
    const other = e.body;
    const v = other?.userData?.vehicle;
    if (!v) return;
    const impact = Math.abs(e.contact.getImpactVelocityAlongNormal());
    if (impact < 5 || this.hurtTimer > 0) return;
    this.hurtTimer = 0.8;
    this.damage((impact - 4) * 4, v.driver === 'player' ? 'self' : v);
  }

  enterVehicle(v) {
    const wasAI = v.driver === 'ai' || v.driver === 'police' || v.homeRole === 'police';
    this.vehicle = v;
    v.driver = 'player';
    this.model.enterVehicle(v.model); // climbs in and sits at the wheel
    this.physics.world.removeBody(this.body);
    return wasAI;
  }

  exitVehicle() {
    const v = this.vehicle;
    if (!v) return;
    // try driver side (+x local) then passenger side, then roof
    const sides = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0)];
    let exit = null;
    for (const s of sides) {
      s.applyQuaternion(v.quaternion);
      s.y = 0;
      s.normalize();
      const p = v.position.clone().addScaledVector(s, v.spec.size[0] / 2 + 0.8);
      const from = v.position.clone();
      from.y += 0.3;
      const to = p.clone();
      to.y = from.y;
      if (!this.physics.raycast(from, to)) {
        exit = p;
        break;
      }
    }
    if (!exit) exit = v.position.clone().add(new THREE.Vector3(0, 2, 0));
    exit.y = Math.max(exit.y - 0.5, 0.2);
    v.driver = null;
    v.controls.throttle = 0;
    v.controls.handbrake = false;
    this.vehicle = null;
    this.physics.world.addBody(this.body);
    this.teleport(exit);
    this.facing = Math.atan2(v.forward.x, v.forward.z);
    this.model.exitVehicle();
    this.model.group.position.copy(this.position);
    this.model.group.rotation.set(0, this.facing, 0);
  }

  // Player driving input -> vehicle controls.
  updateDriving() {
    const v = this.vehicle;
    const input = this.input;
    const c = v.controls;
    const speed = v.speed;
    if (v.spec.tank) return this._updateTankDriving(v, input, c, speed);
    const fwd = input.isDown('KeyW') || input.isDown('ArrowUp');
    const back = input.isDown('KeyS') || input.isDown('ArrowDown');
    c.throttle = 0;
    c.brake = 0;
    if (fwd) {
      if (speed < -1) c.brake = 1;
      else c.throttle = 1;
    }
    if (back) {
      if (speed > 1) c.brake = 1;
      else c.throttle = -0.7;
    }
    c.steer = input.axis('KeyD', 'KeyA') + input.axis('ArrowRight', 'ArrowLeft');
    // phone controller: analog wheel + pedals
    const an = input.analog;
    if (an) {
      if (Math.abs(an.steer) > 0.02) c.steer = an.steer;
      if (an.gas) {
        if (speed < -1) c.brake = 1;
        else c.throttle = an.gas;
      }
      if (an.brake) {
        if (speed > 1) c.brake = an.brake;
        else c.throttle = -0.7 * an.brake;
      }
    }
    c.steer = Math.max(-1, Math.min(1, c.steer));
    c.handbrake = input.isDown('Space');
    if (input.wasPressed('KeyR') && (v.isFlipped() || Math.abs(speed) < 2)) v.flipUpright();
    this.model.setSteer(c.steer);
    this.model.applyPose();
  }

  // Tank: W/S throttle, A/D turn the hull (tracks); phone: left stick. Turret aim + fire: Game.
  _updateTankDriving(v, input, c, speed) {
    let thr = input.axis('KeyS', 'KeyW') + input.axis('ArrowDown', 'ArrowUp');
    let steer = input.axis('KeyD', 'KeyA') + input.axis('ArrowRight', 'ArrowLeft');
    const an = input.analog;
    if (an && (Math.abs(an.mx) > 0.08 || Math.abs(an.my) > 0.08)) {
      thr = an.my;
      steer = -an.mx;
    }
    thr = Math.max(-1, Math.min(1, thr));
    c.brake = 0;
    c.throttle = 0;
    if (thr > 0.05) {
      if (speed < -1) c.brake = thr;
      else c.throttle = thr;
    } else if (thr < -0.05) {
      if (speed > 1) c.brake = -thr;
      else c.throttle = thr * 0.6;
    }
    c.steer = Math.max(-1, Math.min(1, steer));
    c.handbrake = false;
    if (input.wasPressed('KeyR') && (v.isFlipped() || Math.abs(speed) < 2)) v.flipUpright();
    this.model.setSteer(0);
    this.model.applyPose();
  }

  // Switch character appearance (saved locally, synced to other players by Multiplayer).
  setLook(id) {
    this.look = validLook(id);
    // hero costumes are worn on top of the chosen character: remember only the civilian look
    if (!this.look.startsWith('hero_')) localStorage.setItem('streetline.look', this.look);
    this.model.setLook(this.look);
  }

  get civilianLook() {
    return validLook(localStorage.getItem('streetline.look'));
  }

  teleport(p) {
    this.body.position.set(p.x, p.y, p.z);
    this.body.previousPosition.set(p.x, p.y, p.z);
    this.body.interpolatedPosition.set(p.x, p.y, p.z);
    this.body.velocity.set(0, 0, 0);
  }

  _checkGround() {
    const p = this.body.position;
    const hit = this.physics.raycast(
      { x: p.x, y: p.y + 0.3, z: p.z },
      { x: p.x, y: p.y - 0.2, z: p.z },
      GROUPS.STATIC | GROUPS.VEHICLE,
    );
    return !!hit && this.body.velocity.y < 3;
  }

  // cameraYaw: camera orbit yaw (camera looks along (-sin, -cos)).
  update(dt, cameraYaw) {
    const input = this.input;
    this.grounded = this._checkGround();
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    const v = this.body.velocity;

    if (this.dead) {
      const k = damp(this.grounded ? 10 : 1, dt);
      v.x -= v.x * k;
      v.z -= v.z * k;
      this.deathFall = Math.min(Math.PI / 2, this.deathFall + dt * 4);
      this.model.deadPose();
      this.model.applyPose();
      return;
    }

    if (this.arrested) {
      // hands up while being cuffed
      v.x = v.z = 0;
      this.model.animate(dt, 0, true);
      this.model.handsUp();
      this.model.applyPose();
      return;
    }

    if (this.hero?.id) return this.hero.update(dt, cameraYaw);

    let f = input.axis('KeyS', 'KeyW');
    let r = input.axis('KeyA', 'KeyD');
    // phone controller joystick
    if (input.analog && Math.hypot(input.analog.mx, input.analog.my) > 0.12) {
      f = input.analog.my;
      r = input.analog.mx;
    }
    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    const move = this._move.set(-sin * f + cos * r, 0, -cos * f - sin * r);
    const moving = move.lengthSq() > 0.0001;
    if (move.lengthSq() > 1) move.normalize(); // keyboard diagonals; analog sticks keep partial speed

    const sprint = (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) && !this.aiming;
    const speed = sprint ? SPRINT_SPEED : this.aiming ? WALK_SPEED * 0.8 : WALK_SPEED;
    const k = damp(this.grounded ? 14 : 2.5, dt);
    v.x += (move.x * speed - v.x) * k;
    v.z += (move.z * speed - v.z) * k;

    if (this.grounded && this.jumpCooldown === 0 && input.wasPressed('Space')) {
      v.y = JUMP_VELOCITY;
      this.jumpCooldown = 0.3;
      this.grounded = false;
    }

    if (this.aiming) {
      // face where the camera looks
      const target = Math.atan2(-sin, -cos);
      this.facing += angleDelta(this.facing, target) * damp(20, dt);
    } else if (moving) {
      const target = Math.atan2(move.x, move.z);
      this.facing += angleDelta(this.facing, target) * damp(12, dt);
    }

    const hSpeed = Math.hypot(v.x, v.z);
    this.hSpeed = hSpeed;
    this.model.animate(dt, hSpeed, this.grounded);
    // footstep each time a foot plants (half gait cycle), synced to the animation
    const step = Math.floor(this.model.phase / Math.PI);
    if (step !== this._lastStep) {
      this._lastStep = step;
      if (this.grounded && hSpeed > 0.6) this.events?.emit('footstep', { speed: hSpeed });
    }
    this.model.setWeapon(this.weaponName);
    if (this.aiming) this.model.aimPose(this.aimPitch, this.weaponName === 'smg');
    if (this.punchT > 0) {
      this.punchT = Math.max(0, this.punchT - dt * 4);
      this.model.punchPose(1 - this.punchT);
    }
    this.model.applyPose();
  }

  // Called after physics step; uses interpolated position for smooth rendering.
  sync() {
    if (this.vehicle) {
      this.position.copy(this.vehicle.position);
      this.body.position.set(this.position.x, this.position.y, this.position.z);
      return;
    }
    const p = this.body.interpolatedPosition;
    this.position.set(p.x, p.y, p.z);
    this.model.group.position.copy(this.position);
    this.model.group.rotation.set(-this.deathFall, this.facing, 0);
    if (this.hero?.id && !this.dead) this.hero.orientModel(this.model.group);
    // lying down: lift slightly so the body doesn't sink into the ground
    if (this.deathFall > 0) this.model.group.position.y += 0.12 * Math.sin(this.deathFall);
  }
}
