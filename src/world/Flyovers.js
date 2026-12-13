import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';
import { pbrMaps } from './TextureLibrary.js';

// Elevated highways (decorative, but solid): two straight decks over road centrelines, stacked where they
// cross, plus a banked quarter-circle connector ramp. They continue past the shore over the sea and fade
// into the haze. Portal bents (two curb-line columns + cap beam) stand only in free sidewalk slots, never on
// lanes, crosswalks or intersections, so traffic, police and pedestrians are never blocked.
// Ambient traffic drives on the decks (one instanced mesh).

const ROAD_A = 4; // road-centre index: deck A runs along z over x = roadCenters[4]
const ROAD_B = 6; // deck B runs along x over z = roadCenters[6]
const TOP_A = 12;
const TOP_B = 19;
const CONNECTOR_R = 50;
const DECK_HALF = 6.35; // incl. barriers
const GIRDER = 1.4; // deck structural depth below the road surface
const COLUMN_INSET = 1.0; // from the block edge: the 0.58 m-radius column stands fully on the sidewalk (clear of the kerb)
const BENT_SLOTS = [5.5, 25, 44, 58.5]; // t along a block side: clear of lamps / trees / bins / hydrants
const EXT = CITY.size / 2 + 330; // decks run out over the sea

const smooth = (t) => t * t * (3 - 2 * t);

// ---- route plan (pure data; City._layout uses it to keep buildings out of the connector's way) ----------
export function planFlyovers(roadCenters) {
  const a = roadCenters[ROAD_A];
  const b = roadCenters[ROAD_B];
  const routes = [];
  const straight = (id, axis, c, top) => {
    const pts = [];
    for (let s = -EXT; s <= EXT + 1e-6; s += 8) pts.push(axis === 'z' ? new THREE.Vector3(c, top, s) : new THREE.Vector3(s, top, c));
    return { id, axis, c, top, pts, half: DECK_HALF, straight: true };
  };
  routes.push(straight('A', 'z', a, TOP_A));
  routes.push(straight('B', 'x', b, TOP_B));
  // (the curved connector ramp between the decks was removed: it rendered broken)
  return routes;
}

// Lowest deck height over an axis-aligned rect (for capping buildings under the connector), or Infinity.
export function flyoverClearance(routes, x0, z0, x1, z1) {
  let min = Infinity;
  for (const r of routes) {
    if (r.straight) continue; // straight decks only cross roads
    const m = r.half + 1.5;
    for (const p of r.pts) {
      if (p.x > x0 - m && p.x < x1 + m && p.z > z0 - m && p.z < z1 + m) min = Math.min(min, p.y - GIRDER - 2);
    }
  }
  return min;
}

// ---- geometry ----------------------------------------------------------------------------------------
// Cross-section, clockwise in (s = right, u = up); `top` marks the road surface (darker vertex colour).
function deckProfile(half) {
  const w = half - 0.35;
  return [
    [-w, 0, 'top'], [w, 0], [w, 1.0], [half, 1.0], [half, -0.35], [half * 0.7, -0.35], [half * 0.7, -GIRDER],
    [half * 0.25, -GIRDER], [half * 0.25, -0.35], [-half * 0.25, -0.35], [-half * 0.25, -GIRDER], [-half * 0.7, -GIRDER],
    [-half * 0.7, -0.35], [-half, -0.35], [-half, 1.0], [-w, 1.0], [-w, 0],
  ];
}

