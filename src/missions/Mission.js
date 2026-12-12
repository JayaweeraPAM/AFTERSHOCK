import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { Marker } from '../world/Marker.js';
import { Vehicle } from '../vehicles/Vehicle.js';

// Base class for missions. Subclasses implement start(), update(dt) -> null | 'passed' | 'failed', and
// may set `objective`, `timer`, `failReason`, `reward`. Markers/vehicles created through the helpers are
// cleaned up automatically.
export class Mission {
  constructor(game) {
    this.game = game;
    this.objective = '';
    this.timer = null;
    this.failReason = '';
    this.reward = 0;
    this.markers = [];
    this.vehicles = [];
    this.blips = []; // [{ pos: Vector3, color: css, kind }]
  }

  // --- location helpers --------------------------------------------------------
  static blockCenter(i, j) {
    const x0 = CITY.origin + i * CITY.cell + CITY.roadWidth;
    const z0 = CITY.origin + j * CITY.cell + CITY.roadWidth;
    return new THREE.Vector3(x0 + CITY.blockSize / 2, 0, z0 + CITY.blockSize / 2);
  }

  // middle of the west sidewalk of block (i, j)
  static sidewalkWest(i, j) {
    const c = Mission.blockCenter(i, j);
    return new THREE.Vector3(c.x - CITY.blockSize / 2 + 2, CITY.curbHeight, c.z);
  }

  // --- helpers -------------------------------------------------------------------
  addMarker(pos, opts) {
    const m = new Marker(this.game.scene, pos, opts);
    this.markers.push(m);
    return m;
  }

  removeMarker(m) {
    if (!m) return;
    m.dispose();
    this.markers = this.markers.filter((x) => x !== m);
  }

  // Mission-owned vehicle (not recycled by the traffic system).
  spawnVehicle(type, color, pos, yaw, livery = null) {
    const v = new Vehicle(this.game, type, color, livery);
    v.homeRole = 'mission';
    this.game.vehicles.vehicles.push(v);
    v.place(pos, yaw, color);
    v.driver = null;
    this.vehicles.push(v);
    return v;
  }

  start() {}

  update() {
    return null;
  }

  cleanup() {
    for (const m of this.markers) m.dispose();
    this.markers = [];
    const vm = this.game.vehicles;
    for (const v of this.vehicles) {
      if (this.game.player.vehicle === v) {
        v.homeRole = 'parked'; // keep the player's ride; it becomes a normal car
        v.ai = null;
        continue;
      }
      v.removeFromWorld();
      v.model.group.visible = false;
      this.game.scene.remove(v.model.group);
      vm.vehicles.splice(vm.vehicles.indexOf(v), 1);
    }
    this.vehicles = [];
    this.blips = [];
  }

  tickMarkers(dt) {
    for (const m of this.markers) m.update(dt);
  }
}

export function formatTime(s) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
