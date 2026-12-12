import * as THREE from 'three';

export const WEAPONS = {
  fists: { name: 'Fists', key: 'Digit1', damage: 12, rate: 0.45, melee: true },
  pistol: { name: 'Pistol', key: 'Digit2', damage: 34, rate: 0.2, auto: false, mag: 12, reload: 1.2, spread: 0.006, range: 140 },
  smg: { name: 'SMG', key: 'Digit3', damage: 15, rate: 0.075, auto: true, mag: 30, reload: 1.7, spread: 0.022, range: 100 },
};

const _dir = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _tmp = new THREE.Vector3();

// Player weapon inventory, aiming and hitscan shooting.
export class Weapons {
  constructor(game) {
    this.game = game;
    this.current = 'pistol';
    this.ammo = {
      pistol: { mag: 12, reserve: 72 },
      smg: { mag: 30, reserve: 150 },
    };
    this.cooldown = 0;
    this.reloadTime = 0;
    this.recoil = 0;
  }

  get def() {
    return WEAPONS[this.current];
  }

  get armed() {
    return !this.def.melee;
  }

  get reloading() {
    return this.reloadTime > 0;
  }

  addAmmo(weapon, amount) {
    if (this.ammo[weapon]) this.ammo[weapon].reserve += amount;
  }

  select(name) {
    if (this.current === name) return;
    this.current = name;
    this.reloadTime = 0;
    this.cooldown = 0.25;
  }

  startReload() {
    const a = this.ammo[this.current];
    if (!a || this.reloading || a.reserve <= 0 || a.mag >= this.def.mag) return;
    this.reloadTime = this.def.reload;
  }

  update(dt) {
    const game = this.game;
    const input = game.input;
    const player = game.player;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.recoil *= Math.exp(-10 * dt);

    for (const [name, w] of Object.entries(WEAPONS)) if (input.wasPressed(w.key)) this.select(name);
    if (input.wheel && input.isDown('AltLeft')) {
      const names = Object.keys(WEAPONS);
      this.select(names[(names.indexOf(this.current) + (input.wheel > 0 ? 1 : names.length - 1)) % names.length]);
    }

    if (this.reloadTime > 0) {
      this.reloadTime -= dt;
      if (this.reloadTime <= 0) {
        const a = this.ammo[this.current];
        const take = Math.min(this.def.mag - a.mag, a.reserve);
        a.mag += take;
        a.reserve -= take;
      }
    }

    if (player.hero?.active) {
      player.aiming = false;
      player.weaponName = null;
      return;
    }
    const canAct = !player.inVehicle && !player.dead && !player.arrested;
    player.weaponName = this.armed ? this.current : null;
    player.aiming = canAct && this.armed && (input.isMouseDown(2) || input.isMouseDown(0) || this.cooldown > 0);
    player.aimPitch = game.cameraController.pitch;
    if (!canAct) return;

    if (input.wasPressed('KeyR')) this.startReload();

    const def = this.def;
    const trigger = def.auto ? input.isMouseDown(0) : input.wasMousePressed(0);
    if (!trigger || this.cooldown > 0 || this.reloading) return;

    if (def.melee) {
      this.cooldown = def.rate;
      player.punchT = 1;
      this._punch();
      return;
    }
    const a = this.ammo[this.current];
    if (a.mag <= 0) {
      this.startReload();
      return;
    }
    a.mag--;
    this.cooldown = def.rate;
    this.fire(def);
    if (a.mag === 0) this.startReload();
  }

  _punch() {
    const game = this.game;
    const player = game.player;
    const f = { x: Math.sin(player.facing), z: Math.cos(player.facing) };
    for (const p of game.npcs.peds) {
      if (!p.active || !p.alive) continue;
      const dx = p.pos.x - player.position.x;
      const dz = p.pos.z - player.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.6 && (dx * f.x + dz * f.z) / (d || 1) > 0.5) {
        game.npcs.damage(p, WEAPONS.fists.damage, 'player', _tmp.set(f.x, 0, f.z));
        game.events.emit('crime', { type: p.isPolice ? 'shootCop' : 'assault', pos: p.pos.clone() });
        if (p.alive) p.fling(_tmp.set(f.x * 3, 2, f.z * 3));
        return;
      }
    }
  }

  // Hitscan from the screen center (crosshair) out of the camera.
  fire(def) {
    const game = this.game;
    const cam = game.camera;
    const player = game.player;
    cam.getWorldDirection(_dir);
    const spread = def.spread + this.recoil * 0.02 + (player.grounded ? 0 : 0.03);
    _dir.x += (Math.random() - 0.5) * 2 * spread;
    _dir.y += (Math.random() - 0.5) * 2 * spread;
    _dir.z += (Math.random() - 0.5) * 2 * spread;
    _dir.normalize();
    this.recoil = Math.min(1, this.recoil + (def.auto ? 0.15 : 0.35));
    game.cameraController.kick(def.auto ? 0.006 : 0.015);
    game.cameraController.shake(def.auto ? 0.035 : 0.07); // small punch on every shot

    // start the ray at the player's depth so nothing between camera and player is hit
    _tmp.copy(player.position);
    _tmp.y += 1.5;
    const skip = Math.max(0, _tmp.sub(cam.position).dot(_dir));
    _origin.copy(cam.position).addScaledVector(_dir, skip);

    const hit = game.hitscan(_origin, _dir, def.range);
    const end = hit ? hit.point : _tmp.copy(_origin).addScaledVector(_dir, def.range);

    player.model.shoot();
    player.model.muzzle.getWorldPosition(_muzzle);
    game.effects.muzzleFlash(_muzzle, _dir);
    game.effects.tracer(_muzzle, end);
    game.events.emit('gunshot', { pos: player.position.clone(), shooter: 'player' });

    if (!hit) return;
    if (hit.remote) {
      game.multiplayer.sendHit(hit.remote, def.damage, hit.head);
      game.effects.blood(hit.point, _dir, 8);
    } else if (hit.ped) {
      const dmg = def.damage * (hit.head ? 2.5 : 1);
      const wasAlive = hit.ped.alive;
      game.npcs.damage(hit.ped, dmg, 'player', _dir);
      if (wasAlive) game.events.emit('crime', { type: hit.ped.isPolice ? 'shootCop' : 'shootPed', pos: hit.point.clone() });
    } else if (hit.vehicle) {
      hit.vehicle.damage(def.damage * 0.25, 'player');
      game.effects.impact(hit.point, hit.normal, 'vehicle');
      if (hit.vehicle.homeRole === 'police') game.events.emit('crime', { type: 'attackCopCar', pos: hit.point.clone() });
      else if (hit.vehicle.driver === 'ai') game.events.emit('crime', { type: 'shootVehicle', pos: hit.point.clone() });
    } else if (hit.target?.onHit) {
      hit.target.onHit(def.damage, 'player', hit);
    } else {
      game.effects.impact(hit.point, hit.normal, 'static');
    }
  }
}
