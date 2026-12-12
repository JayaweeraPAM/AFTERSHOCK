import * as THREE from 'three';
import { Power } from './Power.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _f = new THREE.Vector3();

// Aegis — flying powerhouse: directional flight + boost (sonic boom), super strength (grab / throw
// cars, super punch), heat vision, and a diving ground slam.
export class Flyer extends Power {
  constructor(hero) {
    super(hero);
    this.diving = false;
    this.beamTick = 0;
    this.boomed = false;
    this.takeoffT = 0;
  }

  reset() {
    this.diving = false;
  }

  abilities() {
    const h = this.h;
    return [
      { key: 'X', label: h.mode === 'fly' ? 'Land' : 'Fly', cd: 0 },
      { key: 'LMB', label: h.carried ? 'Throw' : 'Punch', cd: this.cooldown('punch') },
      { key: 'RMB', label: 'Heat vision', cd: 0 },
      { key: 'E', label: h.carried ? 'Drop' : 'Grab car', cd: 0 },
      { key: 'Q', label: h.mode === 'fly' ? 'Dive slam' : 'Ground pound', cd: this.cooldown('slam') },
    ];
  }

  update(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const input = ctx.input;
    const v = p.body.velocity;

    // take off: X, or Space again while airborne after a jump
    if (h.mode === 'fly') {
      if (input.wasPressed('KeyX')) h.setMode('ground');
    } else if (!this.diving && (input.wasPressed('KeyX') || (input.wasPressed('Space') && !p.grounded && h.t - (h._jumpT || 0) > 0.1))) {
      h.setMode('fly');
      this.takeoffT = h.t;
      h.fx.sound.play('whooshLong', { pos: p.position });
      v.y = Math.max(v.y, 7);
      g.effects.dust(p.position, 8);
    }

    if (this.diving) {
      // dive slam: straight down at high speed, shockwave on impact
      h.antiGrav = 1;
      v.x *= 0.96;
      v.z *= 0.96;
      v.y = Math.min(v.y - 120 * dt, -55);
      h.tPitch = 1.4;
      h.pose = 'slam';
      if (p.grounded || h.t - this.diveT > 6) {
        this.diving = false;
        h.setMode('ground');
        v.set(0, 0, 0);
        h.shockwave(p.position.clone(), 18, 24, 170, 0xffd27a);
      }
    } else if (h.mode === 'fly') {
      const boost = ctx.sprint;
      const sp = h.flyMove(dt, ctx, boost ? 78 : 27, boost ? 1.4 : 2.6);
      h.pose = sp > 16 ? 'flyFast' : sp > 3.5 ? 'fly' : 'hover';
      h.poseOpt = { phase: h.t * 2 };
      // sonic boom when breaking through
      if (sp > 62 && !this.boomed) {
        this.boomed = true;
        h.fx.ring(p.position.clone().setY(p.position.y + 1), 9, 0xdff4ff, 0.4);
        g.cameraController.shake(0.5);
        h.net('ring', p.position, null, { r: 9, c: 0xdff4ff });
      } else if (sp < 40) this.boomed = false;
      // dust kicked up when skimming the street
      if (sp > 20 && p.position.y < 6 && Math.random() < dt * 30) g.effects.dust(_v.copy(p.position).setY(0.1), 1);
      // landing: touch down while descending / hovering
      if (p.grounded && v.y < 0.5 && !ctx.up && (ctx.down || sp < 8) && h.t - this.takeoffT > 0.6) {
        h.setMode('ground');
        g.effects.dust(p.position, 6);
      }
      if (input.wasPressed('KeyQ') && this.use('slam', 1.2)) {
        this.diving = true;
        this.diveT = h.t;
        h.fx.sound.play('whooshLong', { pos: p.position, rate: 0.7 });
      }
    } else {
      h.groundMove(dt, ctx, 6, 17, 13);
      if (input.wasPressed('KeyQ') && p.grounded && this.use('slam', 1.6)) {
        p.punchT = 1;
        h.shockwave(p.position.clone(), 11, 16, 90, 0xffd27a);
      }
    }

    // holding a car overhead
    if (h.carried && (!h.pose || h.pose === 'hover')) h.pose = 'slam';

    // grab / drop a car
    if (input.wasPressed('KeyE')) {
      if (h.carried) h.dropCarried(false);
      else {
        let best = null;
        let bd = 7;
        for (const veh of g.vehicles.vehicles) {
          if (!veh.inWorld || veh.state === 'wrecked' || veh === p.vehicle) continue;
          const d = veh.position.distanceTo(p.position);
          if (d < bd) [best, bd] = [veh, d];
        }
        if (best && h.grab(best)) g.hud?.toast?.('Car lifted — LMB to throw, E to drop', 1.6);
      }
    }

    // LMB: throw the car / super punch
    if (input.wasMousePressed(0)) {
      if (h.carried) {
        const { dir } = h.aimRay();
        h.dropCarried(true, dir.add(_v2.set(0, 0.12, 0)).normalize());
        h.fx.sound.play('whooshLong', { pos: p.position, rate: 0.8 });
        p.punchT = 1;
        g.cameraController.shake(0.3);
      } else if (this.use('punch', 0.32)) this._punch(ctx);
    }

    // RMB: heat vision
    if (input.isMouseDown(2) && !h.carried) {
      h.faceCamera(dt);
      const head = p.model.bones.Head;
      const eye = head ? head.getWorldPosition(_v) : _v.copy(p.position).setY(p.position.y + 1.7);
      const { point, hit, dir } = h.aimPoint(260);
      _f.set(-dir.z, 0, dir.x).normalize().multiplyScalar(0.035);
      const eyeL = eye.clone().addScaledVector(dir, 0.12).add(_f);
      const eyeR = eye.clone().addScaledVector(dir, 0.12).sub(_f);
      h.fx.beam(eyeL, point);
      h.fx.beam(eyeR, point);
      if (Math.random() < 0.6) g.effects.sparks(point, hit?.normal || dir.clone().negate(), 2);
      this.beamTick -= dt;
      if (this.beamTick <= 0) {
        this.beamTick = 0.1;
        h.fx.flash(point, 0xff5020, 0.5);
        g.effects.flame(point);
        if (hit) h.hitAny(hit, 28, dir, { fling: 2, vehDmg: 14, impulse: 0.6 });
        h.net('beam', eye, point);
        g.npcs.alarm(point, 25);
      }
    }
  }

