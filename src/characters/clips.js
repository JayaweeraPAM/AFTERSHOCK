import * as THREE from 'three';

// "mixamorigLeftArm" / "mixamorig:LeftArm" / "LeftArm" -> "LeftArm"
export const canon = (name) => name.replace(/^mixamorig:?/, '');

// Builds every character's AnimationClips:
//  * retarget(): copies the Soldier's motion-capture clips onto another skeleton. Works in model space:
//      targetWorld = sourceWorld * sourceRest^-1 * targetRest
//    so differing bone orientations / proportions between rigs don't matter (all rest in a T-pose).
//    The hips translation is scaled by the hip-height ratio.
//  * author(): bakes hand-authored poses into bone keyframe tracks. Each pose lists model-space
//    rotations per bone (applied parent-first on top of the character's own idle pose), so the same
//    numbers produce the same motion on every rig.
// Model space: character faces +Z, its left is +X, up is +Y.
//   Limb hanging down: rotate -X = swing forward, +Z = left limb outward (mirror for right).

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

const LOCO = ['Idle', 'Walk', 'Run'];

export function buildClips(tpl, source) {
  const src = source.scene.userData.gltfAnimations;
  for (const name of LOCO) {
    const clip = src.find((c) => c.name === name);
    if (clip) tpl.clips[name.toLowerCase()] = retarget(clip, source, tpl);
  }
  // base pose for authored clips = first frame of the idle
  tpl.base = sampleClip(tpl, tpl.clips.idle, 0);
  for (const [name, def] of Object.entries(AUTHORED)) tpl.clips[name] = author(tpl, name, def);
}

// --- retargeting -----------------------------------------------------------------------------------

function parentWorldQuat(tpl, name, worlds) {
  const b = tpl.bones[name];
  if (b.parent?.isBone) return worlds[canon(b.parent.name)];
  // static parent of the root bone: restWorld * restLocal^-1
  return _q2.copy(tpl.rest[name].quat).multiply(_q.copy(tpl.rest[name].local).invert()).clone();
}

function hipsParentInverse(tpl) {
  const parent = tpl.bones.Hips.parent;
  parent.updateWorldMatrix(true, false);
  return new THREE.Matrix4().copy(parent.matrixWorld).invert();
}

function retarget(clip, source, target) {
  const mixer = new THREE.AnimationMixer(source.scene);
  const action = mixer.clipAction(clip);
  action.play();
  const fps = 30;
  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  const quats = Object.fromEntries(target.order.map((n) => [n, new Float32Array(frames * 4)]));
  const hipsPos = new Float32Array(frames * 3);
  const ratio = target.hipsHeight / source.hipsHeight;
  const hipsInv = hipsParentInverse(target);
  const sw = {};
  const tw = {};

  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration, f / fps);
    times[f] = t;
    mixer.setTime(t);
    source.scene.updateMatrixWorld(true);
    for (const n of source.order) {
      source.bones[n].matrixWorld.decompose(_p, (sw[n] ||= new THREE.Quaternion()), _s);
    }
    for (const n of target.order) {
      const pw = parentWorldQuat(target, n, tw);
      const w = (tw[n] ||= new THREE.Quaternion());
      if (sw[n] && source.rest[n]) {
        // world delta from rest, applied to the target's rest
        w.copy(sw[n]).multiply(_q.copy(source.rest[n].quat).invert()).multiply(target.rest[n].quat);
      } else {
        w.copy(pw).multiply(target.rest[n].local);
      }
      _q.copy(pw).invert().multiply(w);
      // keep the quaternion hemisphere continuous for clean interpolation
      const arr = quats[n];
      if (f > 0 && _q.x * arr[f * 4 - 4] + _q.y * arr[f * 4 - 3] + _q.z * arr[f * 4 - 2] + _q.w * arr[f * 4 - 1] < 0) {
        _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
      }
      _q.toArray(arr, f * 4);
    }
    source.bones.Hips.matrixWorld.decompose(_p, _q, _s);
    _p.sub(source.rest.Hips.pos).multiplyScalar(ratio).add(target.rest.Hips.pos).applyMatrix4(hipsInv);
    _p.toArray(hipsPos, f * 3);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(source.scene);
  restPose(source);

  const tracks = target.order.map(
    (n) => new THREE.QuaternionKeyframeTrack(`${target.bones[n].name}.quaternion`, times, quats[n]),
  );
  tracks.push(new THREE.VectorKeyframeTrack(`${target.bones.Hips.name}.position`, times, hipsPos));
  return new THREE.AnimationClip(clip.name.toLowerCase(), clip.duration, tracks);
}

