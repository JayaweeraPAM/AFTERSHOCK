import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { pick } from '../utils/math.js';
import { Pedestrian, ringCorner } from './Pedestrian.js';
import { CrowdRenderer } from '../characters/CrowdRenderer.js';
import { SpeechBubbles, pickLine } from './Chatter.js';

const MAX_PEDS = 220; // pool size; how many are active is set by the Crowd density setting
export const CROWD_LEVELS = { low: 60, normal: 110, high: 160, max: 220 };
const COP_SLOTS = 18;
const DESPAWN_DIST = 170;

const SHIRTS = [0xb03a3a, 0x3a6ab0, 0x3a9a5a, 0xd0b040, 0x8040a0, 0xe0e0e0, 0x303030, 0xd07030, 0x40a0a0, 0x9a6a4a, 0xe8a0b0, 0x2a4a3a];
const PANTS = [0x2a2a35, 0x3a3a3a, 0x4a3a2a, 0x2a3a5a, 0x6a6a6a, 0x1a1a1a, 0x5a4a3a, 0x3a4a6a];
const SKINS = [0xf0c8a0, 0xd8a37f, 0xb07850, 0x8a5a3a, 0x5a3a25];
const HAIRS = [0x1a120c, 0x3a2414, 0x6a4422, 0xb08850, 0x2a2a2a, 0x8a8a8a, 0xd0c090];
const SHOES = [0x1a1a1a, 0xeeeeee, 0x5a3a20, 0x2a2a4a, 0x8a1a1a];

const _v = new THREE.Vector3();
const _local = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _camFwd = new THREE.Vector3();

// Spawns, simulates and streams pedestrians around the player; handles bullet hit tests and car impacts.
export class PedestrianManager {
  constructor(game) {
    this.game = game;
    this.city = game.city;
    // rigged, GPU-skinned characters (pedestrians + AI drivers); police use the tactical character
    this.renderer = new CrowdRenderer(game.scene, MAX_PEDS + COP_SLOTS);
    this.renderer.civilianSlots = MAX_PEDS;
    this.peds = [];
    for (let i = 0; i < MAX_PEDS + COP_SLOTS; i++) this.peds.push(new Pedestrian(this, i));
    this.civilians = this.peds.slice(0, MAX_PEDS);
    this.officerSlots = this.peds.slice(MAX_PEDS);
    this.recycleTimer = 0;
    // bench seats (two per bench): standing point at the seat's front edge + facing yaw
    this.seats = [];
    for (const [x, z, yaw] of game.city.streetProps?.bench || []) {
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      for (const lx of [-0.42, 0.42]) {
        const lz = 0.27; // hips end up just behind the seat centre, knees past the front edge
        // approach via the bench end on the same side, so nobody walks through the bench
        const ex = Math.sign(lx) * 1.25;
        this.seats.push({ x: x + c * lx + s * lz, z: z - s * lx + c * lz, ax: x + c * ex + s * 0.35, az: z - s * ex + c * 0.35, yaw, taken: null });
      }
    }
    this.cap = CROWD_LEVELS[game.settings.crowd] ?? CROWD_LEVELS.normal;
    this.maxActive = this.cap;
    this.bubbles = null; // street-chatter subtitles are turned off
    for (let k = 0; k < this.cap; k++) this.spawn(this.civilians[k], 6, 120, false);
  }

  // Police officers share the pedestrian pool (rendering, bullets, car impacts).
  activateOfficer(pos, role) {
    const p = this.officerSlots.find((o) => !o.active);
    if (!p) return null;
    p.spawnOfficer(pos, role);
    const skin = new THREE.Color(pick(Math.random, SKINS));
    const swat = role === 'swat';
    const shirt = new THREE.Color(swat ? 0x1b1d21 : 0x1c2a4c);
    const pants = new THREE.Color(swat ? 0x1b1d21 : 0x141a2a);
    this.renderer.setColors(p.index, {
      skin,
      shirt,
      pants,
      hair: new THREE.Color(swat ? 0x26292d : 0x101a33), // helmet / cap
      shoes: new THREE.Color(0x0c0c0c),
      eyes: new THREE.Color(swat ? 0x202020 : 0x0e0e0e),
      sleeve: swat ? shirt : Math.random() < 0.5 ? skin : shirt,
      shin: pants,
    });
    return p;
  }

