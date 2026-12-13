import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { pick } from '../utils/math.js';
import { DIRS, LANE_INNER, LANE_OUTER, STOP_DIST, EXIT_DIST } from '../world/RoadNetwork.js';
import { Vehicle } from './Vehicle.js';
import { CAR_COLORS, setVehicleNight } from './VehicleModel.js';
import { VEHICLE_CATALOG } from './VehicleLibrary.js';
import { TrafficDriver } from './TrafficAI.js';

const TRAFFIC_COUNT = 30; // pool of physics traffic cars; how many drive is set by the Traffic density setting
// [physics cars near the player, instanced ambient cars further out]
export const TRAFFIC_LEVELS = { low: [12, 0], normal: [18, 140], high: [24, 260], max: [30, 400] };
const PARKED_COUNT = 12;
const DESPAWN_DIST = 230;
// NPC traffic: weighted random pick over every model in the catalog (police only via PoliceManager)
function randomTrafficType() {
  const list = VEHICLE_CATALOG.filter((d) => d.traffic > 0);
  let r = Math.random() * list.reduce((s, d) => s + d.traffic, 0);
  for (const d of list) if ((r -= d.traffic) <= 0) return d.id;
  return 'sedan';
}

const _p = new THREE.Vector3();
const _camFwd = new THREE.Vector3();

// Owns all cars: spawns traffic + parked cars around the player and recycles distant ones
// (a simple form of streaming so the vehicle count stays constant).
export class VehicleManager {
  constructor(game, network, lights) {
    this.game = game;
    this.network = network;
    this.lights = lights;
    this.vehicles = [];
    this.recycleTimer = 0;
    this._recycleQueue = new Set();

    this.headlight = new THREE.SpotLight(0xfff0d0, 0, 70, 0.55, 0.45, 1);
    game.scene.add(this.headlight, this.headlight.target);

    const center = game.player.position;
    for (let k = 0; k < TRAFFIC_COUNT; k++) {
      const v = new Vehicle(game, randomTrafficType(), pick(Math.random, CAR_COLORS));
      v.homeRole = 'traffic';
      v.ai = new TrafficDriver(this, v);
      this.vehicles.push(v);
      this.traffic = this.traffic || [];
      this.traffic.push(v);
    }
    this.setDensity(game.settings.traffic, center);
    for (let k = 0; k < PARKED_COUNT; k++) {
      const v = new Vehicle(game, randomTrafficType(), pick(Math.random, CAR_COLORS));
      v.homeRole = 'parked';
      this.vehicles.push(v);
      this.spawn(v, center, 6, 120, false);
    }
  }