function restPose(tpl) {
  for (const [n, b] of Object.entries(tpl.bones)) {
    b.quaternion.copy(tpl.rest[n].local);
    b.position.copy(tpl.rest[n].localPos);
  }
  tpl.scene.updateMatrixWorld(true);
}

// local quaternions + hips position of a clip at time t
function sampleClip(tpl, clip, t) {
  const out = { quat: {}, hips: null };
  for (const track of clip.tracks) {
    const name = canon(track.name.split('.')[0]);
    const interp = track.createInterpolant();
    const v = interp.evaluate(t);
    if (track.name.endsWith('.quaternion')) out.quat[name] = new THREE.Quaternion().fromArray(v).normalize();
    else if (name === 'Hips') out.hips = new THREE.Vector3().fromArray(v);
  }
  return out;
}

// --- authored poses ---------------------------------------------------------------------------------

// mirror helper: same rotation on both sides (y/z flipped for the right side)
const both = (part, x, y = 0, z = 0) => ({ [`Left${part}`]: [x, y, z], [`Right${part}`]: [x, -y, -z] });

const SIT = {
  Spine: [-0.1, 0, 0],
  ...both('UpLeg', -1.5, 0, 0.12),
  ...both('Leg', 1.45),
  ...both('Foot', -0.25),
  ...both('Arm', -0.75, 0, -0.05),
  ...both('ForeArm', -0.7),
};
const DUCK = {
  Spine: [0.45, 0, 0],
  Spine1: [0.15, 0, 0],
  Neck: [0.15, 0, 0],
  LeftUpLeg: [-1.0, 0, 0.1],
  LeftLeg: [1.2, 0, 0],
  RightUpLeg: [-0.55, 0, -0.1],
  RightLeg: [0.9, 0, 0],
  ...both('Arm', -0.4, 0, 0.15),
  ...both('ForeArm', -0.5),
};
const AIR = {
  Spine: [0.12, 0, 0],
  LeftUpLeg: [-0.95, 0, 0.05],
  LeftLeg: [1.35, 0, 0],
  RightUpLeg: [-0.25, 0, -0.05],
  RightLeg: [0.75, 0, 0],
  ...both('Foot', -0.15),
  ...both('Arm', -0.35, 0, 0.55),
  ...both('ForeArm', -0.45),
};
const CROUCH = {
  Spine: [0.25, 0, 0],
  ...both('UpLeg', -0.55),
  ...both('Leg', 1.0),
  ...both('Foot', -0.45),
  ...both('Arm', -0.2, 0, 0.25),
};

// keys: [time, pose, hips offset (m, model space) | null]
function SIT_POSE(nod, look) {
  return {
    LeftUpLeg: { to: [0.08, -0.12, 1] },
    RightUpLeg: { to: [-0.08, -0.12, 1] },
    LeftLeg: { to: [0.02, -1, 0.12] },
    RightLeg: { to: [-0.02, -1, 0.12] },
    LeftArm: { to: [0.18, -0.9, 0.38] },
    RightArm: { to: [-0.18, -0.9, 0.38] },
    LeftForeArm: { to: [0.02, -0.42, 0.9] },
    RightForeArm: { to: [-0.02, -0.42, 0.9] },
    Spine: [-0.04, 0, 0],
    Head: [nod, look, 0],
  };
}

