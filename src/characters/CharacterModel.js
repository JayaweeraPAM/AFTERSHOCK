import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { canon } from './clips.js';
import { getTemplate, validLook, DEFAULT_LOOK } from './CharacterLibrary.js';
import { capeUniforms } from '../heroes/HeroCostume.js';

// A skinned, skeletal-animated human for the local player and remote players. Faces +Z, feet at the
// group origin. Drop-in for the old primitive PlayerModel API (animate / aimPose / punchPose /
// deadPose / applyPose / setWeapon / muzzle / phase) plus vehicle seating and look switching.
//
// Layers, evaluated every frame in applyPose():
//   1. AnimationMixer: locomotion (idle / walk / run, speed-blended with a shared gait phase) and
//      full-body states (jump, land, enterCar, drive, exitCar, dead, handsUp) cross-faded by damped weights.
//   2. Procedural layer on top: two-bone IK for aiming (follows camera pitch), punching and hands
//      on the steering wheel, spine/head aim bend and weapon recoil.
// LOD: three meshes (full / ~35% / ~10% triangles) picked by camera distance; far characters update
// their animation at a lower rate and are hidden beyond LOD_HIDE.

const FADE = 9; // weight blend speed (1/s) -> ~0.25 s transitions
const LOD_DIST = [14, 40];
const LOD_HIDE = 150;
const WALK_REF = 1.6; // m/s the walk clip looks right at
const RUN_REF = 5.2;
const CROWD_ONLY = new Set(['phone', 'smoke', 'talk', 'listen', 'browse', 'loiter', 'aim']);
const CAR_GROUND_Y = -0.59; // road height in a vehicle body's local frame (VehicleLibrary.WHEEL_REST_Y) // road height in a vehicle body's local frame

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _e = new THREE.Vector3();
const _t = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _gq = new THREE.Quaternion();
const _wc = new THREE.Vector3();

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// --- weapons (props, held in the right hand; barrel along +Z, grip along -Y, origin at the grip) ---
const gunMat = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.35, metalness: 0.75 });
function box(w, h, d, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), gunMat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function makePistol() {
  const g = new THREE.Group();
  g.add(box(0.032, 0.035, 0.19, 0, 0.035, 0.06), box(0.03, 0.11, 0.045, 0, -0.03, 0), box(0.012, 0.03, 0.035, 0, -0.005, 0.045));
  return g;
}
function makeSMG() {
  const g = new THREE.Group();
  g.add(
    box(0.045, 0.07, 0.36, 0, 0.04, 0.1),
    box(0.03, 0.1, 0.045, 0, -0.035, 0),
    box(0.025, 0.14, 0.03, 0, -0.06, 0.12),
    box(0.02, 0.02, 0.12, 0, 0.05, 0.33),
    box(0.035, 0.05, 0.16, 0, 0.03, -0.14),
  );
  return g;
}

export class CharacterModel {
  static camera = null; // set by the game; used for LOD

  constructor(look = DEFAULT_LOOK) {
    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ';
    this.phase = 0;
    this.look = null;

    // intent for this frame (set by animate / aimPose / … before applyPose)
    this.speed = 0;
    this.grounded = true;
    this.airTime = 0;
    this.groundTime = 1;
    this.aimReq = null;
    this.punchReq = -1;
    this.deadReq = false;
    this.handsUpReq = false;
    this.steer = 0;
    this.recoil = 0;
    // superhero pose layer (fly / flyFast / hover / swing / crawl / cast / slam), see heroPose()
    this.heroReq = null;
    this.heroOpt = null;
    this.heroMode = null;
    this.heroW = 0;
    this.noLand = false;
    this.capeFlow = 0;

    this.state = 'loco';
    this.stateTime = 0;
    this.aimW = 0;
    this.punchW = 0;
    this.wheelW = 0;
    this.pitch = 0;
    this.twoHanded = false;
    this.lod = 0;
    this.animAccum = 0;
    this._last = performance.now();

    // vehicle seating
    this.seat = null; // { parent, seatPos, doorPos, prevParent }
    this._touched = new Map(); // bone -> mixer rotation before the procedural layer

    this.gun = new THREE.Group();
    this.gun.matrixAutoUpdate = false;
    this.pistolMesh = makePistol();
    this.smgMesh = makeSMG();
    this.gun.add(this.pistolMesh, this.smgMesh);
    this.muzzle = new THREE.Object3D();
    this.gun.add(this.muzzle);
    this.group.add(this.gun);
    this.weapon = null;
    this.setWeapon(null);

    this.setLook(look);
  }

