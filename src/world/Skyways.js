import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';

// Skybridges between facing towers across a street, and an elevated monorail loop around downtown with a
// three-car train. Everything is instanced / merged (a few draw calls); colliders on decks and beams.

const MONO_ROADS = [3, 7]; // the loop follows these road-centre indices on both axes
const MONO_Y = 26; // rail top (clear of both flyover decks: 12 m / 19 m)
const MONO_OFFSET = CITY.roadWidth / 2 + 1.0; // the beam runs just inside the curb line (columns fully on the sidewalk)
const MONO_CORNER = 6;
const MONO_SLOTS = [12.5, 32, 51.5]; // column t-slots along a block side (clear of lamps, trees, props)
const BRIDGE_MIN_Y = 32;

const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function instanced(geo, mat, list, fn, shadow = true) {
  if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  const d = new THREE.Object3D();
  list.forEach((it, k) => {
    d.position.set(0, 0, 0);
    d.rotation.set(0, 0, 0);
    d.scale.set(1, 1, 1);
    fn(it, d);
    d.updateMatrix();
    mesh.setMatrixAt(k, d.matrix);
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export class Skyways {
  constructor(group, city, physics) {
    this.group = group;
    this.city = city;
    this.frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.45, metalness: 0.6 });
    this.glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2a36, roughness: 0.08, metalness: 0.85 });
    this.concreteMat = new THREE.MeshStandardMaterial({ color: 0xbab5ac, roughness: 0.85 });
    this.lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this._bridges(group, city, physics);
    this._monorail(group, city, physics);
  }

  // ---- skybridges --------------------------------------------------------------------------------
  _bridges(group, city, physics) {
    const rng = mulberry32(6262);
    const tall = city.buildings.filter((b) => b.h > 48 && b.kind !== 'podium');
    const cand = [];
    for (const A of tall) {
      for (const B of tall) {
        if (A === B) continue;
        // across a street in +x
        const gx = B.x - B.w / 2 - (A.x + A.w / 2);
        const oz0 = Math.max(A.z - A.d / 2, B.z - B.d / 2);
        const oz1 = Math.min(A.z + A.d / 2, B.z + B.d / 2);
        if (gx > 18 && gx < 36 && oz1 - oz0 > 7) cand.push({ A, B, axis: 'x', x0: A.x + A.w / 2, x1: B.x - B.w / 2, c: (oz0 + oz1) / 2 });
        // across a street in +z
        const gz = B.z - B.d / 2 - (A.z + A.d / 2);
        const ox0 = Math.max(A.x - A.w / 2, B.x - B.w / 2);
        const ox1 = Math.min(A.x + A.w / 2, B.x + B.w / 2);
        if (gz > 18 && gz < 36 && ox1 - ox0 > 7) cand.push({ A, B, axis: 'z', x0: A.z + A.d / 2, x1: B.z - B.d / 2, c: (ox0 + ox1) / 2 });
      }
    }
    const used = new Set();
    const bridges = [];
    // deterministic shuffle, then take up to 8 that don't share a tower
    for (let i = cand.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [cand[i], cand[j]] = [cand[j], cand[i]];
    }
    for (const c of cand) {
      if (bridges.length >= 8 || used.has(c.A) || used.has(c.B)) continue;
      const top = Math.min(c.A.h, c.B.h);
      const y = Math.max(BRIDGE_MIN_Y, Math.min(top - 7, top * (0.55 + rng() * 0.15)));
      if (y > top - 6) continue;
      used.add(c.A);
      used.add(c.B);
      bridges.push({ ...c, y });
    }
    this.bridges = bridges;
    const W = 4.6; // bridge width
    const H = 4.0; // inner height
    const slabs = [];
    const glass = [];
    const ribs = [];
    const lights = [];
    for (const b of bridges) {
      const len = b.x1 - b.x0;
      const mid = (b.x0 + b.x1) / 2;
      const at = (along, y, across) => (b.axis === 'x' ? [along, y, across] : [across, y, along]);
      const size = (sAlong, sy, sAcross) => (b.axis === 'x' ? [sAlong, sy, sAcross] : [sAcross, sy, sAlong]);
      slabs.push({ p: at(mid, b.y - 0.3, b.c), s: size(len, 0.6, W + 0.4) });
      slabs.push({ p: at(mid, b.y + H + 0.25, b.c), s: size(len, 0.5, W + 0.4) });
      glass.push({ p: at(mid, b.y + H / 2, b.c), s: size(len, H, W) });
      for (let a = b.x0 + 1.5; a < b.x1 - 1; a += 3) {
        for (const side of [-1, 1]) ribs.push({ p: at(a, b.y + H / 2, b.c + side * (W / 2 + 0.08)), s: size(0.25, H, 0.2) });
      }
      lights.push({ p: at(mid, b.y + H - 0.15, b.c), s: size(len - 1, 0.08, 1.2) });
      // colliders: floor + roof
      const [fx, fy, fz] = at(mid, b.y - 0.3, b.c);
      const [hx, , hz] = size(len / 2, 0, W / 2 + 0.2);
      physics.addStaticBox(fx, fy, fz, hx, 0.3, hz);
      physics.addStaticBox(fx, b.y + H + 0.25, fz, hx, 0.25, hz);
    }
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const put = (it, d) => {
      d.position.set(...it.p);
      d.scale.set(...it.s);
    };
    for (const m of [
      instanced(unit, this.concreteMat, slabs, put),
      instanced(unit, this.glassMat, glass, put),
      instanced(unit, this.frameMat, ribs, put),
      instanced(unit, this.lightMat, lights, put, false),
    ]) {
      if (m) group.add(m);
    }
  }

  // ---- monorail -----------------------------------------------------------------------------------
  _monorail(group, city, physics) {
    const c = city.roadCenters;
    const lo = c[MONO_ROADS[0]] + MONO_OFFSET;
    const hi = c[MONO_ROADS[1]] - MONO_OFFSET;
    const r = MONO_CORNER;
    // closed loop (counter-clockwise seen from above): straight sides + quarter-circle corners
    const pts = [];
    const arc = (cx, cz, a0) => {
      for (let k = 0; k <= 6; k++) {
        const a = a0 + (k / 6) * (Math.PI / 2);
        pts.push(new THREE.Vector3(cx + Math.cos(a) * r, MONO_Y, cz + Math.sin(a) * r));
      }
    };
    const side = (x0, z0, x1, z1) => {
      const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / 12));
      for (let k = 1; k < n; k++) pts.push(new THREE.Vector3(x0 + ((x1 - x0) * k) / n, MONO_Y, z0 + ((z1 - z0) * k) / n));
    };
    arc(hi - r, lo + r, -Math.PI / 2); // corner (hi, lo)
    side(hi, lo + r, hi, hi - r);
    arc(hi - r, hi - r, 0);
    side(hi - r, hi, lo + r, hi);
    arc(lo + r, hi - r, Math.PI / 2);
    side(lo, hi - r, lo, lo + r);
    arc(lo + r, lo + r, Math.PI);
    side(lo + r, lo, hi - r, lo);
    this.loop = pts;
    // cumulative length for the train
    this.loopLen = [0];
    for (let i = 1; i <= pts.length; i++) this.loopLen.push(this.loopLen[i - 1] + pts[i - 1].distanceTo(pts[i % pts.length]));
    this.loopTotal = this.loopLen[pts.length];

    // beam: segments between consecutive points
    const beams = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const len = a.distanceTo(b);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      beams.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, len: len + 0.15, yaw });
      if (len > 2) physics.addStaticBox((a.x + b.x) / 2, MONO_Y - 0.75, (a.z + b.z) / 2, 0.55, 0.75, len / 2, yaw);
    }
    const beamMesh = instanced(new THREE.BoxGeometry(1.0, 1.5, 1, 1, 1, 1).translate(0, -0.75, 0), this.concreteMat, beams, (b, d) => {
      d.position.set(b.x, MONO_Y, b.z);
      d.rotation.set(0, b.yaw, 0);
      d.scale.set(1, 1, b.len);
    });
    // columns on the inner curb line, in free slots of every block side the loop passes
    const cols = [];
    const curbY = CITY.curbHeight;
    for (let k = MONO_ROADS[0]; k < MONO_ROADS[1]; k++) {
      const a0 = CITY.origin + k * CITY.cell + CITY.roadWidth; // block side start
      for (const t of MONO_SLOTS) {
        const s = a0 + t;
        cols.push([lo, s], [hi, s], [s, lo], [s, hi]);
      }
    }
    const colMesh = instanced(new THREE.CylinderGeometry(0.45, 0.55, 1, 12).translate(0, 0.5, 0), this.concreteMat, cols, ([x, z], d) => {
      d.position.set(x, curbY, z);
      d.scale.set(1, MONO_Y - 1.5 - curbY, 1);
    });
    for (const [x, z] of cols) physics.addStaticBox(x, (MONO_Y - 1.5) / 2, z, 0.5, (MONO_Y - 1.5) / 2, 0.5);
    this.columnFeet = cols.map(([x, z]) => ({ x, z, w: 1, d: 1, y: curbY, width: 1.3 }));
    for (const m of [beamMesh, colMesh]) if (m) group.add(m);

    // the train: 3 cars, each a merged body + window band + roof light (one instanced mesh per material)
    this.cars = 3;
    this.carLen = 11;
    const bodyGeo = box(2.9, 2.9, this.carLen - 0.6, 0, 1.75, 0);
    const skirt = box(2.3, 0.6, this.carLen - 1.2, 0, 0.3, 0);
    const bodyMerged = new THREE.BufferGeometry();
    {
      const a = bodyGeo.toNonIndexed();
      const b = skirt.toNonIndexed();
      const m = (k) => new Float32Array([...a.attributes[k].array, ...b.attributes[k].array]);
      bodyMerged.setAttribute('position', new THREE.BufferAttribute(m('position'), 3));
      bodyMerged.setAttribute('normal', new THREE.BufferAttribute(m('normal'), 3));
    }
    this.trainBody = new THREE.InstancedMesh(bodyMerged, new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.3, metalness: 0.3 }), this.cars);
    this.trainWin = new THREE.InstancedMesh(box(2.96, 0.9, this.carLen - 1.6, 0, 2.15, 0), this.glassMat, this.cars);
    this.trainStripeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.8, 1.2) });
    this.trainStripe = new THREE.InstancedMesh(box(2.98, 0.12, this.carLen - 0.8, 0, 1.45, 0), this.trainStripeMat, this.cars);
    this.trainWinMat = this.glassMat;
    for (const m of [this.trainBody, this.trainWin, this.trainStripe]) {
      m.frustumCulled = false;
      m.castShadow = m !== this.trainStripe;
      group.add(m);
    }
    this.trainS = 0;
    this._d = new THREE.Object3D();
    this._p = new THREE.Vector3();
    this._q = new THREE.Vector3();
  }

  _at(s, out) {
    const L = this.loopLen;
    const n = this.loop.length;
    s = ((s % this.loopTotal) + this.loopTotal) % this.loopTotal;
    // binary search the segment
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (L[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = this.loop[lo];
    const b = this.loop[(lo + 1) % n];
    const t = (s - L[lo]) / Math.max(1e-6, L[lo + 1] - L[lo]);
    return out.copy(a).lerp(b, t);
  }

  update(dt, night) {
    if (!this.loop) return;
    this.trainS += dt * 21;
    const d = this._d;
    for (let k = 0; k < this.cars; k++) {
      const s = this.trainS - k * (this.carLen + 0.6);
      const p = this._at(s, this._p);
      const q = this._at(s + 2, this._q);
      d.position.set(p.x, MONO_Y, p.z);
      d.rotation.set(0, Math.atan2(q.x - p.x, q.z - p.z), 0);
      d.updateMatrix();
      this.trainBody.setMatrixAt(k, d.matrix);
      this.trainWin.setMatrixAt(k, d.matrix);
      this.trainStripe.setMatrixAt(k, d.matrix);
    }
    for (const m of [this.trainBody, this.trainWin, this.trainStripe]) m.instanceMatrix.needsUpdate = true;
    const n = night ?? 0;
    this.lightMat.color.setScalar(0.5 + 2.2 * n);
    this.trainStripeMat.color.setRGB(0.1 + 0.3 * n, 0.6 + 1.2 * n, 0.9 + 1.5 * n);
  }
}
