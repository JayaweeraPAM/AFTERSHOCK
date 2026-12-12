import * as THREE from 'three';
import { GROUPS } from '../utils/constants.js';
import { angleDelta, damp, clamp } from '../utils/math.js';
import { LANE_INNER, DIRS } from '../world/RoadNetwork.js';
import { Vehicle } from '../vehicles/Vehicle.js';
import { setSirenPhase } from '../vehicles/VehicleModel.js';
import { PoliceDriver } from './PoliceDriver.js';

// Units per star level.
const LEVELS = [
  { cars: 0, vans: 0 },
  { cars: 1, vans: 0 },
  { cars: 2, vans: 0 },
  { cars: 3, vans: 0 },
  { cars: 3, vans: 1 },
  { cars: 4, vans: 2 },
];
const OFFICER = {
  cop: { speed: 5.4, range: 20, accuracy: 0.34, damage: 8, rate: [0.8, 1.4], burst: 1 },
  swat: { speed: 5.0, range: 27, accuracy: 0.42, damage: 9, rate: [1.0, 1.5], burst: 3 },
};

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _target = new THREE.Vector3();

// Spawns police cars / SWAT vans according to the wanted level, runs officers on foot,
// resolves police gunfire and arrests.
export class PoliceManager {
  constructor(game) {
    this.game = game;
    this.pool = [];
    this.sirenTime = 0;
    this.spawnTimer = 0;
    this.bustTimer = 0;
  }

  // all police vehicles currently in the world
  get cars() {
    return this.pool.filter((v) => v.inWorld);
  }

  _getVehicle(kind) {
    let v = this.pool.find((p) => p.kind === kind && !p.inWorld);
    if (!v) {
      const swat = kind === 'van';
      v = new Vehicle(this.game, swat ? 'van' : 'sedan', swat ? 0x1c2533 : 0x141619, swat ? 'swat' : 'police');
      // interceptor tune: stronger engine, higher top speed
      v.spec = { ...v.spec, engine: v.spec.engine * 1.35, maxSpeed: v.spec.maxSpeed + 6 };
      v.kind = kind;
      v.homeRole = 'police';
      v.ai = new PoliceDriver(this, v);
      v.officers = [];
      this.pool.push(v);
      this.game.vehicles.vehicles.push(v);
    }
    return v;
  }

  _spawn(kind) {
    const game = this.game;
    const spot = game.vehicles._findSpot(game.player.position, 75, 150, LANE_INNER, true);
    if (!spot) return false;
    const v = this._getVehicle(kind);
    const d = DIRS[spot.dir];
    v.place(spot.pos, Math.atan2(d.x, d.z), kind === 'van' ? 0x1c2533 : 0x141619);
    v.driver = 'police';
    v.leaveTime = 0;
    v.officers = [];
    v.ai.reset(kind === 'van' ? 4 : 2);
    return true;
  }

  _remove(v) {
    for (const o of v.officers) if (o.active && o.alive) this.game.npcs.deactivate(o);
    v.officers = [];
    v.removeFromWorld();
    v.model.group.visible = false;
    v.driver = null;
    if (this.game.player.vehicle === v) return; // never yank the player's ride
  }

  deployCrew(driver) {
    const v = driver.v;
    const role = v.kind === 'van' ? 'swat' : 'cop';
    _side.set(1, 0, 0).applyQuaternion(v.quaternion);
    for (let k = 0; k < driver.crew; k++) {
      const s = k % 2 ? -1 : 1;
      _v.copy(v.position).addScaledVector(_side, s * (v.spec.size[0] / 2 + 0.6)).addScaledVector(v.forward, (Math.floor(k / 2) - 0.3) * 1.4);
      _v.y = 0;
      const o = this.game.npcs.activateOfficer(_v, role);
      if (!o) break;
      o.pos.y = o.groundY();
      o.yaw = Math.atan2(v.forward.x, v.forward.z);
      o.car = v;
      v.officers.push(o);
    }
    driver.crew = 0;
  }

  recallCrew(driver) {
    const v = driver.v;
    let n = 0;
    for (const o of v.officers) {
      if (o.active && o.alive && o.pos.distanceTo(v.position) < 25) {
        this.game.npcs.deactivate(o);
        n++;
      }
    }
    v.officers = v.officers.filter((o) => o.active);
    driver.crew = n;
    driver.deployed = false;
  }