  // --- appearance -------------------------------------------------------------------------------
  setLook(id) {
    id = validLook(id);
    if (id === this.look && this.inner) return;
    const tpl = getTemplate(id);
    if (!tpl) throw new Error('Characters not loaded (call loadCharacters() first)');
    if (this.inner) {
      this._touched.clear();
      this.mixer.stopAllAction();
      this.group.remove(this.inner);
    }
    this.look = id;
    this.tpl = tpl;
    this.inner = SkeletonUtils.clone(tpl.scene);
    this.group.add(this.inner);
    this.bones = {};
    this.lodMeshes = [[], [], []];
    this.inner.traverse((o) => {
      if (o.isBone && !this.bones[canon(o.name)]) this.bones[canon(o.name)] = o;
      if (o.isSkinnedMesh) this.lodMeshes[o.userData.lod].push(o);
    });
    this._setLOD(0, true);

    this.mixer = new THREE.AnimationMixer(this.inner);
    this.actions = {};
    for (const [name, clip] of Object.entries(tpl.clips)) {
      if (CROWD_ONLY.has(name)) continue; // NPC gestures, played by the CrowdRenderer
      const a = this.mixer.clipAction(clip);
      const loop = ['idle', 'walk', 'run', 'sit', 'drive'].includes(name);
      a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      a.clampWhenFinished = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions[name] = a;
    }
    this.actions.walk.timeScale = 0;
    this.actions.run.timeScale = 0;
    this.weights = Object.fromEntries(Object.keys(this.actions).map((n) => [n, n === 'idle' ? 1 : 0]));
    this.gait = 0;
    this.inner.updateMatrixWorld(true);
    const b = this.bones;
    this.armLen =
      b.RightArm.getWorldPosition(_a).distanceTo(b.RightForeArm.getWorldPosition(_b)) +
      _b.distanceTo(b.RightHand.getWorldPosition(_c));
    this.height = tpl.def.height;
    // hero cape: per-character flow value (speed / flight) fed to the shared cape shader
    this.cape = this.inner.getObjectByName('heroCape') || null;
    if (this.cape) this.cape.onBeforeRender = () => (capeUniforms.uFlow.value = this.capeFlow);
    // a re-skin while seated keeps the seat
    if (this.seat) this._placeSeat(1);
  }

  setWeapon(name) {
    this.weapon = name;
    this.pistolMesh.visible = name === 'pistol';
    this.smgMesh.visible = name === 'smg';
    this.gun.visible = !!name;
  }

  // --- per-frame intent (same API as the old PlayerModel) -------------------------------------------
  animate(dt, speed, grounded) {
    this.speed = speed;
    if (grounded) {
      if (this.airTime > 0.45 && speed < 3 && !this.noLand) this._setState('land');
      this.groundTime += dt;
      this.airTime = 0;
    } else {
      this.airTime += dt;
      this.groundTime = 0;
    }
    this.grounded = grounded;
  }

  aimPose(pitch, twoHanded) {
    this.aimReq = pitch;
    this.twoHanded = twoHanded;
  }

  punchPose(t) {
    this.punchReq = t;
  }

  deadPose() {
    this.deadReq = true;
  }

  handsUp() {
    this.handsUpReq = true;
  }

