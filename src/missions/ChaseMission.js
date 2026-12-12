import { Mission } from './Mission.js';
import { LANE_INNER, LANE_OUTER } from '../world/RoadNetwork.js';
import { FleeDriver } from './FleeDriver.js';

const ESCAPE_DIST = 280;

// A rat is fleeing town: chase their car down and wreck it before it gets away.
export class ChaseMission extends Mission {
  static id = 'chase';
  static title = 'Running Rat';
  static blurb = 'A snitch is making a run for it. Take a car, chase him down and wreck his ride.';
  static start = () => Mission.sidewalkWest(6, 5);

  start() {
    const net = this.game.network;
    // a fast car for the player next to the start marker (road i=6, heading -z, outer lane)
    this.ride = this.spawnVehicle('sports', 0xb01818, net.lanePoint(6, 5, 3, -28, LANE_OUTER + 0.3), Math.PI);
    // the target starts a little way down the road and bolts
    this.target = this.spawnVehicle('sedan', 0x2f6a3a, net.lanePoint(6, 5, 1, 30, LANE_INNER), 0);
    this.target.health = 160;
    this.target.ai = new FleeDriver(this.game, this.target);
    this.target.driver = 'ai';
    this.timer = 150;
    this.escape = 0;
    this.objective = 'Chase down the green sedan and wreck it!';
  }

  update(dt) {
    const game = this.game;
    const t = this.target;
    this.tickMarkers(dt);
    this.blips = [{ pos: t.position, color: '#ff4040', kind: 'enemy' }];
    if (t.state !== 'ok') {
      this.reward = 1000 + Math.round(this.timer * 4);
      if (t.driver === 'ai') t.driver = null;
      return 'passed';
    }
    this.timer -= dt;
    if (this.timer <= 0) {
      this.failReason = 'He got away.';
      return 'failed';
    }
    const d = t.position.distanceTo(game.player.position);
    if (d > ESCAPE_DIST) {
      this.escape += dt;
      this.objective = `He's getting away! Close the distance (${Math.ceil(8 - this.escape)}s)`;
      if (this.escape > 8) {
        this.failReason = 'He got away.';
        return 'failed';
      }
    } else {
      this.escape = Math.max(0, this.escape - dt);
      this.objective = `Wreck the green sedan (damage ${Math.round(100 - (t.health / 160) * 100)}%) · ${Math.round(d)} m`;
    }
    return null;
  }
}