  // Find a lane position on a road segment near `center`. Returns {i,j,dir,along,pos} or null.
  _findSpot(center, minD, maxD, lane, preferBehind) {
    const net = this.network;
    const ci = net.nearestIndex(center.x);
    const cj = net.nearestIndex(center.z);
    const span = Math.ceil(maxD / CITY.cell) + 1;
    const cam = this.game.camera;
    cam.getWorldDirection(_camFwd);
    for (let tries = 0; tries < 40; tries++) {
      const i = ci + Math.floor(Math.random() * (span * 2 + 1)) - span;
      const j = cj + Math.floor(Math.random() * (span * 2 + 1)) - span;
      const dir = Math.floor(Math.random() * 4);
      const d = DIRS[dir];
      if (!net.valid(i, j) || !net.valid(i + d.x, j + d.z)) continue;
      const along = EXIT_DIST + 4 + Math.random() * (CITY.cell - STOP_DIST - EXIT_DIST - 14);
      const pos = net.lanePoint(i, j, dir, along, lane, new THREE.Vector3());
      const dist = pos.distanceTo(_p.set(center.x, 0, center.z));
      if (dist < minD || dist > maxD) continue;
      if (preferBehind && tries < 25) {
        const toX = pos.x - cam.position.x;
        const toZ = pos.z - cam.position.z;
        if (toX * _camFwd.x + toZ * _camFwd.z > 0 && dist < 160) continue;
      }
      let clear = true;
      for (const o of this.vehicles) {
        if (o.inWorld && o.position.distanceToSquared(pos) < 100) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      return { i, j, dir, along, pos };
    }
    return null;
  }

  spawn(v, center, minD, maxD, preferBehind) {
    const parked = v.homeRole === 'parked';
    const spot = this._findSpot(center, minD, maxD, parked ? LANE_OUTER + 0.4 : LANE_INNER, preferBehind);
    if (!spot) {
      v.removeFromWorld();
      v.model.group.visible = false;
      this._recycleQueue.add(v);
      return false;
    }
    const d = DIRS[spot.dir];
    v.place(spot.pos, Math.atan2(d.x, d.z), pick(Math.random, CAR_COLORS));
    if (parked) {
      v.driver = null;
    } else {
      v.driver = 'ai';
      v.ai.start(spot.i, spot.j, spot.dir, spot.along);
    }
    this._recycleQueue.delete(v);
    return true;
  }

  // Ask to respawn a vehicle elsewhere. Only allowed when the player can't see it happen.
  requestRecycle(v) {
    if (v.driver === 'player' || v.homeRole === 'police' || v.homeRole === 'mission') return false;
    const d = v.position.distanceTo(this.game.streamCenter || this.game.player.position);
    if (d < 60) return false;
    this._recycleQueue.add(v);
    return true;
  }

  nearestEnterable(pos, maxDist = 4) {
    let best = null;
    let bestD = maxDist;
    for (const v of this.vehicles) {
      if (!v.inWorld || !v.drivable || v.driver === 'player') continue;
      const d = Math.hypot(v.position.x - pos.x, v.position.z - pos.z) - v.spec.size[0] / 2;
      if (d < bestD && Math.abs(v.position.y - pos.y) < 3) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  // Traffic density setting: cars over the cap are taken out of the world (no physics, not drawn)
  // once they're out of sight; extra cars are spawned in out of view.
  setDensity(level, center = this.game.player.position) {
    const [cap] = TRAFFIC_LEVELS[level] ?? TRAFFIC_LEVELS.normal;
    const first = this.trafficCap === undefined;
    this.trafficCap = cap;
    this.traffic.forEach((v, k) => {
      v.benched = k >= cap;
      if (first) {
        if (v.benched) this._bench(v);
        else this.spawn(v, center, 18, 160, false);
      } else if (!v.benched && !v.inWorld) this.spawn(v, center, 90, 190, true); // out of view
    });
  }

  _bench(v) {
    v.removeFromWorld();
    v.model.group.visible = false;
    v.driver = null;
    this._recycleQueue.delete(v);
  }

  update(dt) {
    for (const v of this.vehicles) {
      if (!v.inWorld) continue;
      if ((v.driver === 'ai' || v.driver === 'police') && v.ai && v.drivable) v.ai.update(dt);
      else if (v.driver !== 'player') {
        const c = v.controls;
        c.throttle = 0;
        c.steer = 0;
        c.brake = 1;
        c.handbrake = false;
      }
      if (v.state === 'wrecked' && (v.driver === 'ai' || v.driver === 'police')) v.driver = null;
      v.applyControls(dt);
      v.update(dt);
    }

    this.recycleTimer -= dt;
    if (this.recycleTimer <= 0) {
      this.recycleTimer = 0.5;
      const pp = this.game.streamCenter || this.game.player.position;
      for (const v of this.vehicles) {
        // police and mission vehicles are managed by their own systems
        if (v.driver === 'player' || v.homeRole === 'police' || v.homeRole === 'mission') continue;
        const d = v.position.distanceTo(pp);
        if (v.benched) {
          if (v.inWorld && d > 70) this._bench(v); // retire extra cars out of sight
          continue;
        }
        if (d > DESPAWN_DIST || (v.state === 'wrecked' && v.wreckTime > 30 && d > 50)) this._recycleQueue.add(v);
      }
      let budget = 2; // limit respawns per tick
      for (const v of [...this._recycleQueue]) {
        if (v.homeRole === 'mission' || v.homeRole === 'police' || v.benched) {
          this._recycleQueue.delete(v);
          continue;
        }
        if (budget-- <= 0) break;
        this.spawn(v, pp, 90, 190, true);
      }
    }
  }

  sync(night, rain = 0, dt = 1 / 60) {
    setVehicleNight(night, rain);
    for (const v of this.vehicles) if (v.inWorld) v.sync(dt);

    const pv = this.game.player.vehicle;
    const hl = this.headlight;
    if (pv && night > 0.05) {
      hl.intensity = 60 * night;
      hl.position.copy(pv.position).addScaledVector(pv.forward, pv.spec.size[2] / 2).y += 0.3;
      hl.target.position.copy(pv.position).addScaledVector(pv.forward, 25);
      hl.target.position.y -= 2;
    } else hl.intensity = 0;
  }
}
