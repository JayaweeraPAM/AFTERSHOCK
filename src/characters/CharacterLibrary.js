import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildClips, canon } from './clips.js';
import { HEROES } from '../heroes/heroDefs.js';
import { applyCostume } from '../heroes/HeroCostume.js';

export { canon };

// Rigged, skinned human characters (GLB, Mixamo-compatible skeletons) shared by the local player and
// remote multiplayer players. Every character gets the same named clip set:
//   idle / walk / run      retargeted from the Soldier's motion-captured clips
//   jump / sit / drive / enterCar / exitCar / dead / handsUp   authored bone keyframes (clips.js)
// Source models: three.js example assets (Mixamo / Ready Player Me), optimized by
// tools/optimize-characters.mjs (WebP textures, pruned, 3 LOD meshes each).

const BASE = `${import.meta.env.BASE_URL}models/characters/`;

// out: when this character is mostly seen on the streets (crowd spawn weighting) — day | night | any
export const CHARACTERS = [
  { id: 'soldier', name: 'Vanguard', file: 'soldier.glb', height: 1.8, out: 'police' },
  { id: 'rpm', name: 'Wade', file: 'rpm.glb', height: 1.82, out: 'any' },
  // Microsoft Rocketbox avatars (MIT) — converted by tools/convert-rocketbox.mjs
  ...[
    ['male_adult_01', 'Marcus', 1.8, 'any'], ['male_adult_03', 'Dev', 1.77, 'any'], ['male_adult_05', 'Tom', 1.82, 'night'],
    ['male_adult_08', 'Luis', 1.75, 'any'], ['male_adult_10', 'Kenji', 1.74, 'night'], ['male_adult_14', 'Ray', 1.84, 'any'],
    ['female_adult_01', 'Anna', 1.67, 'any'], ['female_adult_03', 'Priya', 1.63, 'any'], ['female_adult_05', 'Grace', 1.69, 'night'],
    ['female_adult_08', 'Sofia', 1.65, 'any'], ['female_adult_11', 'Mei', 1.62, 'night'], ['female_adult_14', 'Nadia', 1.7, 'any'],
    ['female_party_01', 'Jade', 1.68, 'night'], ['female_party_02', 'Roxy', 1.7, 'night'],
    ['business_male_02', 'Daniel', 1.8, 'day'], ['business_male_05', 'Victor', 1.83, 'day'],
    ['business_female_01', 'Claire', 1.68, 'day'], ['business_female_03', 'Helen', 1.66, 'day'],
    // (sports_male_01 / sports_female_01 are swimwear: kept only as bodies for the Arachnix / Voltline hero suits)
    ['chef_female_01', 'Rosa', 1.65, 'night'], ['delivery_male_01', 'Sam', 1.78, 'any'],
    ['medical_female_01', 'Dr. Lee', 1.66, 'day'], ['construction_male_01', 'Mike', 1.82, 'day'],
  ].map(([id, name, height, out]) => ({ id, name, file: `${id}.glb`, height, out })),
  // superheroes: original costumes on Rocketbox bodies (out 'hero': never spawned in the crowd)
  ...Object.values(HEROES).map((h) => ({ id: h.look, name: h.name, file: `${h.base}.glb`, height: h.height, out: 'hero', costume: h.id })),
];
export const DEFAULT_LOOK = 'soldier';
export const characterIds = () => CHARACTERS.map((c) => c.id);
export const validLook = (id) => (CHARACTERS.some((c) => c.id === id) ? id : DEFAULT_LOOK);


const templates = new Map(); // id -> template
let loading = null;

export function loadCharacters(onProgress) {
  if (loading) return loading;
  const loader = new GLTFLoader();
  let done = 0;
  loading = Promise.all(
    CHARACTERS.map((def) =>
      loader.loadAsync(BASE + def.file).then(
        (gltf) => {
          onProgress?.(++done / CHARACTERS.length);
          return [def, gltf];
        },
        (err) => {
          // a missing / broken model is skipped (and removed from the catalog), never fatal
          console.warn(`character ${def.id} not loaded:`, err?.message || err);
          onProgress?.(++done / CHARACTERS.length);
          return [def, null];
        },
      ),
    ),
  ).then((list) => {
    for (const [def, gltf] of list) {
      if (!gltf) {
        CHARACTERS.splice(CHARACTERS.indexOf(def), 1);
        continue;
      }
      templates.set(def.id, prepare(def, gltf));
    }
    // Motion-captured locomotion lives on the Soldier; retarget it to every character.
    const source = templates.get('soldier');
    for (const t of templates.values()) buildClips(t, source);
    return templates;
  });
  return loading;
}

export function getTemplate(id) {
  return templates.get(validLook(id)) || null;
}

function fixCharacterMaterial(m) {
  if (!m?.isMeshStandardMaterial || m.userData.charFixed) return;
  m.userData.charFixed = true;
  if (/eye|teeth|visor|glass/i.test(m.name)) return; // genuinely glossy parts keep their look
  m.metalness = Math.min(m.metalness, 0.1);
  m.metalnessMap = null;
  m.roughness = Math.max(m.roughness, 0.45);
  m.needsUpdate = true;
}