  // ---- officers on foot ---------------------------------------------------
  _losTo(from, to) {
    return !this.game.physics.raycast(from, to, GROUPS.STATIC);
  }

  _move(p, dirX, dirZ, step) {
    // slide along walls: try full step, then each axis
    _a.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
    for (const [mx, mz] of [[dirX, dirZ], [dirX, 0], [0, dirZ]]) {
      if (!mx && !mz) continue;
      _b.set(_a.x + mx * (step + 0.4), _a.y, _a.z + mz * (step + 0.4));
      if (!this.game.physics.raycast(_a, _b, GROUPS.STATIC)) {
        p.pos.x += mx * step;
        p.pos.z += mz * step;
        return true;
      }
    }
    return false;
  }

  updateOfficer(p, dt) {
    const game = this.game;
    const player = game.player;
    const wanted = game.wanted;
    const cfg = OFFICER[p.role];
    const tp = player.position;
    const dx = tp.x - p.pos.x;
    const dz = tp.z - p.pos.z;
    const dist = Math.hypot(dx, dz);

    // stand down: walk away and disappear
    if (wanted.level === 0 || player.dead) {
      p.leaveTime += dt;
      p.aim = Math.max(0, p.aim - dt * 3);
      p.state = 'chase';
      if (dist > 0.1) {
        const step = 1.6 * dt;
        this._move(p, -dx / dist, -dz / dist, step);
        p.yaw += angleDelta(p.yaw, Math.atan2(-dx, -dz)) * damp(6, dt);
        p.phase += dt * 5;
      }
      p.pos.y = p.groundY();
      if ((p.leaveTime > 5 && dist > 30) || dist > 90) game.npcs.deactivate(p);
      return;
    }
    if (dist > 110) {
      game.npcs.deactivate(p);
      return;
    }

    p.losTimer -= dt;
    if (p.losTimer <= 0) {
      p.losTimer = 0.25 + Math.random() * 0.15;
      _a.set(p.pos.x, p.pos.y + 1.6, p.pos.z);
      _b.copy(player.inVehicle ? player.vehicle.position : tp);
      _b.y += 1.0;
      p.hasLOS = dist < 85 && this._losTo(_a, _b);
    }
    if (p.hasLOS) wanted.reportSeen();

    // low wanted level and the player isn't fighting back: walk up and make an arrest
    const hostile = player.aiming || performance.now() - wanted.lastPlayerShot < 6000;
    const arrestMode = !player.inVehicle && (wanted.level <= 1 || (wanted.level === 2 && !hostile)) && p.role === 'cop';
    const range = arrestMode ? 1.3 : cfg.range;

    if (p.hasLOS && dist < range && !player.dead && !arrestMode) {
      // stop and shoot
      p.state = 'aim';
      p.aim = Math.min(1, p.aim + dt * 4);
      p.yaw += angleDelta(p.yaw, Math.atan2(dx, dz)) * damp(12, dt);
      p.fireCooldown -= dt;
      if (p.fireCooldown <= 0 && p.aim > 0.8) {
        _side.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
        _a.set(p.pos.x + Math.sin(p.yaw) * 0.6 - _side.x * 0.2, p.pos.y + 1.45, p.pos.z + Math.cos(p.yaw) * 0.6 - _side.z * 0.2);
        this.npcFire(_a, { accuracy: cfg.accuracy, damage: cfg.damage, shooter: p });
        p.burst++;
        if (p.burst < cfg.burst) p.fireCooldown = 0.12;
        else {
          p.burst = 0;
          p.fireCooldown = cfg.rate[0] + Math.random() * (cfg.rate[1] - cfg.rate[0]);
        }
      }
    } else {
      // chase the player (or the last known position)
      p.state = 'chase';
      p.aim = Math.max(0, p.aim - dt * 4);
      const goal = p.hasLOS ? tp : wanted.lastKnown;
      const gx = goal.x - p.pos.x;
      const gz = goal.z - p.pos.z;
      const gd = Math.hypot(gx, gz);
      // in arrest mode keep the gun drawn while approaching
      if (arrestMode && p.hasLOS) p.aim = Math.min(0.6, p.aim + dt * 3);
      if (gd > 1.2) {
        const step = cfg.speed * dt;
        this._move(p, gx / gd, gz / gd, step);
        p.yaw += angleDelta(p.yaw, Math.atan2(gx, gz)) * damp(10, dt);
        p.phase += dt * (3 + cfg.speed * 1.6);
      }
    }
    p.pos.y = p.groundY();

    // arrest: an officer reaches a slow-moving player on foot
    // (superheroes can't be cuffed; a hero hovering above an officer isn't within reach either)
    if (!player.inVehicle && !player.dead && !player.hero?.active && dist < 1.8 && Math.abs(tp.y - p.pos.y) < 2.2) {
      const v = player.body.velocity;
      if (Math.hypot(v.x, v.z) < 2.5) this.bustTimer += dt;
    }
  }