  deactivate(p) {
    p.releaseSeat?.();
    p.active = false;
    this.renderer.hide(p.index);
  }

  get officers() {
    return this.officerSlots.filter((o) => o.active);
  }

  _randomColors() {
    const skin = new THREE.Color(pick(Math.random, SKINS));
    const shirt = new THREE.Color(pick(Math.random, SHIRTS));
    const pants = new THREE.Color(pick(Math.random, PANTS));
    const bald = Math.random() < 0.08;
    return {
      skin,
      shirt,
      pants,
      hair: bald ? skin.clone().multiplyScalar(0.92) : new THREE.Color(pick(Math.random, HAIRS)),
      shoes: new THREE.Color(pick(Math.random, SHOES)),
      eyes: new THREE.Color(0x0e0e0e),
      sleeve: Math.random() < 0.45 ? skin : shirt, // t-shirt vs long sleeves
      shin: Math.random() < 0.2 ? skin : pants, // shorts vs trousers
    };
  }

  spawn(ped, minD, maxD, preferBehind) {
    const pp = this.game.streamCenter || this.game.player.position;
    const cam = this.game.camera;
    cam.getWorldDirection(_camFwd);
    const bi = Math.floor((pp.x - CITY.origin) / CITY.cell);
    const bj = Math.floor((pp.z - CITY.origin) / CITY.cell);
    const span = Math.ceil(maxD / CITY.cell);
    for (let tries = 0; tries < 30; tries++) {
      const block = this.city.blockAt(bi + Math.floor(Math.random() * (span * 2 + 1)) - span, bj + Math.floor(Math.random() * (span * 2 + 1)) - span);
      if (!block) continue;
      const k = Math.floor(Math.random() * 4);
      const dir = Math.random() < 0.5 ? 1 : -1;
      const t = Math.random();
      const a = ringCorner(block, (k - dir + 4) % 4);
      const b = ringCorner(block, k);
      _v.lerpVectors(a, b, t);
      const d = Math.hypot(_v.x - pp.x, _v.z - pp.z);
      if (d < minD || d > maxD) continue;
      if (preferBehind && tries < 20 && d < 120) {
        if ((_v.x - cam.position.x) * _camFwd.x + (_v.z - cam.position.z) * _camFwd.z > 0) continue;
      }
      ped.spawn(block, k, dir, t);
      this.renderer.setColors(ped.index, this._randomColors());
      return true;
    }
    ped.active = false;
    this.renderer.hide(ped.index);
    return false;
  }

  // Crosswalk options from corner k of block: [{ block, k, target, i, j, axis }]
  crossingOptions(block, k) {
    const out = [];
    const dx = k === 0 || k === 3 ? -1 : 1;
    const dz = k === 0 || k === 1 ? -1 : 1;
    // horizontal crossing (walk along x over a road that runs along z)
    const hb = this.city.blockAt(block.i + dx, block.j);
    if (hb) {
      const nk = [1, 0, 3, 2][k];
      out.push({
        block: hb,
        k: nk,
        target: ringCorner(hb, nk),
        i: dx < 0 ? block.i : block.i + 1,
        j: dz < 0 ? block.j : block.j + 1,
        axis: 'z',
      });
    }
    const vb = this.city.blockAt(block.i, block.j + dz);
    if (vb) {
      const nk = [3, 2, 1, 0][k];
      out.push({
        block: vb,
        k: nk,
        target: ringCorner(vb, nk),
        i: dx < 0 ? block.i : block.i + 1,
        j: dz < 0 ? block.j : block.j + 1,
        axis: 'x',
      });
    }
    return out;
  }

  // Safe to cross when the traffic crossing our path has a red light.
  canCross(c) {
    return this.game.lights.state(c.i, c.j, c.axis) === 'red' && this.game.lights.state(c.i, c.j, c.axis === 'x' ? 'z' : 'x') === 'green';
  }

