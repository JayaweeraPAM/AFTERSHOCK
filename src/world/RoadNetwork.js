import * as THREE from 'three';
import { CITY } from '../utils/constants.js';

// Direction indices: 0:+x 1:+z 2:-x 3:-z
export const DIRS = [
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 0, z: -1 },
];
export const rightOf = (d) => ({ x: -d.z, z: d.x });
export const axisOf = (dirIdx) => (dirIdx % 2 === 0 ? 'x' : 'z');

export const LANE_INNER = CITY.laneWidth / 2; // 1.75 from center line
export const LANE_OUTER = CITY.laneWidth * 1.5; // 5.25
export const STOP_DIST = 12; // stop point distance from intersection center
export const EXIT_DIST = 8;

// Lane geometry helpers on the grid of intersections (i, j) at (roadCenters[i], roadCenters[j]).
export class RoadNetwork {
  constructor(city) {
    this.city = city;
    this.c = city.roadCenters;
    this.n = this.c.length;
  }

  valid(i, j) {
    return i >= 0 && j >= 0 && i < this.n && j < this.n;
  }

  center(i, j, out = new THREE.Vector3()) {
    return out.set(this.c[i], 0, this.c[j]);
  }

  nearestIndex(v) {
    return Math.max(0, Math.min(this.n - 1, Math.round((v - this.c[0]) / CITY.cell)));
  }

  // lane point at intersection (i,j) offset `along` in direction d, lane offset `off`
  lanePoint(i, j, dirIdx, along, off, out = new THREE.Vector3()) {
    const d = DIRS[dirIdx];
    const r = rightOf(d);
    return out.set(this.c[i] + d.x * along + r.x * off, 0, this.c[j] + d.z * along + r.z * off);
  }

  // Points along the straight segment from intersection A=(i,j) heading dirIdx to the stop point of B.
  segmentPoints(i, j, dirIdx, off, startAlong = EXIT_DIST, spacing = 4) {
    const pts = [];
    const end = CITY.cell - STOP_DIST;
    for (let a = startAlong; a < end; a += spacing) pts.push({ p: this.lanePoint(i, j, dirIdx, a, off), slow: false });
    pts.push({ p: this.lanePoint(i, j, dirIdx, end, off), slow: false, stop: true });
    return pts;
  }

  // Curved points through intersection (i,j) from dirIn to dirOut.
  turnPoints(i, j, dirIn, dirOut, off) {
    const pe = this.lanePoint(i, j, dirIn, -STOP_DIST, off);
    const px = this.lanePoint(i, j, dirOut, EXIT_DIST, off);
    const d = DIRS[dirIn];
    const k = (px.x - pe.x) * d.x + (px.z - pe.z) * d.z;
    const ctrl = new THREE.Vector3(pe.x + d.x * k, 0, pe.z + d.z * k);
    const straight = dirIn === dirOut;
    const pts = [];
    const steps = 6;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const p = new THREE.Vector3();
      if (straight) p.lerpVectors(pe, px, t);
      else {
        const u = 1 - t;
        p.set(u * u * pe.x + 2 * u * t * ctrl.x + t * t * px.x, 0, u * u * pe.z + 2 * u * t * ctrl.z + t * t * px.z);
      }
      pts.push({ p, slow: !straight });
    }
    return pts;
  }

  // Grid route from a vehicle position to a target: list of corner points (intersection centers)
  // ending at the target. Prefers the segment end ahead of `forward` to avoid U-turns.
  planRoute(pos, forward, target) {
    const c = this.c;
    const n = this.n;
    const clampI = (i) => Math.max(0, Math.min(n - 1, i));
    const goal = [this.nearestIndex(target.x), this.nearestIndex(target.z)];
    const fi = (pos.x - c[0]) / CITY.cell;
    const fj = (pos.z - c[0]) / CITY.cell;
    const rj = clampI(Math.round(fj));
    const onX = Math.abs(pos.z - c[rj]) < CITY.roadWidth; // on a road running along x
    const cands = onX
      ? [[clampI(Math.floor(fi)), rj], [clampI(Math.ceil(fi)), rj]]
      : [[clampI(Math.round(fi)), clampI(Math.floor(fj))], [clampI(Math.round(fi)), clampI(Math.ceil(fj))]];
    let [i, j] = cands[0];
    let bestCost = Infinity;
    for (const [ci, cj] of cands) {
      const behind = (c[ci] - pos.x) * forward.x + (c[cj] - pos.z) * forward.z < -2 ? 35 : 0;
      const cost = Math.hypot(c[ci] - pos.x, c[cj] - pos.z) + (Math.abs(ci - goal[0]) + Math.abs(cj - goal[1])) * CITY.cell + behind;
      if (cost < bestCost) {
        bestCost = cost;
        [i, j] = [ci, cj];
      }
    }
    const pts = [new THREE.Vector3(c[i], 0, c[j])];
    const xFirst = Math.abs(goal[0] - i) >= Math.abs(goal[1] - j);
    const stepX = () => {
      while (i !== goal[0]) {
        i += Math.sign(goal[0] - i);
        pts.push(new THREE.Vector3(c[i], 0, c[j]));
      }
    };
    const stepZ = () => {
      while (j !== goal[1]) {
        j += Math.sign(goal[1] - j);
        pts.push(new THREE.Vector3(c[i], 0, c[j]));
      }
    };
    if (xFirst) {
      stepX();
      stepZ();
    } else {
      stepZ();
      stepX();
    }
    // keep only corners and the last node
    const route = [];
    for (let k = 0; k < pts.length; k++) {
      const prev = pts[k - 1];
      const next = pts[k + 1];
      if (!prev || !next || (prev.x !== next.x && prev.z !== next.z)) route.push(pts[k]);
    }
    route.push(new THREE.Vector3(target.x, 0, target.z));
    return route;
  }

  // Valid exit directions at (i,j) arriving with dirIn (no U-turns).
  exits(i, j, dirIn) {
    const out = [];
    for (const dOut of [dirIn, (dirIn + 1) % 4, (dirIn + 3) % 4]) {
      const d = DIRS[dOut];
      if (this.valid(i + d.x, j + d.z)) out.push(dOut);
    }
    return out;
  }
}
