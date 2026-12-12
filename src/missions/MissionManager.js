import { Marker } from '../world/Marker.js';
import { DeliveryMission } from './DeliveryMission.js';
import { CarTheftMission } from './CarTheftMission.js';
import { ChaseMission } from './ChaseMission.js';
import { formatTime } from './Mission.js';

export const MISSIONS = [DeliveryMission, CarTheftMission, ChaseMission];

// Start markers, the active mission lifecycle, rewards and pass/fail screens.
export class MissionManager {
  constructor(game) {
    this.game = game;
    this.completed = new Set();
    this.active = null;
    this.cooldown = 0;
    this.starts = MISSIONS.map((M) => ({
      M,
      marker: new Marker(game.scene, M.start(), { color: 0xffc830, radius: 1.4, height: 10 }),
    }));
    game.events.on('playerDied', () => this.fail('You died.'));
    game.events.on('busted', () => this.fail('You got busted.'));
  }

  get objective() {
    return this.active?.objective || '';
  }

  get timerText() {
    return this.active && this.active.timer != null ? formatTime(this.active.timer) : '';
  }

  // minimap blips: available mission starts + the active mission's targets
  get blips() {
    if (this.active) return this.active.blips;
    return this.starts.map((s) => ({ pos: s.marker.position, color: this.completed.has(s.M.id) ? '#b08a30' : '#ffc830', kind: 'mission' }));
  }

  // floating labels for nearby mission starts / the active mission's targets
  labels(from) {
    if (this.active) {
      const name = { vehicle: this.active.def.vehicleLabel || 'GET IN', target: 'DESTINATION', enemy: 'TARGET' };
      return this.active.blips.map((b) => ({ pos: b.pos, text: name[b.kind] || 'OBJECTIVE', color: b.color }));
    }
    return this.starts
      .filter((s) => s.marker.position.distanceTo(from) < 220)
      .map((s) => ({ pos: s.marker.position, text: s.M.title.toUpperCase(), color: '#ffc830' }));
  }

  start(M) {
    const game = this.game;
    this.active = new M(game);
    this.active.def = M;
    this.active.start();
    for (const s of this.starts) s.marker.visible = false;
    game.hud.banner(M.title.toUpperCase(), M.blurb, '#ffc830', 4);
    game.events.emit('missionStart', { id: M.id });
  }

  fail(reason) {
    if (!this.active) return;
    this.active.failReason = reason;
    this._finish('failed');
  }

  _finish(result) {
    const game = this.game;
    const m = this.active;
    this.active = null;
    m.cleanup();
    for (const s of this.starts) s.marker.visible = true;
    this.cooldown = 4;
    if (result === 'passed') {
      game.addMoney(m.reward);
      this.completed.add(m.def.id);
      game.hud.banner('MISSION PASSED', `+$${m.reward.toLocaleString('en-US')}`, '#f5c842', 4);
      game.events.emit('missionPassed', { id: m.def.id, reward: m.reward });
      game.save?.(true);
    } else {
      game.hud.banner('MISSION FAILED', m.failReason || '', '#e04040', 4);
      game.events.emit('missionFailed', { id: m.def.id });
    }
  }

  update(dt) {
    const game = this.game;
    const player = game.player;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.active) {
      const r = this.active.update(dt);
      if (r) this._finish(r);
      return null;
    }
    let prompt = null;
    for (const s of this.starts) {
      s.marker.update(dt);
      if (this.cooldown > 0 || player.dead || player.arrested) continue;
      if (!s.marker.contains(player.position, player.inVehicle ? 1.5 : 0.3)) continue;
      if (game.wanted.level > 0) {
        prompt = 'Lose the cops before starting a mission';
        continue;
      }
      this.start(s.M);
      break;
    }
    return prompt;
  }
}
