import * as THREE from 'three';

// Heat needed for each star level (index = stars).
const THRESHOLDS = [0, 50, 250, 550, 950, 1500];

// Heat per crime. Crimes only count when witnessed (see _witnessed).
const CRIME_HEAT = {
  carjack: 70,
  stealCopCar: 260,
  hitPedestrian: 60,
  shootPed: 60,
  killPed: 110,
  assault: 35,
  shootVehicle: 25,
  gunfire: 10,
  hitCop: 220,
  shootCop: 220,
  killCop: 320,
  attackCopCar: 120,
};

// Wanted level: crimes add heat -> stars; police sightings keep it alive, being unseen
// long enough drops a star at a time.
export class WantedSystem {
  constructor(game) {
    this.game = game;
    this.heat = 0;
    this.level = 0;
    this.lastKnown = new THREE.Vector3();
    this.unseenTime = 0;
    this.seenThisFrame = false;
    this.flash = false;
    this._gunfireCooldown = 0;

    const ev = game.events;
    ev.on('crime', (c) => this.crime(c.type, c.pos));
    ev.on('pedKilled', ({ ped, source }) => {
      if (source !== 'player') return;
      this.crime(ped.isPolice ? 'killCop' : 'killPed', ped.pos);
    });
    this.lastPlayerShot = -1e9;
    ev.on('gunshot', ({ pos, shooter }) => {
      if (shooter !== 'player') return;
      this.lastPlayerShot = performance.now();
      if (this._gunfireCooldown > 0) return;
      this._gunfireCooldown = 0.5;
      this.crime('gunfire', pos);
    });
    ev.on('respawn', () => this.clear());
    // ramming / damaging police cars
    this._ramCooldown = 0;
    ev.on('vehicleDamaged', ({ vehicle, amount, source }) => {
      if (vehicle.homeRole !== 'police' || source !== 'player' || amount < 4 || this._ramCooldown > 0) return;
      this._ramCooldown = 1.5;
      this.crime('attackCopCar', vehicle.position);
    });
  }

  get evading() {
    return this.level > 0 && this.unseenTime > 1.5;
  }

  // seconds out of sight needed to lose one star
  get evadeTime() {
    return 8 + this.level * 4;
  }

  _witnessed(pos) {
    if (this.level > 0) return true;
    const p = pos || this.game.player.position;
    // police nearby always notice
    for (const o of this.game.npcs.officers) if (o.alive && o.pos.distanceTo(p) < 60) return true;
    for (const v of this.game.police?.cars || []) if (v.inWorld && v.position.distanceTo(p) < 70) return true;
    // civilians within earshot/eyesight report it
    for (const c of this.game.npcs.civilians) if (c.active && c.alive && c.pos.distanceTo(p) < 40) return true;
    return false;
  }

  crime(type, pos) {
    const heat = CRIME_HEAT[type];
    if (!heat || this.game.player.dead) return;
    if (!this._witnessed(pos)) return;
    this.heat = Math.min(THRESHOLDS[5] + 400, this.heat + heat);
    let lvl = this.level;
    while (lvl < 5 && this.heat >= THRESHOLDS[lvl + 1]) lvl++;
    if (lvl > this.level) this.game.events.emit('wantedUp', { level: lvl });
    this.level = Math.max(this.level, lvl);
    // committing a crime reveals you
    this.reportSeen();
  }

  reportSeen() {
    if (this.level === 0) return;
    this.seenThisFrame = true;
  }

  clear() {
    this.heat = 0;
    this.level = 0;
    this.unseenTime = 0;
  }

  setLevel(level) {
    this.level = level;
    this.heat = THRESHOLDS[level];
    this.unseenTime = 0;
    this.lastKnown.copy(this.game.player.position);
  }

  update(dt) {
    this._gunfireCooldown = Math.max(0, this._gunfireCooldown - dt);
    this._ramCooldown = Math.max(0, this._ramCooldown - dt);
    if (this.level === 0) {
      this.seenThisFrame = false;
      this.heat = Math.max(0, this.heat - dt * 4);
      return;
    }
    if (this.seenThisFrame) {
      this.unseenTime = 0;
      this.lastKnown.copy(this.game.player.position);
    } else {
      this.unseenTime += dt;
      if (this.unseenTime > this.evadeTime) {
        this.level--;
        this.heat = THRESHOLDS[this.level];
        this.unseenTime = 0;
        this.game.events.emit('wantedDown', { level: this.level });
        if (this.level === 0) this.game.hud.toast('You lost the cops', 2.5);
      }
    }
    this.seenThisFrame = false;
    this.flash = this.evading && Math.floor(performance.now() / 300) % 2 === 0;
  }
}