const _T = new THREE.Vector3();
const _S = new THREE.Vector3();
const _U = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// Sweep a profile along a polyline; flat-shaded per profile edge; uv in metres / 4.
function sweep(pts, profile, bank = 0) {
  const n = pts.length;
  const frames = [];
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[Math.min(n - 1, i + 1)];
    _T.subVectors(p1, p0).setY(0).normalize();
    const S = new THREE.Vector3().crossVectors(_T, UP).normalize();
    const U = UP.clone();
    if (bank) {
      U.applyAxisAngle(_T, bank);
      S.applyAxisAngle(_T, bank);
    }
    if (i > 0) dist += pts[i].distanceTo(pts[i - 1]);
    frames.push({ p: pts[i], S, U, d: dist });
  }
  const pos = [];
  const nrm = [];
  const uv = [];
  const col = [];
  let per = 0;
  for (let e = 0; e < profile.length - 1; e++) {
    const [as, au, tag] = profile[e];
    const [bs, bu] = profile[e + 1];
    const dx = bs - as;
    const dy = bu - au;
    const len = Math.hypot(dx, dy);
    const ns = -dy / len;
    const nu = dx / len;
    const shade = tag === 'top' ? 0.42 : nu < -0.5 ? 0.82 : 1; // asphalt deck surface, slightly darker soffit
    const v0 = per / 4;
    const v1 = (per + len) / 4;
    per += len;
    for (let i = 0; i < n - 1; i++) {
      const f0 = frames[i];
      const f1 = frames[i + 1];
      const P = (f, s, u) => [f.p.x + f.S.x * s + f.U.x * u, f.p.y + f.S.y * s + f.U.y * u, f.p.z + f.S.z * s + f.U.z * u];
      const A0 = P(f0, as, au);
      const B0 = P(f0, bs, bu);
      const A1 = P(f1, as, au);
      const B1 = P(f1, bs, bu);
      const N0 = [f0.S.x * ns + f0.U.x * nu, f0.S.y * ns + f0.U.y * nu, f0.S.z * ns + f0.U.z * nu];
      const N1 = [f1.S.x * ns + f1.U.x * nu, f1.S.y * ns + f1.U.y * nu, f1.S.z * ns + f1.U.z * nu];
      const u0 = f0.d / 4;
      const u1 = f1.d / 4;
      // two triangles (A0, B0, B1), (A0, B1, A1): counter-clockwise seen from outside
      pos.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1);
      nrm.push(...N0, ...N0, ...N1, ...N0, ...N1, ...N1);
      uv.push(u0, v0, u0, v1, u1, v1, u0, v0, u1, v1, u1, v0);
      for (let k = 0; k < 6; k++) col.push(shade, shade, shade);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// end cap: a flat box closing the deck end (so it doesn't read hollow from afar)
function capBox(p, axisX, half, top) {
  const g = new THREE.BoxGeometry(axisX ? 0.6 : half * 2, GIRDER + 1.0, axisX ? half * 2 : 0.6);
  g.translate(p.x, top - GIRDER / 2 + 0.5 - 0.35, p.z);
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(0.9), 3));
  return g.toNonIndexed();
}

