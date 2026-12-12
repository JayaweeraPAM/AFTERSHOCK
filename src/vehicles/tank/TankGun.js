import * as THREE from 'three';
import { GROUPS } from '../../utils/constants.js';

// Main gun of a tank: reload, firing (muzzle flash, smoke, dust, recoil impulse, camera shake),
// pooled ballistic shells (segment raycasts each frame against the world, vehicles, peds and remote
// players' vehicles) and impact explosions.
//
// Only the shooter's client resolves impacts. Multiplayer: the fire event goes to the server
// (validated: in a tank, reload, position), other clients replay a visual-only shell; the impact is
// reported to the server, which validates it against the shot and applies damage to other players.

export const SHELL_SPEED = 340; // m/s (slowed from real APFSDS so the tracer is visible)
export const SHELL_GRAVITY = 9.8;
export const SHELL_MAX_TIME = 6;
export const RELOAD_TIME = 4;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

// Pooled shell visuals: one bright tracer streak per shell (no per-shot allocations).
class ShellPool {
  constructor(scene, size = 24) {
    const geo = new THREE.CylinderGeometry(0.05, 0.05, 1, 6, 1, true).rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.free = [];
    for (let i = 0; i < size; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.frustumCulled = true;
      scene.add(m);
      this.free.push(m);
    }
  }
  get() {
    return this.free.pop() || null;
  }
  put(m) {
    m.visible = false;
    this.free.push(m);
  }
}

let pool = null;

export class TankGun {
  constructor(game) {
    this.game = game;
    pool ||= new ShellPool(game.scene);
    this.shells = []; // { pos, vel, t, mesh, owner, visualOnly, shotId }
  }

  // Muzzle effects shared by local and remote firing. pos/dir: world space.
  static muzzleFX(game, pos, dir, hullPos) {
    const fx = game.effects;
    for (let i = 0; i < 18; i++) {
      _d.copy(dir).multiplyScalar(14 + Math.random() * 16).add(_b.set((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6));
      fx.fire.emit(pos, _d, { life: 0.07 + Math.random() * 0.06, size: 1.8, endSize: 0.6, color: Math.random() < 0.5 ? 0xffe6a0 : 0xff9a30, drag: 6 });
    }
    // side blast from the muzzle brake + lingering smoke cloud
    for (let i = 0; i < 26; i++) {
      _d.set(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 6).addScaledVector(dir, 4 + Math.random() * 6);
      fx.smoke.emit(pos, _d, { life: 1.6 + Math.random() * 1.6, size: 1.2, endSize: 5.5, color: 0x9d9890, alpha: 0.55, drag: 1.6, gravity: -0.4 });
    }
    // ground dust kicked up by the overpressure
    if (hullPos) {
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2;
        _a.set(hullPos.x + Math.cos(a) * 3.5, hullPos.y - 0.5, hullPos.z + Math.sin(a) * 3.5);
        _d.set(Math.cos(a) * (3 + Math.random() * 4), 0.6 + Math.random(), Math.sin(a) * (3 + Math.random() * 4));
        fx.smoke.emit(_a, _d, { life: 1.2 + Math.random(), size: 1, endSize: 4, color: 0xa89c86, alpha: 0.45, drag: 2 });
      }
    }
    fx.muzzleLight.position.copy(pos);
    fx.muzzleTime = 0.09;
    const camDist = game.camera.position.distanceTo(pos);
    game.cameraController.shake(Math.max(0, 0.9 - camDist / 60));
    game.audio.explosion(Math.max(8, camDist));
    game.npcs.alarm(pos, 60);
  }

  // Launch a shell. owner: the firing Vehicle (local) or null (remote, visual only).
  spawn(pos, dir, owner, visualOnly = false) {
    const mesh = pool.get();
    const s = { pos: pos.clone(), vel: dir.clone().multiplyScalar(SHELL_SPEED), t: 0, mesh, owner, visualOnly };
    if (mesh) {
      mesh.visible = true;
      mesh.scale.set(1, 1, 9);
      mesh.position.copy(pos);
    }
    this.shells.push(s);
    return s;
  }

  update(dt) {
    const g = this.game;
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      _a.copy(s.pos);
      s.vel.y -= SHELL_GRAVITY * dt;
      _b.copy(s.pos).addScaledVector(s.vel, dt);
      s.t += dt;
      const seg = _b.distanceTo(_a);
      _d.subVectors(_b, _a).normalize();
      const hit = this._trace(_a, _d, seg, s);
      if (hit || s.t > SHELL_MAX_TIME || _b.y < -2) {
        if (hit) this._impact(s, hit);
        if (s.mesh) pool.put(s.mesh);
        this.shells.splice(i, 1);
        continue;
      }
      s.pos.copy(_b);
      if (s.mesh) {
        s.mesh.position.copy(_b).addScaledVector(_d, -4.5);
        s.mesh.quaternion.copy(_q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP.clone().set(0, 0, 1), _d));
      }
    }
  }

  _trace(from, dir, len, shell) {
    const g = this.game;
    let hit = g.hitscan(from, dir, len, GROUPS.STATIC | GROUPS.VEHICLE);
    if (hit?.vehicle && hit.vehicle === shell.owner) hit = null; // own hull at the muzzle
    // remote players' vehicles have no physics bodies here: oriented-box test
    const rv = g.multiplayer.raycastVehicles?.(from, dir, hit ? hit.distance : len);
    if (rv) hit = rv;
    if (!hit && from.y + dir.y * len <= 0.02) {
      // ground plane (the shell is about to go below the road)
      const t = from.y / Math.max(1e-4, -dir.y);
      hit = { point: from.clone().addScaledVector(dir, t), normal: new THREE.Vector3(0, 1, 0), distance: t };
    }
    return hit;
  }

  _impact(shell, hit) {
    const g = this.game;
    const p = hit.point;
    if (shell.visualOnly) {
      // remote shell: visuals arrive with the shooter's explosion event; just spark
      g.effects.sparks(p, hit.normal || _a.set(0, 1, 0), 10);
      return;
    }
    // direct hit on a local vehicle: heavy damage before the blast
    if (hit.vehicle && hit.vehicle !== shell.owner) hit.vehicle.damage(hit.vehicle.spec.tank ? 45 : 120, 'player');
    if (hit.ped) g.events.emit('crime', { type: 'shootPed', pos: p.clone() });
    // not "source": that marks the vehicle that itself blew up (its driver takes the blast)
    g.explosion(p.clone().addScaledVector(hit.normal || _a.set(0, 1, 0), 0.3), null, 1.15);
    g.events.emit('crime', { type: 'shootVehicle', pos: p.clone() });
    g.multiplayer.sendTankImpact?.(p);
  }
}