  // superhero body language for this frame; opt: { anchor: Vector3 (swing), target: Vector3 (cast), phase }
  heroPose(mode, opt = null) {
    this.heroReq = mode;
    this.heroOpt = opt;
  }

  shoot() {
    this.recoil = 1;
  }

  setSteer(v) {
    this.steer = v;
  }

  // --- vehicles -----------------------------------------------------------------------------------
  // vehicleModel: a VehicleModel (has .body group and the .driver seat marker)
  enterVehicle(vehicleModel, animate = true) {
    if (this.seat?.vm === vehicleModel) return;
    // the car's driver marker sits at shoulder height; seat the character so its shoulders land there
    const marker = vehicleModel.driver.position;
    const shoulderY = this.tpl.rest.LeftArm.pos.y;
    const seatPos = new THREE.Vector3(marker.x, marker.y - shoulderY + 0.04, marker.z - 0.12);
    // standing on the ground beside the driver's door (chassis origin sits ~0.55 m above the road)
    const doorPos = new THREE.Vector3(seatPos.x + 0.85, CAR_GROUND_Y, seatPos.z - 0.15);
    this.seat = { vm: vehicleModel, seatPos, doorPos, prevParent: this.group.parent };
    vehicleModel.body.add(this.group);
    this.group.rotation.set(0, 0, 0);
    this._setState(animate ? 'enterCar' : 'drive');
    this._placeSeat(animate ? 0 : 1);
  }

  exitVehicle(animate = true) {
    if (!this.seat) return;
    const parent = this.seat.prevParent;
    this.seat = null;
    if (parent) parent.add(this.group);
    else this.group.removeFromParent();
    this.steer = 0;
    this._setState(animate ? 'exitCar' : 'loco');
  }

  get inVehicle() {
    return !!this.seat;
  }

  _placeSeat(k) {
    const { seatPos, doorPos } = this.seat;
    // move mostly in the middle of the clip (step in, then drop into the seat)
    const t = smooth(0.15, 0.85, k);
    this.group.position.lerpVectors(doorPos, seatPos, t);
    this.group.position.y = THREE.MathUtils.lerp(doorPos.y, seatPos.y, smooth(0.4, 1, k));
    this.group.rotation.y = -(1 - t) * 1.2; // turn from facing the car to facing forward
  }

  _setState(s) {
    if (s === this.state) return;
    this.state = s;
    this.stateTime = 0;
    const a = this.actions[s];
    if (a) a.reset().play();
  }

  _pickState() {
    if (this.deadReq) return 'dead';
    if (this.seat) {
      if (this.state === 'enterCar' && this.stateTime < this.actions.enterCar.getClip().duration) return 'enterCar';
      return 'drive';
    }
    if (this.handsUpReq) return 'handsUp';
    if (this.heroReq && HERO_AIR_POSES.has(this.heroReq)) return 'loco'; // posed procedurally over idle
    if (this.state === 'exitCar' && this.stateTime < this.actions.exitCar.getClip().duration && this.speed < 1.5) return 'exitCar';
    if (!this.grounded && this.airTime > 0.12) return 'jump';
    if (this.state === 'land' && this.stateTime < 0.35 && this.speed < 3) return 'land';
    return 'loco';
  }

