import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GROUPS } from '../utils/constants.js';
import { damp, angleDelta } from '../utils/math.js';
import { HEROES, HERO_IDS } from './heroDefs.js';
import { BEACH } from '../world/Beach.js';
import { HeroFx } from './HeroFx.js';
import { tickCostumes } from './HeroCostume.js';
import { HeroHud } from './HeroHud.js';
import { Flyer } from './Flyer.js';
import { Swinger } from './Swinger.js';
import { Storm } from './Storm.js';

const POWERS = { flyer: Flyer, swinger: Swinger, storm: Storm };
const MAX_ALT = 230;
const HIPS = 0.95;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

// Superhero layer on top of the normal player. Inactive (id = null) = the ordinary game, untouched.
// When a hero is chosen: costume look, power set (Flyer / Swinger / Storm), movement modes
// ground | fly | swing | wall, near-invulnerability, hero HUD, camera, phone layout and multiplayer sync.
// Driving cars, missions, garage etc. keep working exactly as before (F enters a car as usual).
export class HeroManager {
  constructor(game) {
    this.game = game;
    this.fx = new HeroFx(game);
    this.hud = new HeroHud();
    this.id = null;
    this.def = null;
    this.power = null;
    this.mode = 'ground';
    this.energy = 1;
    this.antiGrav = 0;
    this.pitch = 0;
    this.roll = 0;
    this.tPitch = 0;
    this.tRoll = 0;
    this.anchor = null;
    this.carried = null;
    this.thrown = [];
    this.webbed = [];
    this.damageScale = 0.1; // power fantasy: normal weapons barely scratch a hero
    this.t = 0;
    this.pose = null;
    this.poseOpt = null;
    this.speed = 0;
    this._netT = 0;
    const player = game.player;
    player.hero = this;
    // cancel gravity on the player capsule while flying / crawling (every physics sub-step)
    const world = game.physics.world;
    world.addEventListener('preStep', () => {
      const b = player.body;
      if (this.antiGrav > 0 && b.world) b.force.y += b.mass * -world.gravity.y * this.antiGrav;
    });
    const saved = localStorage.getItem('streetline.hero');
    if (HEROES[saved]) this.setHero(saved, false);
  }

  get active() {
    const p = this.game.player;
    return !!this.id && !p.vehicle && !p.dead;
  }

  get label() {
    return this.def ? `${this.def.name} (${this.def.title})` : 'Off';
  }

  cycle() {
    const ids = [null, ...HERO_IDS];
    this.setHero(ids[(ids.indexOf(this.id) + 1) % ids.length]);
  }

  setHero(id, announce = true) {
    this._leaveMode();
    this.id = HEROES[id] ? id : null;
    this.def = this.id ? HEROES[this.id] : null;
    localStorage.setItem('streetline.hero', this.id || '');
    const p = this.game.player;
    p.setLook(this.def ? this.def.look : p.civilianLook);
    this.power = this.def ? new POWERS[this.def.kind](this) : null;
    this.energy = 1;
    if (announce) this.game.hud?.toast?.(this.def ? `🦸 ${this.def.name} — ${this.def.title}` : 'Superhero off', 2);
  }

  // ---- per frame (Player.update delegates here while a hero is chosen, alive and on foot) ----------
  update(dt, cameraYaw) {
    const g = this.game;
    const p = g.player;
    this.t += dt;
    this.power.cool(dt);
    const ctx = this._ctx(cameraYaw);
    this.pose = null;
    this.poseOpt = null;
    this.power.update(dt, ctx);

    const v = p.body.velocity;
    // altitude ceiling + keep inside the city (edge walls are only 50 m tall)
    if (p.body.position.y > MAX_ALT && v.y > 0) v.y = 0;
    const lim = BEACH.shore - 1; // the beach is in reach, the open sea isn't
    for (const k of ['x', 'z']) {
      if (Math.abs(p.body.position[k]) > lim) v[k] = -Math.sign(p.body.position[k]) * Math.max(4, Math.abs(v[k]) * 0.3);
    }

    const hSpeed = Math.hypot(v.x, v.z);
    p.hSpeed = hSpeed;
    this.speed = Math.hypot(v.x, v.y, v.z);
    this.pitch += (this.tPitch - this.pitch) * damp(7, dt);
    this.roll += (this.tRoll - this.roll) * damp(6, dt);

    const m = p.model;
    const air = this.mode !== 'ground';
    m.noLand = air;
    m.animate(dt, air ? 0 : hSpeed, air || p.grounded);
    if (this.pose) m.heroPose(this.pose, this.poseOpt);
    // flying the body is horizontal, so the cape's natural hang already trails behind: little lift
    m.capeFlow = this.mode === 'fly' ? 0.08 + 0.12 * Math.min(1, this.speed / 60) : Math.min(1, air ? this.speed / 45 : hSpeed / 14);
    m.setWeapon(null);
    p.weaponName = null;
    if (p.punchT > 0) {
      p.punchT = Math.max(0, p.punchT - dt * 4);
      m.punchPose(1 - p.punchT);
    }
    const step = Math.floor(m.phase / Math.PI);
    if (step !== p._lastStep) {
      p._lastStep = step;
      if (!air && p.grounded && hSpeed > 0.6) p.events?.emit('footstep', { speed: hSpeed });
    }
    m.applyPose();
  }

