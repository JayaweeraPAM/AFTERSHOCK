import * as THREE from 'three';
import { Power } from './Power.js';
import { GROUPS } from '../utils/constants.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// Tether — web-swinger: pendulum web swinging from real building geometry, wall crawling with
// roof mantling, web shots (glue cars, pin people), web pull, web-zip and acrobatic melee / dive kick.
export class Swinger extends Power {
  constructor(hero) {
    super(hero);
    this.len = 0;
    this.wallN = new THREE.Vector3();
    this.wallPush = 0;
    this.crawlPh = 0;
    this.diving = false;
    this.combo = 0;
  }

  reset() {
    this.diving = false;
  }

  abilities() {
    const h = this.h;
    return [
      { key: 'Space/RMB', label: h.mode === 'swing' ? 'Release' : 'Swing', cd: 0 },
      { key: 'LMB', label: 'Web / combo', cd: this.cooldown('web') },
      { key: 'E', label: 'Web pull', cd: this.cooldown('pull') },
      { key: 'Q', label: 'Web-zip', cd: this.cooldown('zip') },
      { key: 'C', label: h.mode === 'wall' ? 'Let go' : 'Dive kick', cd: this.cooldown('dive') },
    ];
  }

  _hand() {
    const p = this.h.game.player;
    const hand = p.model.bones.RightHand;
    return hand ? hand.getWorldPosition(new THREE.Vector3()) : p.position.clone().setY(p.position.y + 1.6);
  }

  update(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const input = ctx.input;
    const v = p.body.velocity;
    const swingHeld = input.isDown('Space') || input.isMouseDown(2);

    if (h.mode === 'wall') this._wall(dt, ctx);
    else if (h.mode === 'swing') {
      if (!swingHeld || p.grounded) this._release(!p.grounded);
      else this._swing(dt, ctx);
    } else {
      if (this.diving) {
        h.pose = 'slam';
        if (p.grounded) {
          this.diving = false;
          h.shockwave(p.position.clone(), 7, 13, 70, 0x9ff0e6);
        }
      } else h.groundMove(dt, ctx, 6.5, 15, 15);
      // swing: hold Space in the air (after the jump) or RMB anywhere
      const airborne = !p.grounded && h.t - (h._jumpT || 0) > 0.18;
      if ((input.isDown('Space') && airborne) || input.wasMousePressed(2) || (input.isMouseDown(2) && airborne)) {
        if (p.grounded) {
          v.y = 11;
          p.grounded = false;
        }
        this._attach(ctx);
      }
      this._tryWall(dt, ctx);
      if (!p.grounded && input.wasPressed('KeyC') && this.use('dive', 0.8)) {
        this.diving = true;
        _v.copy(ctx.fwd).multiplyScalar(22);
        v.x = _v.x;
        v.z = _v.z;
        v.y = -26;
      }
    }

    // LMB: close target -> acrobatic combo, else a web shot
    if (input.wasMousePressed(0) && this.use('web', 0.22)) {
      const near = h.pickTarget(3.2, 0.3, p.position.clone().setY(p.position.y + 1.1));
      if (near && near.kind !== 'vehicle') this._melee(near, ctx);
      else this._webShot();
    }
    // E: web pull
    if (input.wasPressed('KeyE') && this.use('pull', 0.6)) this._pull();
    // Q: web-zip to the aim point
    if (input.wasPressed('KeyQ') && this.use('zip', 0.9)) this._zip();
  }

  // ---- swinging ----------------------------------------------------------------------------------
  _attach(ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const v = p.body.velocity;
    const from = p.position.clone().setY(p.position.y + 1.4);
    // prefer the direction of travel when moving fast, else the camera's heading
    const hv = _d.set(v.x, 0, v.z);
    const base = hv.lengthSq() > 25 ? hv.normalize().clone() : ctx.fwd.clone();
    const right = new THREE.Vector3(-base.z, 0, base.x);
    let best = null;
    for (const elev of [0.95, 0.75, 1.15, 0.55]) {
      for (const side of [0, 0.4, -0.4, 0.8, -0.8]) {
        const dir = base.clone().multiplyScalar(Math.cos(elev)).addScaledVector(UP, Math.sin(elev)).addScaledVector(right, side).normalize();
        const hit = g.physics.raycast(from, _v.copy(from).addScaledVector(dir, 80), GROUPS.STATIC);
        if (!hit || hit.distance < 7) continue;
        const pt = new THREE.Vector3(hit.hitPointWorld.x, hit.hitPointWorld.y, hit.hitPointWorld.z);
        if (pt.y < from.y + 4) continue;
        best = pt;
        break;
      }
      if (best) break;
    }
    if (!best) return false;
    h.anchor = best;
    h.fx.sound.play('whoosh', { pos: p.position, rate: 1.5 });
    this.len = best.distanceTo(p.position) * 0.96;
    h.setMode('swing');
    h.net('web', this._hand(), best);
    return true;
  }