export class Flyovers {
  constructor(group, city, physics, routes) {
    this.routes = routes;
    this.group = group;
    const maps = pbrMaps('concrete_wall_008', 1, city.anisotropy, { ao: false });
    this.mat = new THREE.MeshStandardMaterial({ color: 0xd6d1c8, roughness: 0.9, vertexColors: true, ...(maps || {}) });
    // columns / cap beams: same concrete, no vertex colours (instanced geometry has no colour attribute)
    this.structMat = new THREE.MeshStandardMaterial({ color: 0xd6d1c8, roughness: 0.9, ...(maps || {}) });
    this.lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.meshes = [];
    const lights = [];
    const columns = [];
    const caps = [];

    for (const r of routes) {
      const profile = deckProfile(r.half);
      // chunks of ~96 m so frustum culling (and the shadow pass) only draws nearby pieces
      const step = r.straight ? 12 : r.pts.length;
      for (let i = 0; i < r.pts.length - 1; i += step) {
        const pts = r.pts.slice(i, Math.min(r.pts.length, i + step + 1));
        const geo = sweep(pts, profile, r.bank || 0);
        const mesh = new THREE.Mesh(geo, this.mat);
        mesh.castShadow = mesh.receiveShadow = true;
        geo.computeBoundingSphere();
        mesh.name = `flyover-${r.id}`;
        group.add(mesh);
        this.meshes.push(mesh);
      }
      if (r.straight) {
        const axisX = r.axis === 'x';
        for (const end of [r.pts[0], r.pts[r.pts.length - 1]]) {
          const m = new THREE.Mesh(capBox(end, axisX, r.half, r.top), this.mat);
          group.add(m);
          this.meshes.push(m);
        }
        this._straightColliders(physics, r);
        this._bents(city, r, columns, caps);
        // warm strip lights under both deck edges (glow at night), one per 24 m
        for (let s = -EXT + 12; s < EXT; s += 24) {
          for (const side of [-1, 1]) {
            const o = side * (r.half - 0.6);
            lights.push(axisX ? { x: s, y: r.top - 0.4, z: r.c + o, sx: 20, sz: 0.12 } : { x: r.c + o, y: r.top - 0.4, z: s, sx: 0.12, sz: 20 });
          }
        }
      } else {
        this._curveColliders(physics, r);
        this._connectorColumns(city, r, columns);
      }
    }

    // bents: columns (cylinders) + cap beams
    const dummy = new THREE.Object3D();
    if (columns.length) {
      const colMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.58, 1, 14).translate(0, 0.5, 0), this.structMat, columns.length);
      columns.forEach((c, k) => {
        dummy.position.set(c.x, c.y0, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, c.y1 - c.y0, 1);
        dummy.updateMatrix();
        colMesh.setMatrixAt(k, dummy.matrix);
        colMesh.setColorAt(k, new THREE.Color(0.95, 0.95, 0.95));
      });
      colMesh.castShadow = colMesh.receiveShadow = true;
      colMesh.computeBoundingSphere();
      group.add(colMesh);
      this.meshes.push(colMesh);
    }
    if (caps.length) {
      const capMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.structMat, caps.length);
      caps.forEach((c, k) => {
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(c.sx, c.sy, c.sz);
        dummy.updateMatrix();
        capMesh.setMatrixAt(k, dummy.matrix);
        capMesh.setColorAt(k, new THREE.Color(0.88, 0.88, 0.88));
      });
      capMesh.castShadow = capMesh.receiveShadow = true;
      capMesh.computeBoundingSphere();
      group.add(capMesh);
      this.meshes.push(capMesh);
    }
    if (lights.length) {
      const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.08, 1), this.lightMat, lights.length);
      lights.forEach((l, k) => {
        dummy.position.set(l.x, l.y, l.z);
        dummy.scale.set(l.sx, 1, l.sz);
        dummy.updateMatrix();
        lm.setMatrixAt(k, dummy.matrix);
      });
      lm.computeBoundingSphere();
      group.add(lm);
    }
    // for city.aoRects (contact shadows at the column feet)
    this.columnFeet = columns.filter((c) => c.y0 > -0.5).map((c) => ({ x: c.x, z: c.z, w: 1.1, d: 1.1, y: c.y0, width: 1.4 }));
    this._buildTraffic(group);
    const a = city.roadCenters[ROAD_A];
    const b = city.roadCenters[ROAD_B];
    // bench / photo pose: on the sidewalk under deck A, looking along it toward the stacked crossing
    this.benchPose = { name: 'flyover', cam: [a - 9.4, 2.0, b - 66], look: [a + 4, 9.5, b + 30], hour: 10.5, rain: 0, player: [a - 9, 0.5, b - 58] };
  }

  _straightColliders(physics, r) {
    const axisX = r.axis === 'x';
    for (let s = -EXT; s < EXT; s += 40) {
      const m = s + 20;
      const [x, z] = axisX ? [m, r.c] : [r.c, m];
      const hx = axisX ? 20 : r.half;
      const hz = axisX ? r.half : 20;
      physics.addStaticBox(x, r.top - 0.7, z, hx, 0.7, hz);
      for (const side of [-1, 1]) {
        const o = side * (r.half - 0.17);
        if (axisX) physics.addStaticBox(x, r.top + 0.5, z + o, 20, 0.5, 0.17);
        else physics.addStaticBox(x + o, r.top + 0.5, z, 0.17, 0.5, 20);
      }
    }
  }

  _curveColliders(physics, r) {
    for (let i = 0; i < r.pts.length - 1; i += 2) {
      const p0 = r.pts[i];
      const p1 = r.pts[Math.min(r.pts.length - 1, i + 2)];
      const len = p0.distanceTo(p1);
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      physics.addStaticBox((p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - 0.7, (p0.z + p1.z) / 2, r.half, 0.7, len / 2 + 0.2, yaw);
    }
  }

  // portal bents along a straight deck: columns on both curb lines in free slots (+ out over the beach)
  _bents(city, r, columns, caps) {
    const axisX = r.axis === 'x';
    const span = CITY.roadWidth / 2 + COLUMN_INSET; // column offset from the road centre
    const capY = r.top - GIRDER - 0.6;
    const addBent = (s, ground) => {
      for (const side of [-1, 1]) {
        const o = side * span;
        const [x, z] = axisX ? [s, r.c + o] : [r.c + o, s];
        columns.push({ x, z, y0: ground, y1: capY - 0.6 });
        this._colliders.push([x, (ground + capY) / 2, z, 0.55, (capY - ground) / 2, 0.55]);
      }
      const [x, z] = axisX ? [s, r.c] : [r.c, s];
      caps.push({ x, y: capY, z, sx: axisX ? 1.4 : span * 2 + 1.4, sy: 1.2, sz: axisX ? span * 2 + 1.4 : 1.4 });
    };
    this._colliders ||= [];
    const half = CITY.size / 2;
    for (let j = 0; j < CITY.blocks; j++) {
      const a0 = CITY.origin + j * CITY.cell + CITY.roadWidth; // block side start along the road
      for (const t of BENT_SLOTS) addBent(a0 + t, CITY.curbHeight);
    }
    // beach and sea: a bent every 26 m, footings below the sand / water line
    for (let s = half + 20; s < EXT - 5; s += 26) {
      addBent(s, -1.2);
      addBent(-s, -1.2);
    }
    for (const c of this._colliders) city.physics.addStaticBox(...c);
    this._colliders.length = 0;
  }

  // single columns under the connector where it passes over a block's lot (never on roads / sidewalks)
  _connectorColumns(city, r, columns) {
    const rng = mulberry32(17);
    for (let i = 4; i < r.pts.length - 4; i += 4) {
      const p = r.pts[i];
      const b = city.blockAt(Math.floor((p.x - CITY.origin) / CITY.cell), Math.floor((p.z - CITY.origin) / CITY.cell));
      if (!b) continue;
      const m = CITY.sidewalk + 0.8;
      if (p.x < b.x0 + m || p.x > b.x1 - m || p.z < b.z0 + m || p.z > b.z1 - m) continue;
      const y1 = p.y - GIRDER - 0.2;
      columns.push({ x: p.x, z: p.z, y0: CITY.curbHeight, y1 });
      city.physics.addStaticBox(p.x, y1 / 2, p.z, 0.55, y1 / 2, 0.55);
      rng();
    }
  }

  // ---- ambient deck traffic ------------------------------------------------------------------------
  _buildTraffic(group) {
    const rng = mulberry32(4040);
    const body = new THREE.BoxGeometry(1.8, 0.7, 4.3).translate(0, 0.55, 0);
    const cabin = new THREE.BoxGeometry(1.6, 0.55, 2.2).translate(0, 1.15, -0.2);
    const geo = new THREE.BufferGeometry();
    {
      const a = body.toNonIndexed();
      const b = cabin.toNonIndexed();
      const merge = (k) => new Float32Array([...a.attributes[k].array, ...b.attributes[k].array]);
      geo.setAttribute('position', new THREE.BufferAttribute(merge('position'), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(merge('normal'), 3));
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.4 });
    this.cars = [];
    const COLORS = [0xe8e8e8, 0x1d1f24, 0x8a1d1d, 0x2a4f8a, 0x9aa0a6, 0xd9b24a, 0x3b3f45, 0xf2f2f2];
    for (const r of this.routes) {
      if (!r.straight) continue;
      for (let k = 0; k < 14; k++) {
        const lane = [-4.6, -1.6, 1.6, 4.6][k % 4];
        const dir = lane < 0 ? 1 : -1; // keep right
        this.cars.push({ r, lane, dir, s: -EXT + rng() * EXT * 2, v: 17 + rng() * 9, color: COLORS[Math.floor(rng() * COLORS.length)] });
      }
    }
    const mesh = new THREE.InstancedMesh(geo, mat, this.cars.length);
    const c = new THREE.Color();
    this.cars.forEach((car, k) => mesh.setColorAt(k, c.set(car.color)));
    mesh.castShadow = true;
    mesh.frustumCulled = false; // (instances move along 1.3 km of deck)
    group.add(mesh);
    this.trafficMesh = mesh;
    // tail / head lights
    const lgeo = new THREE.BoxGeometry(1.5, 0.12, 0.05);
    this.tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.05, 0.04) });
    this.headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.3, 1.1) });
    this.tails = new THREE.InstancedMesh(lgeo, this.tailMat, this.cars.length);
    this.heads = new THREE.InstancedMesh(lgeo, this.headMat, this.cars.length);
    this.tails.frustumCulled = this.heads.frustumCulled = false;
    group.add(this.tails, this.heads);
    this._dummy = new THREE.Object3D();
  }

  update(dt, night) {
    const d = this._dummy;
    const m = this.trafficMesh;
    if (!m) return;
    for (let k = 0; k < this.cars.length; k++) {
      const car = this.cars[k];
      car.s += car.v * car.dir * dt;
      if (car.s > EXT - 4) car.s = -EXT + 4;
      if (car.s < -EXT + 4) car.s = EXT - 4;
      const r = car.r;
      const axisX = r.axis === 'x';
      const x = axisX ? car.s : r.c + car.lane; // (heading +z, the right-hand side is -x)
      const z = axisX ? r.c - car.lane : car.s; // (heading +x, the right-hand side is +z)
      const yaw = axisX ? (car.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : car.dir > 0 ? 0 : Math.PI;
      d.position.set(x, r.top, z);
      d.rotation.set(0, yaw, 0);
      d.updateMatrix();
      m.setMatrixAt(k, d.matrix);
      // lights: tail at the back (-local z), head at the front
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      d.position.set(x - fx * 2.17, r.top + 0.75, z - fz * 2.17);
      d.updateMatrix();
      this.tails.setMatrixAt(k, d.matrix);
      d.position.set(x + fx * 2.17, r.top + 0.62, z + fz * 2.17);
      d.updateMatrix();
      this.heads.setMatrixAt(k, d.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
    this.tails.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    const n = night ?? 0;
    this.tailMat.color.setRGB(0.5 + 1.6 * n, 0.03 + 0.04 * n, 0.03 + 0.03 * n);
    this.headMat.color.setRGB(0.4 + 1.2 * n, 0.4 + 1.1 * n, 0.38 + 0.9 * n);
    this.lightMat.color.setScalar(0.35 + 2.4 * n);
  }
}
