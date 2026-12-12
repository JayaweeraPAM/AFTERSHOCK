import { Mission } from './Mission.js';
import { LANE_OUTER } from '../world/RoadNetwork.js';

// Steal a gold sports car and bring it to the garage. Payout scales with the car's condition.
export class CarTheftMission extends Mission {
  static id = 'theft';
  static title = 'Gold Rush';
  static blurb = 'A collector wants a very specific gold sports car. Deliver it to the garage — scratches cost you.';
  static start = () => Mission.sidewalkWest(5, 4);

  start() {
    const net = this.game.network;
    const pos = net.lanePoint(8, 1, 1, 36, LANE_OUTER + 0.4);
    this.car = this.spawnVehicle('sports', 0xd4a62a, pos, 0);
    this.garage = this.addMarker(net.lanePoint(1, 3, 0, 40, LANE_OUTER), { color: 0x40ff90, radius: 3.5 });
    this.garage.visible = false;
    this.stage = 'steal';
    this.objective = 'Steal the gold sports car.';
  }

  update(dt) {
    const game = this.game;
    const car = this.car;
    const player = game.player;
    this.tickMarkers(dt);
    if (car.state !== 'ok') {
      this.failReason = 'The car is ruined. The collector is not amused.';
      return 'failed';
    }
    const inCar = player.vehicle === car;
    if (this.stage === 'steal') {
      this.blips = [{ pos: car.position, color: '#ffd040', kind: 'vehicle' }];
      if (inCar) {
        this.stage = 'deliver';
        this.garage.visible = true;
        // the car alarm draws attention
        if (game.wanted.level < 1) game.wanted.setLevel(1);
        game.hud.toast('The alarm went off! Take the car to the garage', 3);
      }
      return null;
    }
    if (!inCar) {
      this.objective = 'Get back in the gold sports car.';
      this.blips = [{ pos: car.position, color: '#ffd040', kind: 'vehicle' }, { pos: this.garage.position, color: '#40ff90', kind: 'target' }];
      return null;
    }
    this.blips = [{ pos: this.garage.position, color: '#40ff90', kind: 'target' }];
    const condition = Math.max(0, Math.round(car.health));
    if (game.wanted.level > 0) {
      this.objective = `Lose the cops, then take the car to the garage (condition ${condition}%)`;
      return null;
    }
    this.objective = `Take the car to the garage (condition ${condition}%)`;
    if (this.garage.contains(car.position, 1) && Math.abs(car.speed) < 5) {
      this.reward = Math.round(300 + 1100 * (condition / 100));
      return 'passed';
    }
    return null;
  }
}