  // --- evaluation ---------------------------------------------------------------------------------
  applyPose() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this._last) / 1000);
    this._last = now;

    this._setState(this._pickState());
    this.stateTime += dt;
    if (this.seat) this._placeSeat(this.state === 'enterCar' ? this.stateTime / this.actions.enterCar.getClip().duration : 1);

    // LOD + culling
    const cam = CharacterModel.camera;
    let dist = 0;
    if (cam) {
      this.group.getWorldPosition(_v);
      dist = _v.distanceTo(cam.position);
    }
    if (dist > LOD_HIDE) {
      this.inner.visible = false;
      this.gun.visible = false;
      this._clearRequests();
      return;
    }
    this.inner.visible = true;
    this.gun.visible = !!this.weapon && !this.seat;
    const lod = dist < LOD_DIST[0] ? 0 : dist < LOD_DIST[1] ? 1 : 2;
    this._setLOD(lod);

    // far away: animate at a reduced rate
    this.animAccum += dt;
    const step = lod === 2 ? 1 / 12 : lod === 1 ? 1 / 30 : 0;
    if (this.animAccum < step) {
      this._clearRequests();
      return;
    }
    const adt = this.animAccum;
    this.animAccum = 0;

    this._updateWeights(adt);
    this._restoreOverlay();
    this.mixer.update(adt);
    this.group.updateMatrixWorld(true);
    this._overlays(adt, lod);
    this._placeGun();
    this._clearRequests();
  }

  // The mixer only writes a bone when its animated value changes, so procedural edits from the last
  // frame would stick (and accumulate) on static poses. Undo them before the mixer runs.
  _restoreOverlay() {
    for (const [bone, q] of this._touched) bone.quaternion.copy(q);
    this._touched.clear();
  }

  _clearRequests() {
    this.aimReq = null;
    this.punchReq = -1;
    this.deadReq = false;
    this.handsUpReq = false;
    this.heroReq = null;
  }

  _updateWeights(dt) {
    const k = damp(FADE, dt);
    const w = this.weights;
    let stateSum = 0;
    for (const n of Object.keys(w)) {
      if (n === 'idle' || n === 'walk' || n === 'run') continue;
      w[n] += ((n === this.state ? 1 : 0) - w[n]) * k;
      if (w[n] < 0.001) w[n] = 0;
      stateSum += w[n];
    }
    const loco = Math.max(0, 1 - stateSum);

    // locomotion blend + shared gait phase so walk and run stay in step while blending
    const s = this.speed;
    const moving = smooth(0.15, 1.2, s);
    const runMix = smooth(2.2, 4.4, s);
    const tw = { idle: 1 - moving, walk: moving * (1 - runMix), run: moving * runMix };
    for (const n of ['idle', 'walk', 'run']) w[n] += (tw[n] * loco - w[n]) * Math.min(1, k * 1.5);

    const walk = this.actions.walk;
    const run = this.actions.run;
    const wd = walk.getClip().duration;
    const rd = run.getClip().duration;
    const walkRate = THREE.MathUtils.clamp(s / WALK_REF, 0.6, 2.0) / wd;
    const runRate = THREE.MathUtils.clamp(s / RUN_REF, 0.65, 1.8) / rd;
    const rate = moving > 0.01 ? THREE.MathUtils.lerp(walkRate, runRate, runMix) : 0;
    this.gait = (this.gait + rate * dt) % 1;
    this.phase += rate * dt * Math.PI * 2;
    walk.time = this.gait * wd;
    run.time = this.gait * rd;

    for (const [n, a] of Object.entries(this.actions)) a.setEffectiveWeight(w[n]);
  }

  // --- procedural layer -----------------------------------------------------------------------------
  _overlays(dt, lod) {
    const b = this.bones;
    _touched = this._touched;
    this.group.getWorldQuaternion(_gq);

    // aim
    const aiming = this.aimReq !== null && !this.seat && this.state !== 'dead';
    this.aimW += ((aiming ? 1 : 0) - this.aimW) * damp(14, dt);
    if (aiming) this.pitch = this.aimReq;
    this.recoil = Math.max(0, this.recoil - dt * 9);
    // punch
    const punching = this.punchReq >= 0;
    this.punchW += ((punching ? 1 : 0) - this.punchW) * damp(20, dt);
    // hands on the wheel
    const driving = this.seat && this.state === 'drive';
    this.wheelW += ((driving ? 1 : 0) - this.wheelW) * damp(8, dt);

    if (this.aimW > 0.01) {
      const w = this.aimW;
      const pitch = this.pitch - this.recoil * 0.12;
      // bend the spine toward the aim pitch
      _v.set(1, 0, 0).applyQuaternion(_gq);
      rotateBoneWorld(b.Spine1, _v, pitch * 0.35 * w);
      rotateBoneWorld(b.Spine2 || b.Spine1, _v, pitch * 0.25 * w);
      // aim direction in world space
      const dir = _t.set(0, -Math.sin(pitch), Math.cos(pitch)).applyQuaternion(_gq);
      const sh = b.RightArm.getWorldPosition(_a);
      const reach = this.twoHanded ? 0.78 : 0.95;
      const target = _c.copy(sh).addScaledVector(dir, this.armLen * reach);
      if (this.twoHanded) target.addScaledVector(_v2.set(1, 0, 0).applyQuaternion(_gq), 0.12); // toward the chest centre
      target.y -= this.twoHanded ? 0.04 : 0;
      target.addScaledVector(dir, -this.recoil * 0.05);
      const pole = _e.set(-0.6, -1, -0.3).applyQuaternion(_gq);
      solveTwoBone(b.RightArm, b.RightForeArm, b.RightHand, target, pole, w);
      if (this.twoHanded || this.weapon === 'pistol') {
        // support hand on the weapon
        b.RightHand.getWorldPosition(_b);
        const sup = _b.addScaledVector(dir, this.weapon === 'smg' ? 0.2 : 0.02).addScaledVector(_v2.set(1, 0, 0).applyQuaternion(_gq), 0.03);
        sup.y -= 0.03;
        const lpole = _e.set(0.8, -1, -0.2).applyQuaternion(_gq);
        solveTwoBone(b.LeftArm, b.LeftForeArm, b.LeftHand, sup, lpole, w * 0.95);
      }
      // keep the head looking down the sights
      _v.set(1, 0, 0).applyQuaternion(_gq);
      if (b.Head) rotateBoneWorld(b.Head, _v, pitch * 0.3 * w);
    }

    if (this.punchW > 0.01) {
      const t = Math.max(0, this.punchReq);
      const k = Math.sin(t * Math.PI);
      const sh = b.RightArm.getWorldPosition(_a);
      const fwd = _t.set(0, 0, 1).applyQuaternion(_gq);
      const target = _c.copy(sh).addScaledVector(fwd, this.armLen * (0.35 + 0.6 * k));
      target.addScaledVector(_v2.set(1, 0, 0).applyQuaternion(_gq), 0.12 * k);
      target.y -= 0.05;
      solveTwoBone(b.RightArm, b.RightForeArm, b.RightHand, target, _e.set(-1, -0.6, -0.4).applyQuaternion(_gq), this.punchW);
      _v.set(0, 1, 0);
      rotateBoneWorld(b.Spine1, _v, -0.25 * k * this.punchW);
    }

    if (this.wheelW > 0.01 && lod < 2) {
      // steering wheel in character space, in front of the chest; hands at 10 and 2 o'clock
      const s = this.height / 1.8;
      // placed from the character's own shoulder height so every body type reaches it the same way
      const hips = this.tpl.rest.Hips.pos;
      const shoulderY = this.tpl.rest.LeftArm.pos.y;
      const tilt = 0.45;
      const centre = _wc.set(0, shoulderY - 0.24 * s, hips.z + 0.36 * s);
      const turn = -this.steer * 1.2;
      for (const [side, ang] of [
        ['Left', 1.05],
        ['Right', -1.05],
      ]) {
        const a = ang + turn;
        _b.set(Math.sin(a) * 0.17 * s, Math.cos(a) * Math.cos(tilt) * 0.17 * s, -Math.cos(a) * Math.sin(tilt) * 0.17 * s).add(centre);
        this.group.localToWorld(_b);
        const sx = side === 'Left' ? 1 : -1;
        const pole = _e.set(sx * 0.9, -1, -0.2).applyQuaternion(_gq);
        solveTwoBone(b[`${side}Arm`], b[`${side}ForeArm`], b[`${side}Hand`], _b, pole, this.wheelW);
      }
      // lean into turns
      _v.set(0, 0, 1).applyQuaternion(_gq);
      rotateBoneWorld(b.Spine1, _v, this.steer * 0.08 * this.wheelW);
    }

    // superhero poses
    if (this.heroReq) this.heroMode = this.heroReq;
    this.heroW += ((this.heroReq ? 1 : 0) - this.heroW) * damp(10, dt);
    if (this.heroW > 0.01 && this.heroMode && !this.seat && this.state !== 'dead') this._heroOverlay(this.heroMode, this.heroOpt, this.heroW);
  }

  // shoulder-relative arm target in character space (units of arm length)
  _armTo(side, x, y, z, w, poleX = 0, poleY = -1, poleZ = -0.3) {
    const b = this.bones;
    const sh = b[`${side}Arm`].getWorldPosition(_h1);
    const t = _h2.set(x, y, z).multiplyScalar(this.armLen).applyQuaternion(_gq).add(sh);
    const pole = _h3.set(poleX, poleY, poleZ).applyQuaternion(_gq);
    solveTwoBone(b[`${side}Arm`], b[`${side}ForeArm`], b[`${side}Hand`], t, pole, w);
  }

  _armAt(side, worldTarget, w) {
    const b = this.bones;
    const sh = b[`${side}Arm`].getWorldPosition(_h1);
    const d = _h2.copy(worldTarget).sub(sh);
    const len = d.length() || 1;
    d.multiplyScalar(Math.min(1, (this.armLen * 0.98) / len)).add(sh);
    const pole = _h3.set(side === 'Left' ? 0.8 : -0.8, -1, -0.3).applyQuaternion(_gq);
    solveTwoBone(b[`${side}Arm`], b[`${side}ForeArm`], b[`${side}Hand`], d, pole, w);
  }

  // point a limb segment along a character-space direction
  _limb(bone, child, x, y, z, w) {
    if (!bone || !child) return;
    const p = bone.getWorldPosition(_h1);
    const t = _h2.set(x, y, z).normalize().applyQuaternion(_gq).add(p);
    aimBone(bone, child, t, w);
  }

  _heroOverlay(mode, o, w) {
    const b = this.bones;
    const ph = o?.phase ?? 0;
    if (mode === 'flyFast') {
      // classic flight: lead fist forward (overhead, body is pitched ~85°), other arm back along the body
      this._armTo('Right', -0.1, 0.98, 0.15, w, -1, 0, -0.2);
      this._armTo('Left', 0.18, -0.95, -0.15, w, 1, 0, -0.3);
      this._limb(b.LeftUpLeg, b.LeftLeg, 0.06, -1, -0.12, w);
      this._limb(b.LeftLeg, b.LeftFoot, 0.02, -1, -0.2, w);
      this._limb(b.RightUpLeg, b.RightLeg, -0.06, -1, -0.04, w);
      this._limb(b.RightLeg, b.RightFoot, -0.02, -1, -0.45, w);
    } else if (mode === 'fly') {
      this._armTo('Right', -0.25, -0.6, 0.55, w, -1, -0.5, 0);
      this._armTo('Left', 0.25, -0.6, 0.55, w, 1, -0.5, 0);
      this._limb(b.LeftUpLeg, b.LeftLeg, 0.05, -1, -0.08, w);
      this._limb(b.LeftLeg, b.LeftFoot, 0, -1, -0.15, w);
      this._limb(b.RightUpLeg, b.RightLeg, -0.05, -1, 0.15, w);
      this._limb(b.RightLeg, b.RightFoot, 0, -1, -0.55, w);
    } else if (mode === 'hover') {
      const s = Math.sin(ph) * 0.05;
      this._armTo('Right', -0.5, -0.8 + s, 0.15, w, -1, -0.4, -0.4);
      this._armTo('Left', 0.5, -0.8 - s, 0.15, w, 1, -0.4, -0.4);
      this._limb(b.LeftUpLeg, b.LeftLeg, 0.08, -1, 0.1, w);
      this._limb(b.LeftLeg, b.LeftFoot, 0, -1, -0.3, w);
      this._limb(b.RightUpLeg, b.RightLeg, -0.06, -1, -0.05, w);
      this._limb(b.RightLeg, b.RightFoot, 0, -1, -0.15, w);
    } else if (mode === 'swing') {
      if (o?.anchor) this._armAt('Right', o.anchor, w);
      this._armTo('Left', 0.75, -0.3, -0.35, w, 1, -0.3, -0.5);
      this._limb(b.LeftUpLeg, b.LeftLeg, 0.1, -0.55, 0.85, w);
      this._limb(b.LeftLeg, b.LeftFoot, 0, -1, -0.35, w);
      this._limb(b.RightUpLeg, b.RightLeg, -0.08, -0.85, 0.45, w);
      this._limb(b.RightLeg, b.RightFoot, 0, -1, -0.6, w);
    } else if (mode === 'crawl') {
      const s = Math.sin(ph);
      this._armTo('Right', -0.45, 0.45 + 0.25 * s, 0.55, w, -1, -0.2, 0.2);
      this._armTo('Left', 0.45, 0.45 - 0.25 * s, 0.55, w, 1, -0.2, 0.2);
      this._limb(b.LeftUpLeg, b.LeftLeg, 0.45, -0.55 - 0.25 * s, 0.6, w);
      this._limb(b.LeftLeg, b.LeftFoot, 0.1, -1, 0.1, w);
      this._limb(b.RightUpLeg, b.RightLeg, -0.45, -0.55 + 0.25 * s, 0.6, w);
      this._limb(b.RightLeg, b.RightFoot, -0.1, -1, 0.1, w);
    } else if (mode === 'cast') {
      if (o?.target) this._armAt('Right', o.target, w);
      if (o?.both && o?.target) this._armAt('Left', o.target, w);
    } else if (mode === 'slam') {
      this._armTo('Right', -0.2, 0.9, 0.3, w, -1, 0, 0);
      this._armTo('Left', 0.2, 0.9, 0.3, w, 1, 0, 0);
    } else if (mode === 'charge') {
      this._armTo('Right', -0.15, -0.25, 0.75, w, -1, -0.6, 0);
      this._armTo('Left', 0.15, -0.25, 0.75, w, 1, -0.6, 0);
    }
  }

  _placeGun() {
    if (!this.weapon) return;
    const b = this.bones;
    const hand = b.RightHand.getWorldPosition(_a);
    const finger = (b.RightHandMiddle1 || b.RightHandIndex1).getWorldPosition(_b);
    const fingerDir = _v.subVectors(finger, hand).normalize();
    this.group.getWorldQuaternion(_gq);
    let fwd;
    if (this.aimW > 0.5) {
      fwd = _t.set(0, -Math.sin(this.pitch - this.recoil * 0.12), Math.cos(this.pitch - this.recoil * 0.12)).applyQuaternion(_gq);
    } else {
      // lowered: barrel follows the fingers, tipped forward a bit
      fwd = _t.copy(fingerDir).addScaledVector(_v2.set(0, 0, 1).applyQuaternion(_gq), 0.6).normalize();
    }
    const up = _v2.set(0, 1, 0);
    if (Math.abs(up.dot(fwd)) > 0.95) up.set(0, 0, 1).applyQuaternion(_gq);
    const x = _c.crossVectors(up, fwd).normalize();
    const y = _e.crossVectors(fwd, x).normalize();
    // grip sits in the palm, a little toward the fingers
    const pos = hand.addScaledVector(fingerDir, 0.06 * (this.height / 1.8)).addScaledVector(y, 0.01);
    _m.makeBasis(x, y, fwd).setPosition(pos);
    _m2.copy(this.group.matrixWorld).invert();
    this.gun.matrix.multiplyMatrices(_m2, _m);
    this.gun.matrixWorldNeedsUpdate = true;
    this.muzzle.position.set(0, 0.04, this.weapon === 'smg' ? 0.4 : 0.16);
  }

  _setLOD(lod, force = false) {
    if (lod === this.lod && !force) return;
    this.lod = lod;
    this.lodMeshes.forEach((list, i) => {
      for (const m of list) m.visible = i === lod;
    });
  }

  dispose() {
    this.mixer?.stopAllAction();
    this.group.removeFromParent();
  }
}