const AUTHORED = {
  // take-off crouch -> tucked in the air (held while airborne)
  jump: { loop: false, keys: [[0, {}], [0.08, CROUCH, [0, -0.12, 0]], [0.3, AIR, [0, 0, 0]]] },
  // landing absorb (played briefly on touchdown)
  land: { loop: false, keys: [[0, AIR], [0.1, CROUCH, [0, -0.14, 0]], [0.35, {}]] },
  sit: { loop: true, keys: [[0, SIT], [1, SIT]] },
  // driving: seated, hands to the wheel (exact hand placement is done with IK in CharacterModel)
  drive: {
    loop: true,
    keys: [[0, { ...SIT, Head: [0.04, 0, 0] }], [1.5, { ...SIT, Head: [0.04, 0.06, 0] }], [3, { ...SIT, Head: [0.04, 0, 0] }]],
  },
  // standing beside the door -> duck under the roof -> seated
  enterCar: { loop: false, keys: [[0, {}], [0.35, DUCK, [0, -0.1, 0]], [0.8, SIT]] },
  // seated -> duck out -> standing
  exitCar: { loop: false, keys: [[0, SIT], [0.35, DUCK, [0, -0.1, 0]], [0.75, {}]] },
  dead: {
    loop: false,
    keys: [
      [0, {}],
      [
        0.45,
        {
          Neck: [0.1, 0.35, 0],
          Head: [0.15, 0.2, 0],
          LeftArm: [-0.25, 0, 1.15],
          LeftForeArm: [-0.5, 0, 0],
          RightArm: [-0.5, 0, -0.8],
          RightForeArm: [-0.25, 0, 0],
          LeftUpLeg: [-0.15, 0, 0.18],
          LeftLeg: [0.25, 0, 0],
          RightUpLeg: [-0.35, 0, -0.08],
          RightLeg: [0.55, 0, 0],
        },
      ],
    ],
  },
  // --- NPC activities (pedestrians) --- directions: +Z forward, +X the character's left
  phone: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.62, -0.5, 0.42] }, RightForeArm: { to: [0.58, 0.8, -0.12] }, Head: [0.06, 0, 0.12] }],
      [2, { RightArm: { to: [-0.62, -0.48, 0.42] }, RightForeArm: { to: [0.6, 0.79, -0.12] }, Head: [0.1, 0.12, 0.1] }],
      [4, { RightArm: { to: [-0.62, -0.5, 0.42] }, RightForeArm: { to: [0.58, 0.8, -0.12] }, Head: [0.06, 0, 0.12] }],
    ],
  },
  smoke: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.25, -0.95, 0.2] }, RightForeArm: { to: [0.15, -0.25, 0.95] } }],
      [1.6, { RightArm: { to: [-0.25, -0.95, 0.2] }, RightForeArm: { to: [0.15, -0.25, 0.95] } }],
      [2.2, { RightArm: { to: [-0.5, -0.55, 0.62] }, RightForeArm: { to: [0.5, 0.82, 0.1] }, Head: [-0.08, 0, 0] }],
      [2.9, { RightArm: { to: [-0.5, -0.55, 0.62] }, RightForeArm: { to: [0.5, 0.82, 0.1] }, Head: [-0.08, 0, 0] }],
      [3.6, { RightArm: { to: [-0.25, -0.95, 0.2] }, RightForeArm: { to: [0.15, -0.25, 0.95] } }],
    ],
  },
  // talking / listening: relaxed upright stance, arms mostly hanging. The speaker makes an occasional
  // small open-hand gesture at waist height (one hand at a time, with pauses) and nods; the listener
  // keeps both arms down, shifts weight a little and nods now and then. No reaching toward the partner.
  talk: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.17, -0.98, 0.06] }, RightForeArm: { to: [-0.08, -0.9, 0.42] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.03, 0.04, 0] }],
      [0.6, { RightArm: { to: [-0.22, -0.96, 0.18] }, RightForeArm: { to: [-0.35, -0.55, 0.76] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.07, 0.08, 0.02] }],
      [1.2, { RightArm: { to: [-0.2, -0.97, 0.14] }, RightForeArm: { to: [-0.22, -0.7, 0.68] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.0, 0.05, 0] }],
      [2.0, { RightArm: { to: [-0.17, -0.98, 0.06] }, RightForeArm: { to: [-0.08, -0.9, 0.42] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.06, -0.04, 0] }],
      [2.8, { RightArm: { to: [-0.17, -0.98, 0.06] }, RightForeArm: { to: [-0.08, -0.9, 0.42] }, LeftArm: { to: [0.21, -0.96, 0.16] }, LeftForeArm: { to: [0.3, -0.6, 0.74] }, Head: [0.04, -0.08, -0.02] }],
      [3.5, { RightArm: { to: [-0.17, -0.98, 0.06] }, RightForeArm: { to: [-0.08, -0.9, 0.42] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.0, 0.0, 0] }],
      [4.4, { RightArm: { to: [-0.17, -0.98, 0.06] }, RightForeArm: { to: [-0.08, -0.9, 0.42] }, LeftArm: { to: [0.17, -0.98, 0.04] }, LeftForeArm: { to: [0.06, -0.95, 0.3] }, Head: [0.03, 0.04, 0] }],
    ],
  },
  listen: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.22] }, LeftForeArm: { to: [0.04, -0.97, 0.22] }, Spine: [0, 0, 0.02], Head: [0.02, 0, 0.03] }],
      [1.4, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.22] }, LeftForeArm: { to: [0.04, -0.97, 0.22] }, Spine: [0, 0, 0.02], Head: [0.12, 0.02, 0.03] }],
      [1.9, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.22] }, LeftForeArm: { to: [0.04, -0.97, 0.22] }, Spine: [0, 0, 0.0], Head: [0.03, 0.0, 0.0] }],
      [3.2, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.22] }, LeftForeArm: { to: [0.04, -0.97, 0.22] }, Spine: [0, 0, -0.02], Head: [0.04, -0.05, -0.02] }],
      [4.4, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.22] }, LeftForeArm: { to: [0.04, -0.97, 0.22] }, Spine: [0, 0, 0.02], Head: [0.02, 0, 0.03] }],
    ],
  },
  // window shopping: upright, head turned a little down toward the display, slow scan
  browse: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.2] }, LeftForeArm: { to: [0.04, -0.97, 0.2] }, Spine: [0.03, 0, 0], Head: [0.14, 0.12, 0] }],
      [2.5, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.2] }, LeftForeArm: { to: [0.04, -0.97, 0.2] }, Spine: [0.03, 0, 0], Head: [0.12, -0.16, 0] }],
      [5, { RightArm: { to: [-0.14, -0.99, 0.02] }, LeftArm: { to: [0.14, -0.99, 0.02] }, RightForeArm: { to: [-0.04, -0.97, 0.2] }, LeftForeArm: { to: [0.04, -0.97, 0.2] }, Spine: [0.03, 0, 0], Head: [0.14, 0.12, 0] }],
    ],
  },
  // waiting / hanging around: relaxed upright stance, weight shifts, looks around now and then
  loiter: {
    loop: true,
    keys: [
      [0, { RightArm: { to: [-0.13, -0.99, 0.0] }, LeftArm: { to: [0.13, -0.99, 0.0] }, RightForeArm: { to: [-0.03, -0.98, 0.18] }, LeftForeArm: { to: [0.03, -0.98, 0.18] }, Spine: [0, 0, 0.025], Head: [0.02, 0, 0] }],
      [2.2, { RightArm: { to: [-0.13, -0.99, 0.0] }, LeftArm: { to: [0.13, -0.99, 0.0] }, RightForeArm: { to: [-0.03, -0.98, 0.18] }, LeftForeArm: { to: [0.03, -0.98, 0.18] }, Spine: [0, 0, 0.025], Head: [0.0, 0.45, 0] }],
      [3.6, { RightArm: { to: [-0.13, -0.99, 0.0] }, LeftArm: { to: [0.13, -0.99, 0.0] }, RightForeArm: { to: [-0.03, -0.98, 0.18] }, LeftForeArm: { to: [0.03, -0.98, 0.18] }, Spine: [0, 0, -0.025], Head: [0.02, 0, 0] }],
      [5.4, { RightArm: { to: [-0.13, -0.99, 0.0] }, LeftArm: { to: [0.13, -0.99, 0.0] }, RightForeArm: { to: [-0.03, -0.98, 0.18] }, LeftForeArm: { to: [0.03, -0.98, 0.18] }, Spine: [0, 0, -0.025], Head: [0.0, -0.4, 0] }],
      [7, { RightArm: { to: [-0.13, -0.99, 0.0] }, LeftArm: { to: [0.13, -0.99, 0.0] }, RightForeArm: { to: [-0.03, -0.98, 0.18] }, LeftForeArm: { to: [0.03, -0.98, 0.18] }, Spine: [0, 0, 0.025], Head: [0.02, 0, 0] }],
    ],
  },
  // sitting on a bench: the ped stands at the seat's front edge, hips drop back onto the seat,
  // thighs forward, shins down, hands resting on the thighs; slow breathing / head movement
  sit: {
    loop: true,
    keys: [
      [0, SIT_POSE(0.02, 0.1), [0, -0.34, -0.24]],
      [3, SIT_POSE(0.06, -0.2), [0, -0.34, -0.24]],
      [6, SIT_POSE(0.0, 0.25), [0, -0.34, -0.24]],
      [9, SIT_POSE(0.02, 0.1), [0, -0.34, -0.24]],
    ],
  },
  // police: two-handed aim straight ahead
  aim: {
    loop: false,
    keys: [
      [0, {}],
      [0.25, { RightArm: { to: [0.12, 0.03, 1] }, RightForeArm: { to: [0.18, 0.03, 1] }, LeftArm: { to: [-0.42, -0.12, 0.9] }, LeftForeArm: { to: [-0.72, 0.06, 0.68] }, Spine1: [0, 0.12, 0] }],
    ],
  },
  handsUp: {
    loop: false,
    keys: [[0, {}], [0.35, { ...both('Arm', 0, 0, 2.75), ...both('ForeArm', -0.35, 0, 0.35), Head: [-0.1, 0, 0] }]],
  },
};