  // ---- police gunfire --------------------------------------------------------
  npcFire(from, { accuracy, damage, shooter }) {
    const game = this.game;
    const player = game.player;
    if (player.dead) return;
    const pv = player.vehicle;
    _target.copy(pv ? pv.position : player.position);
    _target.y += pv ? 0.4 : 1.15;
    _dir.subVectors(_target, from);
    const dist = _dir.length();
    _dir.multiplyScalar(1 / dist);

    const tSpeed = pv ? Math.abs(pv.speed) : Math.hypot(player.body.velocity.x, player.body.velocity.z);
    const chance = accuracy * clamp(1.25 - dist / 55, 0.25, 1) / (1 + tSpeed * 0.07);
    const willHit = Math.random() < chance;
    if (!willHit) {
      // miss: aim at a point beside the target
      _side.set(-_dir.z, 0, _dir.x);
      const off = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.8);
      _target.addScaledVector(_side, off);
      _target.y += (Math.random() - 0.5) * 1.2;
      _dir.subVectors(_target, from).normalize();
    }

    // world / vehicles / pedestrians in the way (ignore the shooter itself)
    let hit = game.hitscan(from, _dir, dist + 25);
    if (hit && hit.ped === shooter) hit = null;
    if (hit && shooter?.homeRole === 'police' && hit.vehicle === shooter) hit = null;
    let end = hit ? hit.point : _v.copy(from).addScaledVector(_dir, dist + 25);

    const blocked = hit && hit.distance < dist - 1.2 && !(pv && hit.vehicle === pv);
    if (willHit && !blocked) {
      end = _target;
      if (pv) {
        pv.damage(damage * 0.6, 'police');
        player.damage(damage * 0.25, 'police');
        game.effects.impact(_target, _dir.clone().negate(), 'vehicle');
      } else {
        player.damage(damage, 'police');
        game.effects.blood(_target, _dir, 6);
      }
    } else if (hit) {
      if (hit.ped && hit.ped.alive && !hit.ped.isPolice) game.npcs.damage(hit.ped, damage, 'police', _dir);
      else if (hit.vehicle) {
        hit.vehicle.damage(damage * 0.25, 'police');
        game.effects.impact(hit.point, hit.normal, 'vehicle');
      } else if (!hit.ped) game.effects.impact(hit.point, hit.normal, 'static');
    }
    game.effects.tracer(from, end);
    game.effects.muzzleFlash(from, _dir);
    game.events.emit('gunshot', { pos: from.clone(), shooter: 'police' });
  }

  // ---- per frame -------------------------------------------------------------
  update(dt) {
    const game = this.game;
    const level = game.wanted.level;
    const pp = game.player.position;
    this.sirenTime += dt;
    setSirenPhase(this.sirenTime);

    // arrest progress decays unless an officer keeps contact this frame
    if (this.bustTimer > 1.1) {
      this.bustTimer = 0;
      game.busted();
    }
    this.bustTimer = Math.max(0, this.bustTimer - dt * 0.5);

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 2;
      const want = LEVELS[level];
      const active = (kind) => this.pool.filter((v) => v.inWorld && v.kind === kind && v.drivable && v.driver === 'police').length;
      if (active('car') < want.cars) this._spawn('car');
      else if (active('van') < want.vans) this._spawn('van');
    }

    for (const v of this.pool) {
      if (!v.inWorld || game.player.vehicle === v) continue;
      const d = v.position.distanceTo(pp);
      if (level === 0) {
        v.leaveTime = (v.leaveTime || 0) + dt;
        if (d > 70 || v.leaveTime > 25) this._remove(v);
      } else if (d > 260 || (v.state === 'wrecked' && v.wreckTime > 20 && d > 50)) {
        this._remove(v);
      }
      // officers of a wrecked car stay on foot; a wrecked car's crew inside is lost
      if (v.state === 'wrecked' && v.ai.crew > 0) v.ai.crew = 0;
    }
  }
}