const HERO_AIR_POSES = new Set(['fly', 'flyFast', 'hover', 'swing', 'crawl']);
const _h1 = new THREE.Vector3();
const _h2 = new THREE.Vector3();
const _h3 = new THREE.Vector3();

// bones edited by the procedural layer this frame (set by CharacterModel._overlays)
let _touched = null;
function touch(bone) {
  if (_touched && !_touched.has(bone)) _touched.set(bone, bone.quaternion.clone());
}

// Rotate a bone by `angle` about a world-space axis (keeps children attached).
function rotateBoneWorld(bone, axisWorld, angle) {
  if (!bone || !angle) return;
  touch(bone);
  bone.getWorldQuaternion(_q);
  _q2.setFromAxisAngle(axisWorld, angle).multiply(_q);
  bone.parent.getWorldQuaternion(_q3).invert();
  bone.quaternion.copy(_q3.multiply(_q2));
  bone.updateMatrixWorld(true);
}

// Point `bone` so the direction from it to `child` becomes `toDir` (world), blended by weight.
function aimBone(bone, child, toPos, weight) {
  touch(bone);
  const p = bone.getWorldPosition(_v);
  const c = child.getWorldPosition(_v2);
  const from = c.sub(p).normalize();
  const to = _v3.copy(toPos).sub(p).normalize();
  _q2.setFromUnitVectors(from, to);
  bone.getWorldQuaternion(_q);
  _q2.multiply(_q);
  bone.parent.getWorldQuaternion(_q3).invert();
  _q3.multiply(_q2);
  bone.quaternion.slerp(_q3, weight);
  bone.updateMatrixWorld(true);
}