  _swing(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const v = p.body.velocity;
    const A = h.anchor;
    h.antiGrav = 0;
    // pump: steer / accelerate along the swing
    _v.copy(ctx.fwd).multiplyScalar(ctx.f).addScaledVector(ctx.right, ctx.r);
    v.x += _v.x * 11 * dt;
    v.z += _v.z * 11 * dt;
    // rope: never long enough to drag along the street (bottom of the arc >= 3 m), reel in a little
    // while pumping, and climb the line when hanging almost still
    const maxLen = Math.max(6, A.y - 3);
    if (this.len > maxLen) this.len = Math.max(maxLen, this.len - 16 * dt);
    const slow = Math.hypot(v.x, v.y, v.z) < 5;
    this.len = Math.max(5, this.len - (slow ? 7 : ctx.f > 0 ? 2.5 : 0.6) * dt);
    // rope constraint: no stretching beyond its length
    const pos = p.body.position;
    _d.set(pos.x - A.x, pos.y - A.y, pos.z - A.z);
    const dist = _d.length();
    if (dist > this.len) {
      _d.divideScalar(dist);
      const radial = v.x * _d.x + v.y * _d.y + v.z * _d.z;
      if (radial > 0) {
        v.x -= _d.x * radial;
        v.y -= _d.y * radial;
        v.z -= _d.z * radial;
      }
      pos.x = A.x + _d.x * this.len;
      pos.y = A.y + _d.y * this.len;
      pos.z = A.z + _d.z * this.len;
    }
    // swung past the anchor or about to hit the ground
    if (A.y < pos.y + 1) return this._release(true);
    const hs = Math.hypot(v.x, v.z);
    if (hs > 1) h.face(dt, v.x, v.z, 8);
    const sp = Math.hypot(v.x, v.y, v.z);
    h.tPitch = THREE.MathUtils.clamp(sp / 40, 0, 0.6);
    h.tRoll = THREE.MathUtils.clamp(-ctx.r * 0.3, -0.4, 0.4);
    h.pose = 'swing';
    h.poseOpt = { anchor: A };
    h.fx.web('local', this._hand(), A, 0.05);
    if ((this._netT = (this._netT || 0) - dt) <= 0) {
      this._netT = 0.2;
    }
  }

  _release(fling) {
    const h = this.h;
    const v = h.game.player.body.velocity;
    h.setMode('ground');
    if (fling) {
      v.x *= 1.12;
      v.z *= 1.12;
      v.y = Math.max(v.y, 0) + 6;
    }
  }

  // ---- wall crawling -----------------------------------------------------------------------------
  _tryWall(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    if (ctx.f < 0.3 || this.diving) {
      this.wallPush = 0;
      return;
    }
    const from = p.position.clone().setY(p.position.y + 1.1);
    const dir = _v2.copy(ctx.fwd).multiplyScalar(ctx.f).addScaledVector(ctx.right, ctx.r).normalize();
    const hit = g.physics.raycast(from, _v.copy(from).addScaledVector(dir, 0.95), GROUPS.STATIC);
    if (!hit || Math.abs(hit.hitNormalWorld.y) > 0.3) {
      this.wallPush = 0;
      return;
    }
    this.wallPush += dt;
    if (!p.grounded || this.wallPush > 0.22) {
      this.wallN.set(hit.hitNormalWorld.x, 0, hit.hitNormalWorld.z).normalize();
      h.setMode('wall');
      this.wallPush = 0;
    }
  }

