import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { angleDelta, damp } from '../utils/math.js';

const WALK = 1.4;
const CROSS = 2.2;
const RUN = 6;
const INSET = 2; // sidewalk centerline distance from block edge

const _d = new THREE.Vector3();

// Corner k of a block's sidewalk ring: 0 (x0,z0) 1 (x1,z0) 2 (x1,z1) 3 (x0,z1)
export function ringCorner(block, k, out = new THREE.Vector3()) {
  const x = k === 0 || k === 3 ? block.x0 + INSET : block.x1 - INSET;
  const z = k === 0 || k === 1 ? block.z0 + INSET : block.z1 - INSET;
  return out.set(x, CITY.curbHeight, z);
}

// Sidewalk-walking pedestrian with a small state machine:
// walk -> (wait at crosswalk -> cross) -> walk ... ; flee ; flung -> down/dead
export class Pedestrian {
  constructor(manager, index) {
    this.m = manager;
    this.index = index;
    this.active = false;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.yaw = 0;
    this.fall = 0;
    this.swing = 0;
    this.bob = 0;
    this.armRaise = 0;
    this.aim = 0;
    this.phase = Math.random() * 10;
    this.role = 'civ'; // 'civ' | 'cop' | 'swat'
  }

  // Activate as a police officer at a position (driven by PoliceManager.updateOfficer).
  spawnOfficer(pos, role) {
    this.active = true;
    this.role = role;
    this.pos.copy(pos);
    this.state = 'chase';
    this.health = role === 'swat' ? 140 : 70;
    this.flee = 0;
    this.fall = 0;
    this.deadTime = 0;
    this.vel.set(0, 0, 0);
    this.armRaise = 0;
    this.aim = 0;
    this.speedMul = 1;
    this.fireCooldown = 0.6 + Math.random();
    this.burst = 0;
    this.losTimer = 0;
    this.hasLOS = false;
    this.leaveTime = 0;
  }

  spawn(block, k, dir, t) {
    this.active = true;
    this.role = 'civ';
    this.aim = 0;
    this.block = block;
    this.dir = dir;
    this.k = k;
    const prev = ringCorner(block, (k - dir + 4) % 4);
    ringCorner(block, k, this.target);
    this.pos.lerpVectors(prev, this.target, t);
    this.state = 'walk';
    this.health = 40;
    this.flee = 0;
    this.fall = 0;
    this.deadTime = 0;
    this.waitTime = 0;
    this.speedMul = 0.85 + Math.random() * 0.3;
    this.vel.set(0, 0, 0);
    this.armRaise = 0;
    this.act = null; // current activity: browse | phone | loiter | smoke | talk | listen
    this.actTime = 0;
    this.partner = null;
    this.nextActivity = 6 + Math.random() * 25;
  }

  get alive() {
    return this.state !== 'dead';
  }

  get upright() {
    const s = this.state;
    return s === 'walk' || s === 'wait' || s === 'cross' || s === 'chase' || s === 'aim' || s === 'activity' || s === 'chat';
  }

  get idleSocial() {
    return (this.state === 'walk' || this.state === 'activity') && this.flee <= 0 && !this.partner && this.role === 'civ';
  }

  // Stop on the sidewalk and do something for a while.
  startActivity(kind, seconds) {
    this.state = 'activity';
    this.act = kind;
    this.actTime = seconds;
    if (kind === 'browse' || kind === 'loiter') {
      // face the storefronts (toward the block centre) or the street
      const cx = (this.block.x0 + this.block.x1) / 2;
      const cz = (this.block.z0 + this.block.z1) / 2;
      const yaw = Math.atan2(cx - this.pos.x, cz - this.pos.z);
      this.faceYaw = kind === 'browse' ? yaw : yaw + Math.PI;
    } else this.faceYaw = this.yaw;
  }

  // Pair up for a chat: face each other, take turns talking.
  startChat(other, seconds, speaksFirst) {
    this.state = 'chat';
    this.partner = other;
    this.actTime = seconds;
    this.act = speaksFirst ? 'talk' : 'listen';
    this.faceYaw = Math.atan2(other.pos.x - this.pos.x, other.pos.z - this.pos.z);
    // conversational distance: each steps to ~0.75 m from the pair's midpoint (1.5 m apart)
    const mx = (this.pos.x + other.pos.x) / 2;
    const mz = (this.pos.z + other.pos.z) / 2;
    const dx = this.pos.x - mx;
    const dz = this.pos.z - mz;
    const len = Math.hypot(dx, dz) || 1;
    this.chatSpot = { x: mx + (dx / len) * 0.75, z: mz + (dz / len) * 0.75 };
    // people rarely stand square-on: turn slightly away (opposite sides, so they stay open to each other)
    this.chatAngle = (speaksFirst ? 1 : -1) * (0.18 + Math.random() * 0.15);
  }

