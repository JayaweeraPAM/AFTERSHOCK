import { Mission } from './Mission.js';
import { LANE_OUTER } from '../world/RoadNetwork.js';

// Pick up a delivery van and get the package across town before the timer runs out.
export class DeliveryMission extends Mission {
  static id = 'delivery';
  static title = 'Special Delivery';
  static blurb = 'Drive the van across town before the time runs out. Keep it in one piece.';
  static start = () => Mission.sidewalkWest(4, 5);

  start() {
    const net = this.game.network;
    // van parked in the outer lane next to the start block (road i=4, heading -z)
    const vanPos = net.lanePoint(4, 5, 3, -40, LANE_OUTER + 0.3);
    this.van = this.spawnVehicle('van', 0xd8d2c4, vanPos, Math.PI);
    this.drop = this.addMarker(net.lanePoint(2, 8, 0, 34, LANE_OUTER), { color: 0x40a0ff, radius: 3.5 });
    this.drop.visible = false;
    this.stage = 'getIn';
    this.timeLimit = 80;
    this.timer = null;
    this.objective = 'Get in the delivery van.';
  }

  update(dt) {
    const game = this.game;
    const player = game.player;
    const van = this.van;
    this.tickMarkers(dt);
    if (van.state !== 'ok' && van.health <= 0) {
      this.failReason = 'The van was destroyed.';
      return 'failed';
    }
    const inVan = player.vehicle === van;
    if (this.stage === 'getIn') {
      this.blips = [{ pos: van.position, color: '#4aa8ff', kind: 'vehicle' }];
      if (inVan) {
        this.stage = 'deliver';
        this.timer = this.timeLimit;
        this.drop.visible = true;
        game.hud.toast('Deliver the package to the drop-off', 2.5);
      }
      return null;
    }
    // delivering
    this.timer -= dt;
    if (this.timer <= 0) {
      this.failReason = 'Too slow: the client cancelled the order.';
      return 'failed';
    }
    if (!inVan) {
      this.objective = 'Get back in the van!';
      this.blips = [{ pos: van.position, color: '#4aa8ff', kind: 'vehicle' }, { pos: this.drop.position, color: '#4aa8ff', kind: 'target' }];
      return null;
    }
    this.objective = `Deliver the package to the drop-off (van ${Math.max(0, Math.round(van.health))}%)`;
    this.blips = [{ pos: this.drop.position, color: '#4aa8ff', kind: 'target' }];
    if (this.drop.contains(van.position, 1) && Math.abs(van.speed) < 6) {
      this.reward = 450 + Math.round(this.timer * 6) + Math.round(Math.max(0, van.health) * 2);
      return 'passed';
    }
    return null;
  }
}
