import * as THREE from 'three';
import { Power } from './Power.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const COLOR = 0x8fd8ff;

// Voltline — lightning: chain lightning, charged melee strike, storm burst (lightning from the sky),
// ground shockwave and energy-limited flight.
export class Storm extends Power {
  constructor(hero) {
    super(hero);
    this.charge = 0;
    this.charging = false;
    this.burst = 0;
    this.burstTick = 0;
    this.castT = -1;
    this.castTarget = new THREE.Vector3();
    this.strikeT = -1;
    this.diving = false;
  }

  reset() {
    this.charging = false;
    this.charge = 0;
    this.diving = false;
  }

  abilities() {
    const h = this.h;
    return [
      { key: 'LMB', label: 'Chain lightning', cd: this.cooldown('bolt') },
      { key: 'RMB', label: this.charging ? `Charge ${Math.round(this.charge * 100)}%` : 'Charged strike', cd: this.cooldown('strike') },
      { key: 'Q', label: 'Storm burst', cd: this.cooldown('burst') },
      { key: 'C', label: h.mode === 'fly' ? 'Thunder dive' : 'Shockwave', cd: this.cooldown('shock') },
      { key: 'Space', label: h.mode === 'fly' ? 'Ascend' : 'Fly (energy)', cd: 0 },
    ];
  }

  _hand(side = 'Right') {
    const p = this.h.game.player;
    const b = p.model.bones[`${side}Hand`];
    return b ? b.getWorldPosition(new THREE.Vector3()) : p.position.clone().setY(p.position.y + 1.4);
  }