const _ia = new THREE.Vector3();
const _ib = new THREE.Vector3();
const _ic = new THREE.Vector3();
const _id = new THREE.Vector3();
const _ip = new THREE.Vector3();
const _ie = new THREE.Vector3();
// Analytic two-bone IK (shoulder-elbow-hand / hip-knee-foot). pole: world direction the elbow bends toward.
function solveTwoBone(upper, lower, end, target, pole, weight) {
  if (!upper || !lower || !end || weight <= 0) return;
  const a = upper.getWorldPosition(_ia);
  const b = lower.getWorldPosition(_ib);
  const c = end.getWorldPosition(_ic);
  const lab = a.distanceTo(b);
  const lbc = b.distanceTo(c);
  const tgt = target.clone ? target : _id.copy(target);
  const d = _id.subVectors(tgt, a);
  const dist = THREE.MathUtils.clamp(d.length(), 0.01, (lab + lbc) * 0.999);
  d.normalize();
  const cosA = THREE.MathUtils.clamp((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const pp = _ip.copy(pole).addScaledVector(d, -pole.dot(d));
  if (pp.lengthSq() < 1e-6) pp.set(0, -1, 0);
  pp.normalize();
  const elbow = _ie.copy(a).addScaledVector(d, cosA * lab).addScaledVector(pp, sinA * lab);
  const handTarget = a.clone().addScaledVector(d, dist);
  aimBone(upper, lower, elbow, weight);
  aimBone(lower, end, handTarget, weight);
}