const _d = new THREE.Vector3();
const _d2 = new THREE.Vector3();
// joint a bone points at (hands point along the middle finger)
function childOf(tpl, n) {
  if (/Hand$/.test(n) && tpl.bones[`${n}Middle1`]) return `${n}Middle1`;
  const c = tpl.bones[n].children.find((o) => o.isBone);
  return c ? canon(c.name) : null;
}

const STAND_CLIPS = new Set(['talk', 'listen', 'loiter']);
const STAND = {
  LeftUpLeg: { to: [0.05, -1, 0.02] },
  RightUpLeg: { to: [-0.05, -1, 0.02] },
  LeftLeg: { to: [0.02, -1, -0.01] },
  RightLeg: { to: [-0.02, -1, -0.01] },
};

// Bake one authored clip. Pose rotations are model-space Euler (x,y,z) applied on top of the idle pose.
function author(tpl, name, { loop, keys }) {
  const times = new Float32Array(keys.length);
  const quats = Object.fromEntries(tpl.order.map((n) => [n, new Float32Array(keys.length * 4)]));
  const hips = new Float32Array(keys.length * 3);
  const hipsInv = hipsParentInverse(tpl);
  const world = {};
  // model-space position of the hips in the base pose (via the static hips parent)
  const hipsParent = tpl.bones.Hips.parent.matrixWorld;
  const baseHips = tpl.base.hips.clone().applyMatrix4(hipsParent);

  keys.forEach(([t, pose0, off], k) => {
    // chatting / idling poses stand tall: legs straight down, together (the base idle has a wide soldier stance)
    const pose = STAND_CLIPS.has(name) ? { ...STAND, ...pose0 } : pose0;
    times[k] = t;
    for (const n of tpl.order) {
      const pw = parentWorldQuat(tpl, n, world);
      const w = (world[n] ||= new THREE.Quaternion());
      w.copy(pw).multiply(tpl.base.quat[n] || tpl.rest[n].local);
      const r = pose[n];
      if (Array.isArray(r)) w.premultiply(_q.setFromEuler(_e.set(r[0], r[1], r[2], 'XYZ')));
      else if (r?.to) {
        // point the bone (toward its child joint) along a model-space direction
        const child = childOf(tpl, n);
        if (child) {
          _d.copy(tpl.rest[child].localPos).applyQuaternion(w).normalize();
          w.premultiply(_q.setFromUnitVectors(_d, _d2.fromArray(r.to).normalize()));
        }
      }
      _q.copy(pw).invert().multiply(w);
      const arr = quats[n];
      if (k > 0 && _q.x * arr[k * 4 - 4] + _q.y * arr[k * 4 - 3] + _q.z * arr[k * 4 - 2] + _q.w * arr[k * 4 - 1] < 0) {
        _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
      }
      _q.toArray(arr, k * 4);
    }
    _p.copy(baseHips);
    if (off) _p.add(_s.fromArray(off).multiplyScalar(tpl.def.height / 1.8));
    _p.applyMatrix4(hipsInv).toArray(hips, k * 3);
  });

  const tracks = tpl.order.map((n) => new THREE.QuaternionKeyframeTrack(`${tpl.bones[n].name}.quaternion`, times, quats[n]));
  tracks.push(new THREE.VectorKeyframeTrack(`${tpl.bones.Hips.name}.position`, times, hips));
  const clip = new THREE.AnimationClip(name, keys[keys.length - 1][0], tracks);
  clip.userData = { loop };
  return clip;
}

export { restPose };