  // leave / give up a bench seat and resume the walk route
  releaseSeat() {
    if (!this.seat) return;
    if (this.seat.taken === this) this.seat.taken = null;
    this.seat = null;
    if (this.seatReturn) this.target.copy(this.seatReturn);
  }

  endSocial() {
    if (this.state === 'activity' || this.state === 'chat') this.state = 'walk';
    this.releaseSeat();
    const p = this.partner;
    this.partner = null;
    this.chatSpot = null;
    this.act = null;
    this.nextActivity = (15 + Math.random() * 30) * (1 - 0.5 * (this.m.game.environment?.night || 0)); // more stops at night
    if (p && p.partner === this) p.endSocial();
  }

  get isPolice() {
    return this.role !== 'civ';
  }

  _nextRing() {
    this.k = (this.k + this.dir + 4) % 4;
    ringCorner(this.block, this.k, this.target);
    this.state = 'walk';
  }

  _onArrive() {
    if (this.state === 'cross') {
      this.block = this.cross.block;
      this.k = this.cross.k;
      this.dir = Math.random() < 0.5 ? 1 : -1;
      this._nextRing();
      return;
    }
    if (this.flee <= 0 && Math.random() < 0.35) {
      const c = this.m.crossingOptions(this.block, this.k);
      if (c.length) {
        this.cross = c[Math.floor(Math.random() * c.length)];
        this.state = 'wait';
        this.waitTime = 0;
        return;
      }
    }
    this._nextRing();
  }

  startFlee(threat, duration = 6, handsUp = false) {
    if (!this.upright || this.isPolice) return;
    // danger interrupts whatever they were doing (and their chat partner)
    if (this.state === 'activity' || this.state === 'chat') {
      const p = this.partner;
      this.endSocial();
      if (p) p.startFlee(threat, duration, handsUp);
    }
    const wasFleeing = this.flee > 0;
    this.handsUp = handsUp || (wasFleeing && this.handsUp);
    this.flee = Math.max(this.flee, duration);
    if (this.state === 'cross' || wasFleeing) return;
    // pick the ring direction leading away from the threat
    const prevK = (this.k - this.dir + 4) % 4;
    const prev = ringCorner(this.block, prevK, _d);
    const dPrev = prev.distanceToSquared(threat);
    const dNext = this.target.distanceToSquared(threat);
    if (dPrev > dNext) {
      this.k = prevK;
      this.dir = -this.dir;
      this.target.copy(prev);
    }
    this.state = 'walk';
  }

  // Launch into the air (hit by a car / explosion)
  fling(vel) {
    if (this.state === 'dead' && this.pos.y <= this.groundY() + 0.01 && vel.lengthSq() < 4) return;
    this.vel.copy(vel);
    if (this.state !== 'dead') this.state = 'flung';
    else this.state = 'deadFlung';
  }

  groundY() {
    return this.m.city.isOnRoad(this.pos.x, this.pos.z) ? 0 : CITY.curbHeight;
  }

  update(dt) {
    this.flee = Math.max(0, this.flee - dt);
    const s = this.state;

    if (s === 'flung' || s === 'deadFlung') {
      this.vel.y -= 20 * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.fall = Math.min(Math.PI / 2, this.fall + dt * 6);
      const g = this.groundY();
      if (this.pos.y <= g) {
        this.pos.y = g;
        if (this.vel.y < -3) this.vel.y *= -0.25;
        else {
          this.vel.set(0, 0, 0);
          if (this.health <= 0) this.state = 'dead';
          else {
            this.state = 'down';
            this.downTime = 2.5;
          }
        }
        this.vel.x *= 0.6;
        this.vel.z *= 0.6;
      }
      this.swing *= 0.9;
      return;
    }
    if (s === 'dead') {
      this.deadTime += dt;
      this.fall = Math.min(Math.PI / 2, this.fall + dt * 5);
      this.swing *= 0.9;
      this.armRaise = 0;
      return;
    }
    if (s === 'down') {
      this.downTime -= dt;
      if (this.downTime <= 0) {
        this.fall = Math.max(0, this.fall - dt * 3);
        if (this.fall === 0) {
          if (this.isPolice) {
            this.state = 'chase';
          } else {
            // return to the nearest corner then flee along the ring
            this.state = 'walk';
            ringCorner(this.block, this.k, this.target);
            this.flee = 8;
          }
        }
      }
      return;
    }

    if (this.isPolice) {
      this.m.game.police?.updateOfficer(this, dt);
      return;
    }

    if (s === 'wait') {
      this.waitTime += dt;
      this.swing *= 0.85;
      if (this.m.canCross(this.cross)) {
        this.state = 'cross';
        this.target.copy(this.cross.target);
      } else if (this.waitTime > 14 || this.flee > 0) this._nextRing();
      return;
    }

    // standing activities / conversations
    if (s === 'activity' || s === 'chat') {
      this.actTime -= dt;
      this.yaw += angleDelta(this.yaw, this.faceYaw) * damp(5, dt);
      this.swing *= 0.85;
      this.phase += dt * 2; // drives idle gestures
      this.armRaise += (0 - this.armRaise) * damp(6, dt);
      if (s === 'chat') {
        const p = this.partner;
        if (!p || p.state !== 'chat' || p.partner !== this) {
          this.endSocial();
          return;
        }
        // settle at a comfortable distance (short shuffle), keep (roughly) facing the partner
        if (this.chatSpot) {
          const k = damp(2.5, dt);
          this.pos.x += (this.chatSpot.x - this.pos.x) * k;
          this.pos.z += (this.chatSpot.z - this.pos.z) * k;
        }
        this.faceYaw = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z) + (this.chatAngle || 0);
        this.turnTime = (this.turnTime ?? 2 + Math.random() * 2) - dt;
        if (this.act === 'talk' && this.turnTime <= 0) {
          this.act = 'listen';
          p.act = 'talk';
          p.turnTime = 2 + Math.random() * 2.5;
          this.m.onChatTurn?.(p, this);
        }
      }
      // seated: stay exactly on the seat (nothing may slide them through the bench)
      if (this.act === 'sit' && this.seat) {
        this.pos.set(this.seat.x, this.groundY(), this.seat.z);
        this.yaw = this.seat.yaw;
      }
      if (this.actTime <= 0) this.endSocial();
      return;
    }

