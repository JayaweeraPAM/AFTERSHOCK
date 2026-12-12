import * as THREE from 'three';
import { getVehicleTemplate } from '../VehicleLibrary.js';

// Visual tank built from the imported model template (TankLibrary.prepareTank). Same interface as
// VehicleModel so Vehicle / Player / Multiplayer use it unchanged:
//   group (follows the chassis), body (sprung hull), wheels[4] (physics wheel markers, not drawn),
//   driver (seat marker), bodyMat / tailMat / reverseMat, setLights / setColor / setDamageLook / updateLOD.
// Tank extras: turret (yaw) -> mantlet (pitch) -> barrel (recoil), road wheels / sprockets / idlers spun
// per side, track textures scrolled per side, muzzle position for firing.

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3(1, 0, 0);

export class TankModel {
  static LOD_DIST = [30, 85];

  constructor(spec, color) {
    const tpl = getVehicleTemplate(spec.id);
    if (!tpl?.tank) throw new Error(`tank model "${spec.id}" not loaded`);
    this.isTank = true;
    this.spec = spec;
    this.tpl = tpl;
    this.group = new THREE.Group();
    this.body = new THREE.Group(); // sprung hull
    this.group.add(this.body);
    this.baseColor = new THREE.Color(color);
    this.lod = 0;

    // per-tank material copies where we animate / tint (tracks scroll, damage darkens)
    const matMap = new Map();
    this.tintMats = [];
    this.trackMats = { L: [], R: [] };
    const mat = (src, trackSide = null) => {
      const key = trackSide ? `${src.uuid}:${trackSide}` : src.uuid;
      if (matMap.has(key)) return matMap.get(key);
      const m = src.clone();
      if (trackSide) {
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
          if (!m[k]) continue;
          m[k] = m[k].clone();
          m[k].wrapS = m[k].wrapT = THREE.RepeatWrapping;
          m[k].needsUpdate = true;
        }
        this.trackMats[trackSide].push(m);
      }
      m.userData.baseColor = m.color.clone();
      this.tintMats.push(m);
      matMap.set(key, m);
      return m;
    };
    const build = (lods, parent, trackSide = null, shadow = true) =>
      lods.map((parts, i) => {
        const g = new THREE.Group();
        for (const { geometry, material } of parts) {
          const mesh = new THREE.Mesh(geometry, mat(material, trackSide));
          mesh.castShadow = shadow && i < 2;
          mesh.receiveShadow = i === 0;
          g.add(mesh);
        }
        g.visible = i === 0;
        parent.add(g);
        return g;
      });
    this.lodSets = [];

    // hull
    this.lodSets.push(build(tpl.hull, this.body));
    // tracks (scrolling texture per side)
    for (const tr of tpl.tracks) this.lodSets.push(build(tr.lods, this.body, tr.side));
    // running gear: each wheel is its own group, spun about its axle
    this.roadWheels = tpl.wheels.map((w) => {
      const g = new THREE.Group();
      g.position.copy(w.centre);
      this.body.add(g);
      this.lodSets.push(build(w.lods, g));
      return { g, side: w.side, radius: w.radius, spin: 0 };
    });
    // turret (yaw about the ring centre) -> mantlet/gun (pitch about the trunnions) -> barrel (recoil)
    this.turret = new THREE.Group();
    this.turret.position.copy(tpl.turretPivot);
    this.body.add(this.turret);
    this.lodSets.push(build(tpl.turret, this.turret));
    this.gun = new THREE.Group();
    this.gun.position.copy(tpl.gunPivot);
    this.turret.add(this.gun);
    this.barrel = new THREE.Group(); // recoils along the bore
    this.gun.add(this.barrel);
    this.lodSets.push(build(tpl.gun, this.barrel));
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.copy(tpl.muzzle);
    this.barrel.add(this.muzzle);

    // physics wheel markers (Vehicle.sync writes their transforms; nothing is drawn)
    this.wheels = [0, 1, 2, 3].map(() => {
      const o = new THREE.Object3D();
      this.group.add(o);
      return o;
    });
    this.hubs = null;

    // driver seat marker: commander's hatch on the turret roof (character hidden inside the hull)
    this.driver = new THREE.Object3D();
    this.driver.position.copy(spec.seat);
    this.driver.visible = false;
    this.body.add(this.driver);

    this.bodyMat = new THREE.MeshStandardMaterial({ color });
    this.tailMat = new THREE.MeshStandardMaterial();
    this.reverseMat = new THREE.MeshStandardMaterial();
  }

  // turret yaw (rad, hull-relative, + = left), gun elevation (rad, + = up), recoil 0..1
  setTurret(yaw, pitch, recoil = 0) {
    this.turret.rotation.y = yaw;
    this.gun.rotation.x = -pitch;
    // fast kick back, slower run-out (recoil goes 1 -> 0)
    const k = recoil > 0.85 ? (1 - recoil) / 0.15 : recoil / 0.85;
    this.barrel.position.z = -this.spec.tank.recoilLength * k;
  }

  // Advance the running gear by the distance each track moved (m): wheels spin, track texture scrolls.
  driveTracks(distL, distR) {
    for (const w of this.roadWheels) {
      const d = w.side === 'L' ? distL : distR;
      w.spin += d / w.radius;
      w.g.quaternion.setFromAxisAngle(_x, w.spin);
    }
    const t = this.spec.tank;
    for (const [side, d] of [['L', distL], ['R', distR]]) {
      for (const m of this.trackMats[side]) {
        const off = (d / t.trackTexLength) * t.trackScrollSign;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
          if (!m[k]) continue;
          if (t.trackScrollAxis === 'u') m[k].offset.x += off;
          else m[k].offset.y += off;
        }
      }
    }
  }

  // remote players' tanks: no physics, roll both tracks by the distance covered
  spinWheels(dist) {
    this.driveTracks(dist, dist);
  }

  // world-space gun pivot (trunnions) -> used for aiming
  gunPivotWorld(out) {
    this.group.updateMatrixWorld(true);
    return this.gun.getWorldPosition(out);
  }

  // [muzzle position, barrel direction] in world space
  muzzleWorld(pos, dir) {
    this.group.updateMatrixWorld(true);
    this.muzzle.getWorldPosition(pos);
    _m.extractRotation(this.barrel.matrixWorld);
    dir.set(0, 0, 1).applyMatrix4(_m).normalize();
    return [pos, dir];
  }

  updateLOD(camPos) {
    if (!camPos || this.lodSets[0].length < 2) return;
    const d = this.group.position.distanceTo(camPos);
    const [a, b] = TankModel.LOD_DIST;
    const lod = d < a ? 0 : d < b ? 1 : 2;
    if (lod === this.lod) return;
    for (const set of this.lodSets) {
      set[this.lod].visible = false;
      set[Math.min(lod, set.length - 1)].visible = true;
    }
    this.lod = lod;
  }

  setUnderglow() {}
  setLights() {}

  // health 0..1; wrecked -> scorched
  setDamageLook(health01, wrecked) {
    const k = wrecked ? 0.18 : 0.55 + 0.45 * health01;
    for (const m of this.tintMats) m.color.copy(m.userData.baseColor).multiplyScalar(k);
  }

  // the camouflage paint is the model's texture: colour choices don't repaint the tank
  setColor(color) {
    this.baseColor.setHex(color);
    this.bodyMat.color.setHex(color);
  }
}