// Normalize a loaded GLB: face +Z, feet on y=0, target height; index bones by canonical name and
// record the rest (bind) pose in "model space" (the normalized container's frame).
function prepare(def, gltf) {
  const container = new THREE.Group();
  container.userData.gltfAnimations = gltf.animations;
  const inner = gltf.scene;
  container.add(inner);

  const skinned = [];
  inner.traverse((o) => {
    if (o.isSkinnedMesh) skinned.push(o);
    // skin / cloth are dielectric: some models ship metallic factors (0.5, or the glTF default 1.0 x a
    // texture), which renders them almost black at night where there's little to reflect
    if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) fixCharacterMaterial(m);
  });

  const bones = {};
  inner.traverse((o) => {
    if (o.isBone && !bones[canon(o.name)]) bones[canon(o.name)] = o;
  });

  container.updateMatrixWorld(true);
  const wp = (n) => bones[n].getWorldPosition(new THREE.Vector3());
  // face +Z: the character's left (LeftUpLeg) must be on +X
  const side = wp('LeftUpLeg').sub(wp('RightUpLeg'));
  const yaw = Math.atan2(side.z, side.x); // rotation about Y that maps `side` onto +X
  const wrap = new THREE.Group();
  container.remove(inner);
  wrap.add(inner);
  wrap.rotation.y = yaw;
  container.add(wrap);
  container.updateMatrixWorld(true);
  referenceTPose(bones);
  if (def.costume) {
    container.updateMatrixWorld(true);
    const b0 = new THREE.Box3().setFromObject(container, true);
    // character space for the suit: scaled to the target height, feet at 0 (as after the normalization below)
    const k = def.height / (b0.max.y - b0.min.y);
    const tmp = new THREE.Group();
    tmp.scale.setScalar(k);
    tmp.position.y = -b0.min.y * k;
    tmp.add(container);
    tmp.updateMatrixWorld(true);
    applyCostume(tmp, def.costume, def.height, bones);
    tmp.remove(container);
    container.position.set(0, 0, 0);
    container.updateMatrixWorld(true);
  }

  // scale to the target height and put the feet on the ground
  const box = new THREE.Box3().setFromObject(container, true);
  const s = def.height / (box.max.y - box.min.y);
  wrap.scale.setScalar(s);
  container.updateMatrixWorld(true);
  box.setFromObject(container, true);
  wrap.position.y = -box.min.y;
  container.updateMatrixWorld(true);

  // rest pose in model space
  const rest = {};
  const inv = new THREE.Matrix4().copy(container.matrixWorld).invert();
  const m4 = new THREE.Matrix4();
  for (const [n, b] of Object.entries(bones)) {
    m4.multiplyMatrices(inv, b.matrixWorld);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    m4.decompose(p, q, new THREE.Vector3());
    rest[n] = { pos: p, quat: q, local: b.quaternion.clone(), localPos: b.position.clone() };
  }

  // LOD groups (meshes named *_LOD1 / *_LOD2 by the optimizer)
  for (const m of skinned) {
    // (multi-material meshes are split by the loader into <name>_LOD1, <name>_LOD1_1, ...)
    m.userData.lod = /_LOD2(_\d+)?$/.test(m.name) ? 2 : /_LOD1(_\d+)?$/.test(m.name) ? 1 : 0;
    m.frustumCulled = false; // animated poses (sitting, lying) leave the bind-pose bounds
    m.castShadow = m.userData.lod < 2;
    m.receiveShadow = false;
  }

  return {
    def,
    id: def.id,
    scene: container,
    bones,
    rest,
    order: boneOrder(bones),
    hipsHeight: rest.Hips.pos.y,
    armLength: rest.LeftArm.pos.distanceTo(rest.LeftForeArm.pos) + rest.LeftForeArm.pos.distanceTo(rest.LeftHand.pos),
    clips: {},
  };
}

// Bring any rig (T-pose, A-pose, ...) into the same reference T-pose: arms straight out along ±X,
// legs straight down. Retargeting measures motion relative to this pose, so rigs bound in different
// poses still share animations correctly. Container space: facing +Z, left = +X.
const _d0 = new THREE.Vector3();
const _d1 = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
function aimBoneAt(bone, child, dir) {
  if (!bone || !child) return;
  bone.getWorldPosition(_d0);
  child.getWorldPosition(_d1);
  _d1.sub(_d0).normalize();
  _qa.setFromUnitVectors(_d1, dir);
  bone.getWorldQuaternion(_qb).premultiply(_qa);
  bone.parent.getWorldQuaternion(_qa).invert();
  bone.quaternion.copy(_qa.multiply(_qb));
  bone.updateMatrixWorld(true);
}
function referenceTPose(bones) {
  const X = new THREE.Vector3(1, 0, 0);
  const NX = new THREE.Vector3(-1, 0, 0);
  const DOWN = new THREE.Vector3(0, -1, 0);
  for (const [S, dir] of [
    ['Left', X],
    ['Right', NX],
  ]) {
    aimBoneAt(bones[`${S}Arm`], bones[`${S}ForeArm`], dir);
    aimBoneAt(bones[`${S}ForeArm`], bones[`${S}Hand`], dir);
    aimBoneAt(bones[`${S}Hand`], bones[`${S}HandMiddle1`], dir);
    aimBoneAt(bones[`${S}UpLeg`], bones[`${S}Leg`], DOWN);
    aimBoneAt(bones[`${S}Leg`], bones[`${S}Foot`], DOWN);
  }
}

// canonical bone names, parents before children
function boneOrder(bones) {
  const out = [];
  const seen = new Set();
  const visit = (b) => {
    if (seen.has(b)) return;
    if (b.parent?.isBone) visit(b.parent);
    seen.add(b);
    out.push(canon(b.name));
  };
  for (const b of Object.values(bones)) visit(b);
  return out;
}