    // walk / cross
    // rain: walk faster (and fewer stops) to get out of it
    const rain = this.m.game.environment?.rain || 0;
    const hurry = s === 'walk' && this.flee <= 0 ? 1 + 0.45 * rain : 1;
    const speed = (this.flee > 0 ? RUN : s === 'cross' ? CROSS : WALK) * this.speedMul * hurry;
    if (s === 'walk' && this.flee <= 0 && this.role === 'civ') {
      this.nextActivity -= dt * (1 - rain * 0.7);
      if (this.nextActivity <= 0) {
        // sit down on a free bench nearby for a while (not in the rain)
        if (rain < 0.3 && Math.random() < 0.45) {
          const seat = this.m.claimSeat(this);
          if (seat) {
            this.seat = seat;
            (this.seatReturn ||= new THREE.Vector3()).copy(this.target);
            this.target.set(seat.ax, 0, seat.az);
            this.seatStage = 0;
            this.nextActivity = 1e9; // until seated
          }
        }
        if (this.seat) return;
        const r = Math.random();
        // night life: people hang around shop fronts and neon, smoking and chatting, for longer
        const night = this.m.game.environment?.night || 0;
        const kind =
          rain > 0.5
            ? r < 0.6 ? 'phone' : 'browse'
            : night > 0.5
              ? r < 0.2 ? 'browse' : r < 0.4 ? 'phone' : r < 0.75 ? 'loiter' : 'smoke'
              : r < 0.35 ? 'browse' : r < 0.6 ? 'phone' : r < 0.82 ? 'loiter' : 'smoke';
        this.startActivity(kind, (4 + Math.random() * (kind === 'browse' ? 6 : 10)) * (1 + night * (1 - rain) * 0.8));
        return;
      }
    }
    _d.set(this.target.x - this.pos.x, 0, this.target.z - this.pos.z);
    const dist = _d.length();
    if (dist < 0.25) {
      if (this.seat && this.seatStage === 0) {
        this.seatStage = 1; // at the bench end: step in front of the seat
        this.target.set(this.seat.x, 0, this.seat.z);
        return;
      }
      if (this.seat) {
        // reached the bench: sit (snap onto the seat, face away from the backrest)
        this.pos.set(this.seat.x, this.groundY(), this.seat.z);
        this.yaw = this.faceYaw = this.seat.yaw;
        this.state = 'activity';
        this.act = 'sit';
        this.actTime = 15 + Math.random() * 40;
        return;
      }
      this._onArrive();
      return;
    }
    _d.multiplyScalar(1 / dist);
    const step = Math.min(dist, speed * dt);
    this.pos.x += _d.x * step;
    this.pos.z += _d.z * step;
    this.pos.y = this.groundY();
    this.yaw += angleDelta(this.yaw, Math.atan2(_d.x, _d.z)) * damp(10, dt);

    this.phase += dt * (3 + speed * 1.6);
    const amp = this.flee > 0 ? 0.9 : 0.45;
    this.swing = Math.sin(this.phase) * amp;
    this.bob = Math.abs(Math.cos(this.phase)) * 0.04;
    this.armRaise += ((this.flee > 0 && this.handsUp ? 1 : 0) - this.armRaise) * damp(6, dt);
  }
}
