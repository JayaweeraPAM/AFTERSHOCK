// GPS navigation: a waypoint set from the big map + the shortest route to it along the road grid.
// The city is a full grid of roads (CITY.blocks + 1 roads per axis), so the route is a Dijkstra over
// the intersections, with the player and the waypoint snapped onto their nearest road segment.
import * as THREE from 'three';
import { CITY } from '../utils/constants.js';

const ARRIVE_DIST = 14; // m: waypoint is cleared when you get this close
const REROUTE_MOVE = 6; // m the player must move before the route is recomputed

export class Navigation {
  constructor(game) {
    this.game = game;
    this.target = null; // {x, z} snapped to a road
    this.route = []; // [{x, z}, ...] from the player to the target
    this._from = new THREE.Vector2(1e9, 1e9);
    this.rc = game.city.roadCenters;

    // waypoint beam in the world, so it's visible on screen too
    const geo = new THREE.CylinderGeometry(1.2, 1.2, 220, 12, 1, true);
    geo.translate(0, 110, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3df0, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    this.beam = new THREE.Mesh(geo, mat);
    this.beam.visible = false;
    this.beam.frustumCulled = false;
    this.beam.layers.set(0);
    game.scene.add(this.beam);
  }

  // nearest point on the road network to (x, z): {x, z, axis:'x'|'z', line index, segment index}
  snap(x, z) {
    const rc = this.rc;
    const n = rc.length;
    const clamp = (v) => Math.max(rc[0], Math.min(rc[n - 1], v));
    let best = null;
    for (let i = 0; i < n; i++) {
      // vertical road x = rc[i]
      const pz = clamp(z);
      const dv = Math.hypot(x - rc[i], z - pz);
      if (!best || dv < best.d) best = { d: dv, x: rc[i], z: pz, vertical: true, line: i };
      // horizontal road z = rc[i]
      const px = clamp(x);
      const dh = Math.hypot(x - px, z - rc[i]);
      if (dh < best.d) best = { d: dh, x: px, z: rc[i], vertical: false, line: i };
    }
    // segment between intersections k and k+1 along the road
    const along = best.vertical ? best.z : best.x;
    best.seg = Math.min(n - 2, Math.max(0, Math.floor((along - rc[0]) / CITY.cell)));
    return best;
  }

  setTarget(x, z) {
    const s = this.snap(x, z);
    this.target = { x: s.x, z: s.z };
    this._from.set(1e9, 1e9);
    this.beam.position.set(s.x, 0, s.z);
    this.beam.visible = true;
    this.game.hud?.toast?.('Waypoint set', 1.2);
  }

  clear() {
    this.target = null;
    this.route = [];
    this.beam.visible = false;
  }

  _endpoints(s) {
    // the two intersections at the ends of the snapped segment, as node ids (ix * n + iz)
    const n = this.rc.length;
    return s.vertical
      ? [s.line * n + s.seg, s.line * n + s.seg + 1]
      : [s.seg * n + s.line, (s.seg + 1) * n + s.line];
  }

  _compute(px, pz) {
    const rc = this.rc;
    const n = rc.length;
    const N = n * n;
    const S = N;
    const G = N + 1;
    const pos = (id) => (id === S ? this._s : id === G ? this.target : { x: rc[Math.floor(id / n)], z: rc[id % n] });
    const s = (this._s = this.snap(px, pz));
    const g = this.snap(this.target.x, this.target.z);
    const sEnds = this._endpoints(s);
    const gEnds = this._endpoints(g);
    const sameSeg = s.vertical === g.vertical && s.line === g.line && s.seg === g.seg;

    const dist = new Float64Array(N + 2).fill(Infinity);
    const prev = new Int32Array(N + 2).fill(-1);
    const done = new Uint8Array(N + 2);
    const len = (a, b) => {
      const A = pos(a);
      const B = pos(b);
      return Math.abs(A.x - B.x) + Math.abs(A.z - B.z);
    };
    const neighbours = (id) => {
      if (id === S) return sameSeg ? [...sEnds, G] : sEnds;
      if (id === G) return [];
      const ix = Math.floor(id / n);
      const iz = id % n;
      const out = [];
      if (ix > 0) out.push(id - n);
      if (ix < n - 1) out.push(id + n);
      if (iz > 0) out.push(id - 1);
      if (iz < n - 1) out.push(id + 1);
      if (gEnds.includes(id)) out.push(G);
      return out;
    };
    dist[S] = 0;
    // ~123 nodes: a linear-scan Dijkstra is plenty
    for (;;) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < N + 2; i++) if (!done[i] && dist[i] < best) (best = dist[i]), (u = i);
      if (u < 0 || u === G) break;
      done[u] = 1;
      for (const v of neighbours(u)) {
        const d = dist[u] + len(u, v);
        if (d < dist[v]) (dist[v] = d), (prev[v] = u);
      }
    }
    const route = [];
    for (let id = G; id >= 0; id = prev[id]) {
      const p = pos(id);
      route.push({ x: p.x, z: p.z });
      if (id === S) break;
    }
    route.push({ x: px, z: pz });
    this.route = route.reverse();
  }

  get distance() {
    let d = 0;
    for (let i = 1; i < this.route.length; i++) d += Math.hypot(this.route[i].x - this.route[i - 1].x, this.route[i].z - this.route[i - 1].z);
    return d;
  }

  update() {
    if (!this.target) return;
    const p = this.game.player.position;
    if (Math.hypot(p.x - this.target.x, p.z - this.target.z) < ARRIVE_DIST) {
      this.clear();
      this.game.hud?.toast?.('You have arrived', 2);
      return;
    }
    if (Math.hypot(p.x - this._from.x, p.z - this._from.y) > REROUTE_MOVE) {
      this._from.set(p.x, p.z);
      this._compute(p.x, p.z);
    } else if (this.route.length) {
      this.route[0] = { x: p.x, z: p.z }; // keep the line glued to the player between reroutes
    }
    // beam pulses gently
    this.beam.material.opacity = 0.28 + 0.1 * Math.sin(performance.now() / 300);
  }
}