  // runs after the vehicles' AI (so web-glue / carried cars win) and before the physics step
  lateUpdate(dt) {
    const g = this.game;
    tickCostumes(dt);
    this.fx.update(dt);
    const p = g.player;
    if (!this.active) {
      if (this.carried) this.dropCarried(false);
      this.fx.sound.loop('crackle', false);
      this.antiGrav = 0;
      this.tPitch = this.tRoll = 0;
      this.pitch = this.roll = 0;
      if (this.mode !== 'ground') this._leaveMode();
    }
    g.cameraController.heroCam = this.active ? { mode: this.mode, speed: this.speed } : null;
    this.hud.update(this.active ? this : null, g);

    // carried car rides above the hero's head
    const c = this.carried;
    if (c) {
      const b = c.body;
      const pos = p.body.position;
      b.position.set(pos.x, pos.y + 2.2 + c.spec.size[1] * 0.5, pos.z);
      b.velocity.copy(p.body.velocity);
      b.angularVelocity.set(0, 0, 0);
      b.quaternion.setFromEuler(0, p.facing + Math.PI / 2, 0);
    }
    // thrown cars: crush peds, wreck on impact
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const th = this.thrown[i];
      th.t -= dt;
      const vb = th.v.body;
      const sp = vb.velocity.length();
      for (const ped of g.npcs.peds) {
        if (!ped.active || !ped.alive) continue;
        if (ped.pos.distanceTo(th.v.position) < 2.6 && sp > 6) {
          this.damagePed(ped, 250, _v.set(vb.velocity.x, 0, vb.velocity.z).normalize(), _v2.set(vb.velocity.x * 0.5, 7, vb.velocity.z * 0.5));
        }
      }
      if (th.last - sp > 14) {
        th.v.damage(140, 'player');
        g.effects.dust(th.v.position, 10);
        g.cameraController.shake(Math.max(0, 0.8 - g.camera.position.distanceTo(th.v.position) / 60));
        this.thrown.splice(i, 1);
        continue;
      }
      th.last = sp;
      if (th.t <= 0) this.thrown.splice(i, 1);
    }
    // web-glued cars: wheels stuck
    for (let i = this.webbed.length - 1; i >= 0; i--) {
      const w = this.webbed[i];
      w.t -= dt;
      const vb = w.v.body;
      const k = Math.exp(-6 * dt);
      vb.velocity.x *= k;
      vb.velocity.z *= k;
      w.v.controls.throttle = 0;
      w.v.controls.brake = 1;
      if (w.t <= 0) this.webbed.splice(i, 1);
    }
  }

  // body tilt (flight / swing) about the hips; called from Player.sync
  orientModel(group) {
    if (Math.abs(this.pitch) < 1e-3 && Math.abs(this.roll) < 1e-3) return;
    group.rotation.x = this.pitch;
    group.rotation.z = this.roll;
    _e.set(this.pitch, group.rotation.y, this.roll, 'YXZ');
    _v.set(0, HIPS, 0).applyEuler(_e);
    group.position.y += HIPS - _v.y;
    group.position.x -= _v.x;
    group.position.z -= _v.z;
  }

  // ---- shared movement ---------------------------------------------------------------------------
  _ctx(cameraYaw) {
    const g = this.game;
    const input = g.input;
    let f = input.axis('KeyS', 'KeyW');
    let r = input.axis('KeyA', 'KeyD');
    const an = input.analog;
    if (an && Math.hypot(an.mx, an.my) > 0.12) {
      f = an.my;
      r = an.mx;
    }
    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    const pitch = g.cameraController.pitch;
    const cp = Math.cos(pitch);
    return {
      input,
      f,
      r,
      // camera look direction (3D) and flat basis
      look: new THREE.Vector3(-sin * cp, -Math.sin(pitch), -cos * cp),
      fwd: new THREE.Vector3(-sin, 0, -cos),
      right: new THREE.Vector3(cos, 0, -sin),
      up: input.isDown('Space') ? 1 : 0,
      down: input.isDown('KeyC') ? 1 : 0, // C, not Ctrl: Ctrl+W would close the browser tab
      sprint: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
    };
  }

  // on-foot hero running / super jump (same feel as the normal player, faster)
  groundMove(dt, ctx, walk, run, jumpV) {
    const p = this.game.player;
    const v = p.body.velocity;
    this.antiGrav = 0;
    this.tPitch = 0;
    this.tRoll = 0;
    const move = _v.copy(ctx.fwd).multiplyScalar(ctx.f).addScaledVector(ctx.right, ctx.r);
    if (move.lengthSq() > 1) move.normalize();
    const speed = ctx.sprint ? run : walk;
    const k = damp(p.grounded ? 14 : 3, dt);
    v.x += (move.x * speed - v.x) * k;
    v.z += (move.z * speed - v.z) * k;
    if (p.grounded && p.jumpCooldown === 0 && ctx.input.wasPressed('Space')) {
      v.y = jumpV;
      p.jumpCooldown = 0.3;
      p.grounded = false;
      this._jumpT = this.t;
    }
    if (move.lengthSq() > 0.0001) this.face(dt, move.x, move.z, 12);
    return move;
  }

  // free 3D flight relative to the camera; returns the commanded speed fraction
  flyMove(dt, ctx, speed, accel = 3) {
    const p = this.game.player;
    const v = p.body.velocity;
    this.antiGrav = 1;
    const want = _v.copy(ctx.look).multiplyScalar(ctx.f).addScaledVector(ctx.right, ctx.r);
    want.y += (ctx.up - ctx.down) * 0.8;
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar(speed);
    const k = damp(want.lengthSq() > 0.01 ? accel : 4, dt);
    v.x += (want.x - v.x) * k;
    v.y += (want.y - v.y) * k;
    v.z += (want.z - v.z) * k;
    // don't smash into facades at full speed: slide along them
    const sp = Math.hypot(v.x, v.y, v.z);
    if (sp > 12) {
      _dir.set(v.x, v.y, v.z).divideScalar(sp);
      const from = _v2.set(p.body.position.x, p.body.position.y + 0.9, p.body.position.z);
      const hit = this.game.physics.raycast(from, _v.copy(from).addScaledVector(_dir, sp * 0.12 + 1), GROUPS.STATIC);
      if (hit) {
        const n = hit.hitNormalWorld;
        const into = v.x * n.x + v.y * n.y + v.z * n.z;
        if (into < 0) {
          v.x -= n.x * into;
          v.y -= n.y * into;
          v.z -= n.z * into;
        }
      }
    }
    // body: lean into the direction of travel
    const hs = Math.hypot(v.x, v.z);
    const fast = Math.min(1, sp / 30);
    if (hs > 1.5) this.face(dt, v.x, v.z, 5);
    const climb = Math.atan2(v.y, Math.max(hs, 0.1));
    this.tPitch = sp > 3 ? THREE.MathUtils.clamp(fast * 1.45 - climb * fast * 0.9, -0.4, 1.5) : 0.12;
    this.tRoll = THREE.MathUtils.clamp(-ctx.r * 0.45 * fast, -0.6, 0.6);
    return sp;
  }

  face(dt, x, z, rate) {
    const p = this.game.player;
    p.facing += angleDelta(p.facing, Math.atan2(x, z)) * damp(rate, dt);
  }

  faceCamera(dt) {
    const yaw = this.game.cameraController.yaw;
    this.face(dt, -Math.sin(yaw), -Math.cos(yaw), 18);
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'ground') {
      this.antiGrav = 0;
      this.anchor = null;
      this.tPitch = this.tRoll = 0;
    }
  }

  _leaveMode() {
    this.mode = 'ground';
    this.antiGrav = 0;
    this.anchor = null;
    this.tPitch = this.tRoll = this.pitch = this.roll = 0;
    this.power?.reset?.();
  }

  // ---- aiming / targets --------------------------------------------------------------------------
  // camera ray starting at the hero's depth (nothing between camera and hero gets hit)
  aimRay() {
    const g = this.game;
    const cam = g.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    const p = g.player.position;
    _v.set(p.x, p.y + 1.4, p.z).sub(cam.position);
    const origin = cam.position.clone().addScaledVector(dir, Math.max(0, _v.dot(dir)));
    return { origin, dir };
  }

  aimPoint(range = 200) {
    const { origin, dir } = this.aimRay();
    const hit = this.game.hitscan(origin, dir, range);
    return { point: hit ? hit.point : origin.clone().addScaledVector(dir, range), hit, dir };
  }

  // nearest valid target inside a cone around the camera aim: { kind, obj, pos }
  pickTarget(range = 80, cone = 0.96, from = null) {
    const g = this.game;
    const { origin, dir } = this.aimRay();
    const o = from || origin;
    let best = null;
    let bestScore = -Infinity;
    const consider = (kind, obj, pos) => {
      _v.subVectors(pos, o);
      const d = _v.length();
      if (d > range || d < 0.5) return;
      const c = _v.dot(dir) / d;
      if (c < cone) return;
      const score = c * 2 - d / range;
      if (score > bestScore) {
        bestScore = score;
        best = { kind, obj, pos: pos.clone() };
      }
    };
    for (const ped of g.npcs.peds) if (ped.active && ped.alive) consider('ped', ped, _v2.copy(ped.pos).setY(ped.pos.y + 1.1));
    for (const v of g.vehicles.vehicles) if (v.inWorld && v !== this.carried && v.state !== 'wrecked') consider('vehicle', v, _v2.copy(v.position));
    for (const r of g.multiplayer.remotes.values()) if (!r.dead) consider('remote', r, _v2.copy(r.pos).setY(r.pos.y + 1.1));
    return best;
  }

  // ---- damage ------------------------------------------------------------------------------------
  damagePed(ped, dmg, dir, fling = null) {
    const g = this.game;
    const wasAlive = ped.alive;
    g.npcs.damage(ped, dmg, 'player', dir);
    if (fling) ped.fling(fling);
    if (wasAlive) g.events.emit('crime', { type: ped.isPolice ? 'shootCop' : 'assault', pos: ped.pos.clone() });
  }

  damageVehicle(v, dmg, impulse = null, point = null) {
    const g = this.game;
    if (v === g.player.vehicle) return;
    v.damage(dmg, 'player');
    if (impulse) {
      v.body.wakeUp();
      v.body.applyImpulse(new CANNON.Vec3(impulse.x, impulse.y, impulse.z), point ? new CANNON.Vec3(point.x, point.y, point.z) : v.body.position);
    }
    if (v.homeRole === 'police') g.events.emit('crime', { type: 'attackCopCar', pos: v.position.clone() });
    else if (v.driver === 'ai') g.events.emit('crime', { type: 'shootVehicle', pos: v.position.clone() });
  }

  damageRemote(r, dmg, kind = 'power') {
    this.game.multiplayer.sendHeroHit(r, dmg, kind);
  }

  // generic hit dispatch for a Game.hitscan / pickTarget result
  hitAny(hit, dmg, dir, { fling = 6, vehDmg = dmg * 0.4, impulse = 8 } = {}) {
    if (!hit) return;
    if (hit.ped || hit.kind === 'ped') {
      const ped = hit.ped || hit.obj;
      this.damagePed(ped, dmg, dir, _v2.set(dir.x * fling, 3 + fling * 0.25, dir.z * fling));
    } else if (hit.vehicle || hit.kind === 'vehicle') {
      const v = hit.vehicle || hit.obj;
      this.damageVehicle(v, vehDmg, _v2.copy(dir).multiplyScalar(v.body.mass * impulse), hit.point || v.position);
    } else if (hit.remote || hit.kind === 'remote') {
      this.damageRemote(hit.remote || hit.obj, dmg);
    } else if (hit.target?.onHit) hit.target.onHit(dmg, 'player', hit);
  }

  // radial blast without self-damage: flings peds, shoves / damages cars, hits remote players
  shockwave(pos, radius, force, dmg, color = 0xffffff, net = true) {
    const g = this.game;
    this.fx.ring(pos, radius, color);
    this.fx.flash(_v.copy(pos).setY(pos.y + 1), color, 1.4);
    for (let i = 0; i < 24; i++) g.effects.dust(_v.set(pos.x + Math.cos(i / 3.82) * radius * 0.4, pos.y + 0.2, pos.z + Math.sin(i / 3.82) * radius * 0.4), 1);
    g.cameraController.shake(Math.max(0, 1.1 - g.camera.position.distanceTo(pos) / 50));
    g.npcs.alarm(pos, radius * 4);
    for (const ped of g.npcs.peds) {
      if (!ped.active) continue;
      const d = ped.pos.distanceTo(pos);
      if (d > radius) continue;
      const k = 1 - d / radius;
      _dir.subVectors(ped.pos, pos).setY(0).normalize();
      if (ped.alive) this.damagePed(ped, dmg * k, _dir, _v2.copy(_dir).multiplyScalar(force * k).setY(force * 0.5 * k + 2));
      else ped.fling(_v2.copy(_dir).multiplyScalar(force * k).setY(force * 0.5 * k + 2));
    }
    for (const v of g.vehicles.vehicles) {
      if (!v.inWorld || v === g.player.vehicle || v === this.carried) continue;
      const d = v.position.distanceTo(pos);
      if (d > radius * 1.2) continue;
      const k = 1 - d / (radius * 1.2);
      _dir.subVectors(v.position, pos).normalize();
      const tank = v.spec.tank ? 0.25 : 1;
      this.damageVehicle(v, dmg * 0.6 * k, _v2.set(_dir.x, Math.abs(_dir.y) + 0.7, _dir.z).multiplyScalar(v.body.mass * force * 0.6 * k * tank));
    }
    for (const r of g.multiplayer.remotes.values()) {
      if (r.dead) continue;
      const d = r.pos.distanceTo(pos);
      if (d < radius) this.damageRemote(r, dmg * (1 - d / radius), 'shock');
    }
    if (net) this.net('ring', pos, null, { r: radius, c: color });
  }

  // ---- carrying (Aegis) --------------------------------------------------------------------------
  grab(v) {
    if (this.carried || !v) return false;
    v.driver = null;
    v.controls.throttle = 0;
    v.controls.brake = 0;
    v.body.type = CANNON.Body.KINEMATIC;
    v.body.wakeUp();
    this.carried = v;
    return true;
  }

  dropCarried(throwIt, dir = null) {
    const v = this.carried;
    if (!v) return;
    this.carried = null;
    v.body.type = CANNON.Body.DYNAMIC;
    v.body.wakeUp();
    if (throwIt && dir) {
      v.body.velocity.set(dir.x * 42, dir.y * 42 + 5, dir.z * 42);
      v.body.angularVelocity.set((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3);
      this.thrown.push({ v, t: 4, last: 42 });
      this.game.events.emit('crime', { type: 'shootVehicle', pos: v.position.clone() });
    }
  }

  // ---- multiplayer -------------------------------------------------------------------------------
  // broadcast a visual effect so other players see our powers
  net(f, a, b = null, extra = {}) {
    const r = (x) => +x.toFixed(2);
    const m = { t: 'e', k: 'hfx', f, a: [r(a.x), r(a.y), r(a.z)], ...extra };
    if (b) m.b = [r(b.x), r(b.y), r(b.z)];
    this.game.multiplayer._send(m);
  }

  // remote hero effect replay (visual only; damage is resolved by the attacker + server)
  replay(m) {
    if (!Array.isArray(m.a)) return;
    const a = new THREE.Vector3(...m.a);
    const b = Array.isArray(m.b) ? new THREE.Vector3(...m.b) : null;
    const g = this.game;
    if (m.f === 'bolt' && b) this.fx.bolt(a, b, { color: m.c ?? 0x9ad8ff });
    else if (m.f === 'beam' && b) {
      (this._remoteBeams ||= new Map()).set(m.id, { a, b, until: performance.now() / 1000 + 0.15 });
    } else if (m.f === 'ring') {
      this.fx.ring(a, Math.min(40, +m.r || 8), m.c ?? 0xffffff);
      g.effects.dust(a, 8);
      g.cameraController.shake(Math.max(0, 0.9 - g.camera.position.distanceTo(a) / 50));
      g.npcs.alarm(a, 40);
    } else if (m.f === 'web' && b) this.fx.web(`n${m.id}${Math.random()}`, a, b, 0.25);
    else if (m.f === 'flash') this.fx.flash(a, m.c ?? 0x9ad8ff, 1);
  }

  // called each frame by Multiplayer for remote heroes' continuous effects
  remoteFx() {
    if (!this._remoteBeams) return;
    for (const [id, bm] of this._remoteBeams) {
      if (bm.until < performance.now() / 1000) this._remoteBeams.delete(id);
      else this.fx.beam(bm.a, bm.b);
    }
  }
}