  _wall(dt, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const v = p.body.velocity;
    const n = this.wallN;
    h.antiGrav = 1;
    h.tPitch = 0;
    h.tRoll = 0;
    const right = _d.set(n.z, 0, -n.x); // character's right while facing the wall (-n)
    v.x = right.x * ctx.r * 5 - n.x * 2;
    v.z = right.z * ctx.r * 5 - n.z * 2;
    v.y = ctx.f * 6.5;
    p.facing = Math.atan2(-n.x, -n.z);
    this.crawlPh += dt * (Math.abs(ctx.f) + Math.abs(ctx.r)) * 7;
    h.pose = 'crawl';
    h.poseOpt = { phase: this.crawlPh };
    const input = ctx.input;
    // wall still there?
    const from = p.position.clone().setY(p.position.y + 1.1);
    const hit = g.physics.raycast(from, _v.copy(from).addScaledVector(n, -1.3), GROUPS.STATIC);
    if (!hit) {
      // over the top edge: mantle onto the roof
      h.setMode('ground');
      v.set(-n.x * 4.5, 9, -n.z * 4.5);
      return;
    }
    if (input.wasPressed('Space')) {
      h.setMode('ground');
      v.set(n.x * 10, 9, n.z * 10);
      h._jumpT = h.t;
      return;
    }
    if (input.wasPressed('KeyC') || (p.grounded && ctx.f < -0.2)) {
      h.setMode('ground');
      v.set(n.x * 3, 0, n.z * 3);
    }
  }

  // ---- attacks -----------------------------------------------------------------------------------
  _webShot() {
    const h = this.h;
    const g = h.game;
    const hand = this._hand();
    const tgt = h.pickTarget(70, 0.975);
    const aim = tgt ? tgt.pos : h.aimPoint(90).point;
    const dir = aim.clone().sub(hand).normalize();
    h.game.player.punchT = 0.6;
    h.fx.shoot(hand, dir.clone().multiplyScalar(85), {
      life: 1.2,
      trailKey: `ws${Math.random()}`,
      trailFrom: hand,
      onHit: (hit) => {
        if (hit.ped) {
          h.damagePed(hit.ped, 22, dir, _v2.copy(dir).multiplyScalar(4).setY(2));
          hit.ped.startFlee?.(hit.point, 6, true);
        } else if (hit.vehicle) {
          h.webbed.push({ v: hit.vehicle, t: 4.5 });
          h.damageVehicle(hit.vehicle, 5);
          g.hud?.toast?.('Car webbed!', 1);
        } else if (hit.remote) h.damageRemote(hit.remote, 18, 'web');
        g.effects.dust(hit.point, 3, 0xeef8f6);
      },
    });
    h.net('web', hand, aim);
  }

  _pull() {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const t = h.pickTarget(45, 0.93);
    if (!t) return;
    const hand = this._hand();
    h.fx.web('pull', hand, t.pos, 0.25);
    h.fx.sound.play('whoosh', { pos: hand, rate: 1.2 });
    h.net('web', hand, t.pos);
    const toMe = _v.copy(p.position).sub(t.pos).setY(0).normalize();
    if (t.kind === 'ped') h.damagePed(t.obj, 10, toMe, _v2.copy(toMe).multiplyScalar(15).setY(5));
    else if (t.kind === 'vehicle') h.damageVehicle(t.obj, 5, _v2.copy(toMe).multiplyScalar(t.obj.body.mass * (t.obj.spec.tank ? 1 : 11)).setY(t.obj.body.mass * 2));
    else if (t.kind === 'remote') h.damageRemote(t.obj, 10, 'pull');
  }

  _zip() {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    const { point, hit, dir } = h.aimPoint(95);
    if (!hit) return;
    const hand = this._hand();
    h.fx.web('zip', hand, point, 0.3);
    h.fx.sound.play('whooshLong', { pos: hand, rate: 1.2 });
    h.net('web', hand, point);
    const v = p.body.velocity;
    v.set(dir.x * 36, dir.y * 36 + 5, dir.z * 36);
    p.grounded = false;
    h._jumpT = h.t;
    if (h.mode === 'wall' || h.mode === 'swing') h.setMode('ground');
  }

  _melee(t, ctx) {
    const h = this.h;
    const g = h.game;
    const p = g.player;
    this.combo = (this.combo + 1) % 3;
    p.punchT = 1;
    const dir = _v.copy(t.pos).sub(p.position).setY(0).normalize();
    h.face(1, dir.x, dir.z, 60);
    const fin = this.combo === 2;
    h.fx.sound.play('punch', { pos: t.pos, rate: fin ? 0.8 : 1.1 });
    if (t.kind === 'ped') h.damagePed(t.obj, fin ? 90 : 45, dir, _v2.copy(dir).multiplyScalar(fin ? 13 : 4).setY(fin ? 7 : 2));
    else if (t.kind === 'remote') h.damageRemote(t.obj, fin ? 45 : 25, 'melee');
    if (fin) {
      // flip kick: hop and spin
      p.body.velocity.y = 6;
      h.fx.flash(t.pos, 0x9ff0e6, 0.4);
    }
    g.cameraController.shake(fin ? 0.35 : 0.15);
  }
}