  _punch(ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    p.punchT = 1;
    const f = _f.set(Math.sin(p.facing), 0, Math.cos(p.facing));
    const c = _v.copy(p.position).addScaledVector(f, 1.6);
    let landed = false;
    for (const ped of g.npcs.peds) {
      if (!ped.active || !ped.alive || ped.pos.distanceTo(c) > 2.2) continue;
      h.damagePed(ped, 220, f, _v2.copy(f).multiplyScalar(24).setY(9));
      landed = true;
    }
    for (const veh of g.vehicles.vehicles) {
      if (!veh.inWorld || veh === p.vehicle || veh === h.carried) continue;
      if (veh.position.distanceTo(c) > 3.6) continue;
      h.damageVehicle(veh, 55, _v2.copy(f).multiplyScalar(veh.body.mass * (veh.spec.tank ? 3 : 16)).setY(veh.body.mass * 3), veh.position);
      g.effects.sparks(veh.position, f.clone().negate(), 10);
      landed = true;
    }
    for (const r of g.multiplayer.remotes.values()) {
      if (!r.dead && r.pos.distanceTo(c) < 2.4) {
        h.damageRemote(r, 70, 'punch');
        landed = true;
      }
    }
    h.fx.sound.play(landed ? 'punch' : 'whoosh', { pos: c, rate: landed ? 0.85 : 1.3 });
    if (landed) {
      g.cameraController.shake(0.45);
      h.fx.flash(c, 0xffe2a0, 0.6);
      g.npcs.alarm(c, 30);
    }
  }
}