  update(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const input = ctx.input;
    const v = p.body.velocity;

    // ---- movement: run, jump, energy flight ----
    if (this.diving) {
      h.antiGrav = 1;
      v.y = Math.min(v.y - 100 * dt, -45);
      v.x *= 0.96;
      v.z *= 0.96;
      h.tPitch = 1.3;
      h.pose = 'slam';
      if (p.grounded || h.t - this.diveT > 5) {
        this.diving = false;
        h.setMode('ground');
        v.set(0, 0, 0);
        this._shock(15, 20, 130);
      }
    } else if (h.mode === 'fly') {
      const drain = ctx.sprint ? 1 / 3.5 : 1 / 6.5;
      h.energy = Math.max(0, h.energy - drain * dt);
      const sp = h.flyMove(dt, ctx, ctx.sprint ? 36 : 22, 2.4);
      h.pose = sp > 14 ? 'flyFast' : sp > 3 ? 'fly' : 'hover';
      h.poseOpt = { phase: h.t * 3 };
      if (Math.random() < dt * 14) {
        // crackling energy around the body
        const a = p.position.clone().setY(p.position.y + 0.8 + Math.random());
        h.fx.bolt(a, a.clone().add(_v.set((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6)), { color: COLOR, life: 0.06, branches: 0 });
      }
      if (h.energy <= 0) {
        h.setMode('ground');
        g.hud?.toast?.('Out of energy', 1);
      } else if (p.grounded && v.y < 0.5 && !ctx.up && h.t - this.takeoffT > 0.6) h.setMode('ground');
      if (input.wasPressed('KeyC') && p.position.y > 6 && this.use('shock', 1.2)) {
        this.diving = true;
        this.diveT = h.t;
      }
    } else {
      h.groundMove(dt, ctx, 6.2, 15, 12);
      if (p.grounded) h.energy = Math.min(1, h.energy + dt / 3);
      if (input.wasPressed('Space') && !p.grounded && h.t - (h._jumpT || 0) > 0.1 && h.energy > 0.15) {
        h.setMode('fly');
        this.takeoffT = h.t;
        v.y = Math.max(v.y, 6);
        h.fx.ring(p.position.clone(), 4, COLOR, 0.35);
      }
      if (input.wasPressed('KeyC') && p.grounded && this.use('shock', 1.4)) this._shock(13, 16, 95);
    }

    // ---- LMB: chain lightning ----
    if (input.isMouseDown(0) && this.use('bolt', 0.24)) this._chain();
    if (h.t - this.castT < 0.3) {
      h.faceCamera(dt);
      h.pose = h.pose && h.mode !== 'ground' ? h.pose : 'cast';
      if (h.pose === 'cast') h.poseOpt = { target: this.castTarget };
    }

    // ---- RMB: charged strike ----
    h.fx.sound.loop('crackle', input.isMouseDown(2) || h.mode === 'fly', p.position);
    if (input.isMouseDown(2)) {
      this.charging = true;
      this.charge = Math.min(1, this.charge + dt / 1.1);
      h.faceCamera(dt);
      if (h.mode === 'ground') h.pose = 'charge';
      if (Math.random() < dt * 25) h.fx.bolt(this._hand('Left'), this._hand('Right'), { color: COLOR, life: 0.05, branches: 0 });
      if (Math.random() < dt * 10) g.effects.sparks(this._hand(), _v.set(0, 1, 0), 2);
    } else if (this.charging) {
      this.charging = false;
      if (this.use('strike', 0.5)) this._strike(this.charge);
      this.charge = 0;
    }

    // ---- Q: storm burst ----
    if (input.wasPressed('KeyQ') && this.use('burst', 5)) {
      this.burst = 2.2;
      g.hud?.toast?.('⚡ Storm burst', 1);
    }
    if (this.burst > 0) {
      this.burst -= dt;
      this.burstTick -= dt;
      if (this.burstTick <= 0) {
        this.burstTick = 0.13;
        this._skyStrike();
      }
    }
  }

  // bolt from the hand to the aimed target, then jumps to up to 2 more nearby targets
  _chain() {
    const h = this.h;
    const g = h.game;
    const from = this._hand();
    const first = h.pickTarget(95, 0.955);
    let prev = from;
    this.castT = h.t;
    if (!first) {
      const { point, hit, dir } = h.aimPoint(95);
      h.fx.bolt(from, point, { color: COLOR });
      h.net('bolt', from, point, { c: COLOR });
      if (hit) {
        h.hitAny(hit, 120, dir, { fling: 7, vehDmg: 40, impulse: 3 });
        g.effects.sparks(point, hit.normal || dir.clone().negate(), 6);
      }
      this.castTarget.copy(point);
      g.npcs.alarm(point, 30);
      return;
    }
    this.castTarget.copy(first.pos);
    const hitSet = new Set();
    let t = first;
    for (let i = 0; i < 3 && t; i++) {
      hitSet.add(t.obj);
      h.fx.bolt(prev, t.pos, { color: COLOR, branches: i === 0 ? 2 : 1 });
      h.net('bolt', prev, t.pos, { c: COLOR });
      const dir = _v.copy(t.pos).sub(prev).normalize();
      h.hitAny(t, 130 - i * 25, dir.clone(), { fling: 6, vehDmg: 42, impulse: 2.5 });
      g.effects.sparks(t.pos, dir.clone().negate(), 6);
      g.npcs.alarm(t.pos, 30);
      prev = t.pos;
      t = this._nearestOther(prev, 14, hitSet);
    }
  }

  _nearestOther(pos, range, exclude) {
    const g = this.h.game;
    let best = null;
    let bd = range;
    const take = (kind, obj, p) => {
      if (exclude.has(obj)) return;
      const d = p.distanceTo(pos);
      if (d < bd) [best, bd] = [{ kind, obj, pos: p.clone() }, d];
    };
    for (const ped of g.npcs.peds) if (ped.active && ped.alive) take('ped', ped, _v2.copy(ped.pos).setY(ped.pos.y + 1.1));
    for (const v of g.vehicles.vehicles) if (v.inWorld && v !== g.player.vehicle && v.state !== 'wrecked') take('vehicle', v, v.position);
    for (const r of g.multiplayer.remotes.values()) if (!r.dead) take('remote', r, _v2.copy(r.pos).setY(r.pos.y + 1.1));
    return best;
  }

  _strike(charge) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const f = _v.set(Math.sin(p.facing), 0, Math.cos(p.facing));
    p.body.velocity.x += f.x * (10 + 16 * charge);
    p.body.velocity.z += f.z * (10 + 16 * charge);
    p.punchT = 1;
    const c = p.position.clone().addScaledVector(f, 2 + 2 * charge);
    h.fx.sound.play('punch', { pos: c, rate: 0.75 });
    h.fx.sound.play('zap2', { pos: c, gain: 0.6 + 0.4 * charge });
    const r = 2.6 + 1.5 * charge;
    for (const ped of g.npcs.peds) {
      if (!ped.active || !ped.alive || ped.pos.distanceTo(c) > r) continue;
      h.damagePed(ped, 90 + 260 * charge, f, _v2.copy(f).multiplyScalar(12 + 22 * charge).setY(6 + 6 * charge));
    }
    for (const veh of g.vehicles.vehicles) {
      if (!veh.inWorld || veh === p.vehicle || veh.position.distanceTo(c) > r + 1.5) continue;
      h.damageVehicle(veh, 30 + 80 * charge, _v2.copy(f).multiplyScalar(veh.body.mass * (6 + 18 * charge) * (veh.spec.tank ? 0.2 : 1)).setY(veh.body.mass * 3 * charge));
    }
    for (const rp of g.multiplayer.remotes.values()) if (!rp.dead && rp.pos.distanceTo(c) < r) h.damageRemote(rp, 40 + 60 * charge, 'strike');
    h.fx.flash(c, COLOR, 1 + charge);
    for (let i = 0; i < 4 + charge * 6; i++) {
      const a = c.clone().setY(c.y + 1);
      h.fx.bolt(a, a.clone().add(_v2.set((Math.random() - 0.5) * 5, (Math.random() - 0.3) * 3, (Math.random() - 0.5) * 5)), { color: COLOR, life: 0.12 });
    }
    if (charge > 0.8) h.shockwave(c, 7, 14, 60, COLOR);
    g.cameraController.shake(0.25 + 0.5 * charge);
  }