  // Scare pedestrians near a position (gunshot, explosion, crash).
  alarm(pos, radius, handsUp = true) {
    const r2 = radius * radius;
    for (const p of this.peds) {
      if (p.active && p.alive && p.pos.distanceToSquared(pos) < r2) p.startFlee(pos, 6 + Math.random() * 4, handsUp);
    }
  }

  damage(ped, amount, source, dir) {
    if (!ped.alive) return;
    ped.health -= amount;
    const fx = this.game.effects;
    _v.copy(ped.pos);
    _v.y += 1.2;
    fx.blood(_v, dir);
    if (ped.health <= 0) {
      ped.state = 'dead';
      ped.deadTime = 0;
      this.game.events.emit('pedKilled', { ped, source });
      if (Math.random() < 0.6) this.game.pickups?.spawnCash(ped.pos, 5 + Math.floor(Math.random() * 45));
      if (ped.isPolice && Math.random() < 0.5) this.game.pickups?.spawn('ammo', ped.pos.clone(), ped.role === 'swat' ? 'smg' : 'pistol');
    } else {
      ped.startFlee(source === 'player' ? this.game.player.position : ped.pos, 10, true);
    }
  }

  // Bullet test: ray vs vertical cylinder per pedestrian. Returns nearest hit or null.
  raycast(origin, dir, maxDist) {
    let best = null;
    const r = 0.36;
    const hLen = Math.hypot(dir.x, dir.z);
    if (hLen < 1e-5) return null;
    for (const p of this.peds) {
      if (!p.active) continue;
      const standing = p.fall < 0.5;
      // project to XZ: solve |o + d t - c|^2 = r^2
      const ox = origin.x - p.pos.x;
      const oz = origin.z - p.pos.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      const b = 2 * (ox * dir.x + oz * dir.z);
      const c = ox * ox + oz * oz - (standing ? r * r : 1.0);
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t < 0 || t > maxDist || (best && t > best.distance)) continue;
      const y = origin.y + dir.y * t - p.pos.y;
      const top = standing ? 1.9 : 0.5;
      if (y < 0 || y > top) continue;
      best = { ped: p, distance: t, point: new THREE.Vector3().copy(origin).addScaledVector(dir, t), head: standing && y > 1.62 };
    }
    return best;
  }

  // For traffic AI: distance to the nearest upright pedestrian in a corridor ahead.
  pedAhead(pos, fwd, range, halfWidth = 1.4) {
    let best = Infinity;
    for (const p of this.peds) {
      if (!p.active || p.fall > 0.3) continue;
      const dx = p.pos.x - pos.x;
      const dz = p.pos.z - pos.z;
      const along = dx * fwd.x + dz * fwd.z;
      if (along < 0 || along > range) continue;
      const lat = Math.abs(dx * fwd.z - dz * fwd.x);
      if (lat < halfWidth && along < best) best = along;
    }
    return best;
  }

  _vehicleInteractions() {
    const vehicles = this.game.vehicles.vehicles;
    const player = this.game.player;
    for (const v of vehicles) {
      if (!v.inWorld) continue;
      const speed = v.speed;
      const aSpeed = Math.abs(speed);
      const hw = v.spec.size[0] / 2 + 0.3;
      const hl = v.spec.size[2] / 2 + 0.3;
      _q.copy(v.quaternion).invert();
      for (const p of this.peds) {
        if (!p.active) continue;
        const dx = p.pos.x - v.position.x;
        const dz = p.pos.z - v.position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 144) continue;
        // danger: fast car heading at us -> run
        if (p.upright && aSpeed > 7 && d2 < 100) {
          const along = (dx * v.forward.x + dz * v.forward.z) * Math.sign(speed);
          const lat = Math.abs(dx * v.forward.z - dz * v.forward.x);
          if (along > 0 && lat < 3.5) p.startFlee(v.position, 4);
        }
        if (p.state === 'dead' && p.fall < 1.4) continue;
        _local.set(dx, p.pos.y + 0.8 - v.position.y, dz).applyQuaternion(_q);
        if (Math.abs(_local.x) > hw || Math.abs(_local.z) > hl || Math.abs(_local.y) > 1.6) continue;
        // police drivers never run over their own officers: just nudge them aside
        const friendly = p.isPolice && v.homeRole === 'police' && v.driver === 'police';
        if (aSpeed > 3 && !friendly) {
          if (p.state === 'flung' || p.state === 'deadFlung') continue;
          const bv = v.body.velocity;
          _v.set(bv.x * 0.9, 3 + aSpeed * 0.25, bv.z * 0.9);
          const wasAlive = p.alive;
          if (wasAlive) {
            p.health -= aSpeed * 7;
            this.game.effects.blood(p.pos.clone().setY(p.pos.y + 1), v.forward);
            if (p.health <= 0) {
              this.game.events.emit('pedKilled', { ped: p, source: v.driver === 'player' ? 'player' : 'vehicle' });
              if (Math.random() < 0.5) this.game.pickups?.spawnCash(p.pos, 5 + Math.floor(Math.random() * 40));
            }
            if (v.driver === 'player') {
              this.game.events.emit('crime', { type: p.isPolice ? 'hitCop' : 'hitPedestrian', pos: p.pos.clone() });
            }
          }
          p.fling(_v);
          this.alarm(p.pos, 18, false);
        } else if (p.upright || friendly) {
          // slow push: shove the pedestrian sideways out of the car's footprint
          const push = Math.sign(_local.x || 1) * (hw - Math.abs(_local.x) + 0.05);
          _v.set(push, 0, 0).applyQuaternion(v.quaternion);
          p.pos.x += _v.x;
          p.pos.z += _v.z;
        }
      }
    }
    // player bumping into pedestrians on foot
    if (!player.inVehicle && !player.dead) {
      for (const p of this.peds) {
        if (!p.active || !p.upright || p.act === 'sit') continue; // (seated: the bench collider stops the player)
        const dx = p.pos.x - player.position.x;
        const dz = p.pos.z - player.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.75 && d > 1e-4) {
          p.pos.x += (dx / d) * (0.75 - d);
          p.pos.z += (dz / d) * (0.75 - d);
        }
      }
    }
  }

  // nearest free bench seat within `range` m of the ped (claimed for them), or null
  claimSeat(p, range = 16) {
    let best = null;
    let bd = range * range;
    for (const s of this.seats) {
      if (s.taken) continue;
      const d = (s.x - p.pos.x) ** 2 + (s.z - p.pos.z) ** 2;
      if (d < bd) (bd = d), (best = s);
    }
    if (best) best.taken = p;
    return best;
  }

  // Crowd density setting (Settings > World). Extra pedestrians stream in / retire out of sight.
  setDensity(level) {
    this.cap = CROWD_LEVELS[level] ?? CROWD_LEVELS.normal;
    this.maxActive = this.cap;
  }

  // Adaptive population: lower the cap if frames get slow, raise it again when there's headroom.
  setFrameTime(ms) {
    this._ftAcc = (this._ftAcc || 0) + 1;
    this._ftAvg = (this._ftAvg ?? ms) * 0.95 + ms * 0.05;
    if (this._ftAcc < 60) return;
    this._ftAcc = 0;
    if (this._ftAvg > 24) this.maxActive = Math.max(Math.min(36, this.cap), this.maxActive - 6);
    else if (this._ftAvg < 17) this.maxActive = Math.min(this.cap, this.maxActive + 4);
  }

  // Pair up nearby idle pedestrians for a chat (checked a few times a second).
  _pairUp() {
    const pp = this.game.streamCenter || this.game.player.position;
    const list = this.civilians;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      // chats start more often at night (groups outside bars and shops)
      if (!a.active || !a.idleSocial || Math.random() > 0.12 + 0.18 * (this.game.environment?.night || 0)) continue;
      if (a.pos.distanceToSquared(pp) > 140 * 140) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (!b.active || !b.idleSocial) continue;
        const d2 = a.pos.distanceToSquared(b.pos);
        if (d2 < 0.8 * 0.8 || d2 > 2.6 * 2.6) continue;
        const secs = 8 + Math.random() * 12;
        a.startChat(b, secs, true);
        b.startChat(a, secs, false);
        a.turnTime = 2 + Math.random() * 2;
        this.onChatTurn(a, b);
        break;
      }
    }
  }

  // speaker starts a line (world-projected speech bubble near the camera only)
  onChatTurn(speaker, listener) {
    if (speaker.pos.distanceToSquared(this.game.camera.position) > 32 * 32) return;
    this.bubbles?.say(speaker, pickLine(this.game, listener.act === 'listen' && Math.random() < 0.4));
  }

  update(dt) {
    const pp = this.game.streamCenter || this.game.player.position;
    CrowdRenderer.night = this.game.environment?.night || 0;
    this._frame = (this._frame || 0) + 1;
    let near = 0;
    // distance LOD: near peds every frame, mid every 2nd, far every 4th (with the accumulated dt)
    for (const p of this.peds) {
      if (!p.active) continue;
      const dx = p.pos.x - pp.x;
      const dz = p.pos.z - pp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 25 * 25 && p.alive) near++;
      const every = p.isPolice || d2 < 70 * 70 ? 1 : d2 < 130 * 130 ? 2 : 4;
      p._lodDt = (p._lodDt || 0) + dt;
      if ((this._frame + p.index) % every !== 0) continue;
      p.update(Math.min(0.25, p._lodDt));
      p._lodDt = 0;
    }
    this.nearCount = near;
    this._vehicleInteractions();
    this._pairTimer = (this._pairTimer || 0) - dt;
    if (this._pairTimer <= 0) {
      this._pairTimer = 0.5;
      // (paired street conversations are disabled: they read badly with the stock animations)
    }
    this.bubbles?.update(dt, this.game.camera);
    // dead officers free their slot after a while
    for (const o of this.officerSlots) {
      if (o.active && o.state === 'dead' && (o.deadTime > 20 || (o.deadTime > 5 && o.pos.distanceTo(pp) > 60))) this.deactivate(o);
    }

    this.recycleTimer -= dt;
    if (this.recycleTimer <= 0) {
      this.recycleTimer = 0.5;
      const pp = this.game.streamCenter || this.game.player.position;
      this.game.camera.getWorldDirection(_camFwd);
      let budget = 8;
      let active = 0;
      for (const p of this.civilians) if (p.active) active++;
      for (const p of this.civilians) {
        if (budget <= 0) break;
        const d = p.active ? Math.hypot(p.pos.x - pp.x, p.pos.z - pp.z) : Infinity;
        const far = d > DESPAWN_DIST || (p.state === 'dead' && p.deadTime > 30 && d > 40);
        // over the cap: retire far pedestrians, or ones out of view beyond 60 m (behind the camera)
        const cam = this.game.camera;
        const behind = (p.pos.x - cam.position.x) * _camFwd.x + (p.pos.z - cam.position.z) * _camFwd.z < 0;
        if (p.active && active > this.maxActive && (far || (d > 60 && behind && p.state !== 'dead'))) {
          // over the cap: retire distant pedestrians instead of respawning them
          p.endSocial?.();
          this.deactivate(p);
          active--;
          continue;
        }
        if (!p.active && active >= this.maxActive) continue;
        if (!p.active || far) {
          budget--;
          p.endSocial?.();
          if (this.spawn(p, 45, 130, true) && !far) active++;
        }
      }
    }

    // matrices: skip far-away pedestrians on alternate frames (they barely move on screen)
    for (const p of this.peds) {
      if (!p.active) continue;
      const far = p.pos.distanceToSquared(pp) > 110 * 110;
      if (far && (this._frame + p.index) % 2) continue;
      this.renderer.set(p.index, p);
    }
    this.renderer.drivers(this.game.vehicles.vehicles); // NPC drivers seated in their cars
    this.renderer.commit();
  }
}
