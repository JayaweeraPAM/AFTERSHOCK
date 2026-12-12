import * as THREE from 'three';

const TYPES = {
  cash: { color: 0x40d060, size: [0.5, 0.25, 0.3] },
  health: { color: 0xff3030, size: [0.5, 0.5, 0.5] },
  armor: { color: 0x3080ff, size: [0.55, 0.6, 0.2] },
  ammo: { color: 0xd0a030, size: [0.45, 0.3, 0.3] },
};

// Spinning collectable items (cash drops; health/armor used by later phases).
export class Pickups {
  constructor(game) {
    this.game = game;
    this.items = [];
    this.geo = new THREE.BoxGeometry(1, 1, 1);
    this.mats = {};
    for (const [k, t] of Object.entries(TYPES)) {
      this.mats[k] = new THREE.MeshStandardMaterial({ color: t.color, emissive: t.color, emissiveIntensity: 0.5 });
    }
  }

  spawn(type, pos, amount, lifetime = 60) {
    const t = TYPES[type];
    const mesh = new THREE.Mesh(this.geo, this.mats[type]);
    mesh.scale.fromArray(t.size);
    mesh.position.copy(pos);
    mesh.castShadow = true;
    this.game.scene.add(mesh);
    this.items.push({ type, amount, mesh, base: pos.y + 0.5, time: Math.random() * 6, life: lifetime });
    if (this.items.length > 40) this._remove(this.items[0]);
  }

  // Permanent pickup that comes back `respawn` seconds after being collected.
  spawnFixed(type, pos, amount, respawn = 60) {
    this.fixed ||= [];
    this.fixed.push({ type, pos: pos.clone(), amount, respawn, timer: 0, item: null });
  }

  _updateFixed(dt) {
    if (!this.fixed) return;
    for (const f of this.fixed) {
      if (f.item && this.items.includes(f.item)) continue;
      f.item = null;
      f.timer -= dt;
      if (f.timer <= 0) {
        this.spawn(f.type, f.pos, f.amount, Infinity);
        f.item = this.items[this.items.length - 1];
        f.timer = f.respawn;
      }
    }
  }

  spawnCash(pos, amount) {
    this.spawn('cash', pos.clone(), amount, 45);
  }

  _remove(item) {
    this.game.scene.remove(item.mesh);
    this.items.splice(this.items.indexOf(item), 1);
  }

  update(dt) {
    this._updateFixed(dt);
    const player = this.game.player;
    const pp = player.position;
    for (const item of [...this.items]) {
      item.time += dt;
      item.life -= dt;
      const m = item.mesh;
      m.rotation.y = item.time * 2.5;
      m.position.y = item.base + Math.sin(item.time * 3) * 0.12;
      if (item.life <= 0) {
        this._remove(item);
        continue;
      }
      if (player.dead) continue;
      const d = Math.hypot(m.position.x - pp.x, m.position.z - pp.z);
      const reach = player.inVehicle ? 2.5 : 1.3;
      if (d < reach && Math.abs(m.position.y - pp.y) < 2.5) {
        if (item.type === 'cash') this.game.addMoney(item.amount);
        else if (item.type === 'health') {
          if (player.health >= player.maxHealth) continue;
          player.heal(item.amount);
        } else if (item.type === 'ammo') {
          const n = item.amount === 'smg' ? 60 : 24;
          this.game.weapons.addAmmo(item.amount, n);
          this.game.hud.toast(`+${n} ${item.amount === 'smg' ? 'SMG' : 'pistol'} ammo`, 1.5);
        } else if (item.type === 'armor') {
          if (player.armor >= 100) continue;
          player.armor = Math.min(100, player.armor + item.amount);
        }
        this.game.events.emit('pickup', { type: item.type, amount: item.amount });
        this._remove(item);
      }
    }
  }
}