  _shock(radius, force, dmg) {
    const h = this.h;
    const p = h.game.player;
    p.punchT = 1;
    h.shockwave(p.position.clone(), radius, force, dmg, COLOR);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const from = p.position.clone().setY(p.position.y + 0.3);
      h.fx.bolt(from, from.clone().add(_v2.set(Math.cos(a) * radius * 0.8, 0.2, Math.sin(a) * radius * 0.8)), { color: COLOR, life: 0.18, branches: 1 });
    }
  }

  // one lightning strike from the sky on a nearby target (or the street)
  _skyStrike() {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const pool = [];
    for (const ped of g.npcs.peds) if (ped.active && ped.alive && ped.pos.distanceTo(p.position) < 30) pool.push({ kind: 'ped', obj: ped, pos: ped.pos.clone().setY(ped.pos.y + 1) });
    for (const v of g.vehicles.vehicles) if (v.inWorld && v !== p.vehicle && v.state !== 'wrecked' && v.position.distanceTo(p.position) < 30) pool.push({ kind: 'vehicle', obj: v, pos: v.position.clone() });
    for (const r of g.multiplayer.remotes.values()) if (!r.dead && r.pos.distanceTo(p.position) < 30) pool.push({ kind: 'remote', obj: r, pos: r.pos.clone().setY(r.pos.y + 1) });
    let t = pool.length && Math.random() < 0.8 ? pool[(Math.random() * pool.length) | 0] : null;
    let at;
    if (t) at = t.pos;
    else {
      const a = Math.random() * Math.PI * 2;
      const d = 6 + Math.random() * 20;
      at = new THREE.Vector3(p.position.x + Math.cos(a) * d, p.position.y + 0.1, p.position.z + Math.sin(a) * d);
    }
    const sky = at.clone().add(_v.set((Math.random() - 0.5) * 8, 55, (Math.random() - 0.5) * 8));
    h.fx.bolt(sky, at, { color: 0xc8ecff, life: 0.22, branches: 2 });
    h.net('bolt', sky, at, { c: 0xc8ecff });
    g.effects.sparks(at, _v.set(0, 1, 0), 8);
    g.effects.dust(at, 4);
    if (t) h.hitAny(t, 160, _v2.copy(t.pos).sub(p.position).setY(0).normalize(), { fling: 5, vehDmg: 55, impulse: 1.5 });
    g.cameraController.shake(Math.max(0, 0.35 - g.camera.position.distanceTo(at) / 120));
    g.npcs.alarm(at, 40);
  }
}
