import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canon } from './clips.js';
import { getTemplate, CHARACTERS } from './CharacterLibrary.js';
import { CharacterModel } from './CharacterModel.js';

// Pedestrians and AI drivers drawn with the same rigged characters as the players, using
// GPU-instanced skinning ("baked animation textures"):
//   * every skeletal clip of a character is sampled once at BAKE_FPS into a float texture
//     (row = frame, 4 texels per bone = that bone's skinning matrix in model space);
//   * each character type x LOD is ONE InstancedMesh (all its sub-meshes merged, one draw call per
//     material); the vertex shader skins each instance from the texture, blending two frames
//     (current clip + the clip it is fading from) for smooth transitions;
//   * instances are re-packed every frame into per-(type, LOD) buffers, so only visible NPCs cost.
// Same per-pedestrian interface as the old primitive renderer: setColors / hide / set / commit.

const BAKE_FPS = 30;
const LOD_DIST = [8, 26]; // LOD0 < 8 m < LOD1 < 26 m < LOD2
const FADE = 4; // clip cross-fade speed (1/s)
const CLIPS = ['idle', 'walk', 'run', 'dead', 'handsUp', 'drive', 'phone', 'smoke', 'talk', 'listen', 'browse', 'loiter', 'aim', 'sit'];
const POLICE = 'soldier';
// filled when the crowd is created (after loading: models that failed to load are no longer listed)
let CIVILIAN_DEFS = [];
let CIVILIANS = [];
// Who is out: office workers / joggers by day, party-goers and night owls after dark (night 0..1)
const OUT_WEIGHT = { day: [1.6, 0.25], night: [0.5, 3.0], any: [1.3, 1.4] };
function pickCivilian(night) {
  let total = 0;
  const w = CIVILIAN_DEFS.map((c) => {
    const [d, n] = OUT_WEIGHT[c.out] || OUT_WEIGHT.any;
    const v = d + (n - d) * night;
    total += v;
    return v;
  });
  let r = Math.random() * total;
  for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return CIVILIANS[i];
  return CIVILIANS[0];
}

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _c = new THREE.Color();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

// --- shader injection ------------------------------------------------------------------------------
const PARS = /* glsl */ `
uniform highp sampler2D crowdBones;
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec3 crowdAnim; // frame A, frame B, weight of B
attribute float crowdPart; // 1 top, 2 bottom, 3 shoes, 4 hat, 5 beard, 6 skin, 7 colour-masked trousers, 8 whole uniform
attribute vec3 cTop;
attribute vec3 cBottom;
attribute vec3 cShoe;
attribute vec4 cFlags; // hide hat, hide beard, skin tone, -
varying vec4 vRecolor; // rgb target, w: 1 tint, 2 masked tint, -1 skin tone
mat4 crowdBone(float frame, float bone) {
  int x = int(bone) * 4;
  int y = int(frame);
  return mat4(texelFetch(crowdBones, ivec2(x, y), 0), texelFetch(crowdBones, ivec2(x + 1, y), 0),
              texelFetch(crowdBones, ivec2(x + 2, y), 0), texelFetch(crowdBones, ivec2(x + 3, y), 0));
}
mat4 crowdPose(float frame) {
  return skinWeight.x * crowdBone(frame, skinIndex.x) + skinWeight.y * crowdBone(frame, skinIndex.y)
       + skinWeight.z * crowdBone(frame, skinIndex.z) + skinWeight.w * crowdBone(frame, skinIndex.w);
}
`;
const BASE = /* glsl */ `
mat4 crowdSkin = crowdPose(crowdAnim.x);
if (crowdAnim.z > 0.001) crowdSkin = crowdSkin * (1.0 - crowdAnim.z) + crowdPose(crowdAnim.y) * crowdAnim.z;
`;

const SKIN_POS = /* glsl */ `
transformed = (crowdSkin * vec4(transformed, 1.0)).xyz;
// optional outfit parts (hat, beard) collapse to a point when switched off for this instance
if ((abs(crowdPart - 4.0) < 0.5 && cFlags.x > 0.5) || (abs(crowdPart - 5.0) < 0.5 && cFlags.y > 0.5)) transformed = vec3(0.0);
vRecolor = vec4(0.0);
if (abs(crowdPart - 1.0) < 0.5 || abs(crowdPart - 8.0) < 0.5) vRecolor = vec4(cTop, 1.0);
else if (abs(crowdPart - 2.0) < 0.5) vRecolor = vec4(cBottom, 1.0);
else if (abs(crowdPart - 3.0) < 0.5) vRecolor = vec4(cShoe, 1.0);
else if (abs(crowdPart - 6.0) < 0.5) vRecolor = vec4(vec3(cFlags.z), -1.0);
else if (abs(crowdPart - 7.0) < 0.5) vRecolor = vec4(cBottom, 2.0);
`;
// Re-dye the garment while keeping the texture's folds/shading (its luminance) intact.
const RECOLOR = /* glsl */ `
if (vRecolor.w > 0.5) {
  vec3 src = diffuseColor.rgb;
  float lum = dot(src, vec3(0.2126, 0.7152, 0.0722));
  float m = 0.92;
  if (vRecolor.w > 1.5) {
    // only yellow texels (the trousers, incl. their shaded folds), never the brown skin
    m = smoothstep(0.02, 0.07, min(src.r, src.g) - src.b) * smoothstep(0.6, 0.74, src.g / max(src.r, 1e-3));
  }
  diffuseColor.rgb = mix(src, vRecolor.rgb * clamp(lum * 3.0, 0.3, 1.5), m);
} else if (vRecolor.w < -0.5) diffuseColor.rgb *= vRecolor.r;
`;

function injectSkinning(material, boneTex) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.crowdBones = { value: boneTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${PARS}`)
      .replace('#include <skinbase_vertex>', BASE)
      .replace('#include <skinnormal_vertex>', 'objectNormal = normalize((crowdSkin * vec4(objectNormal, 0.0)).xyz);')
      .replace('#include <skinning_vertex>', SKIN_POS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vRecolor;')
      .replace('#include <map_fragment>', `#include <map_fragment>\n${RECOLOR}`);
  };
  material.customProgramCacheKey = () => 'crowd-skin';
  return material;
}

// which recolourable outfit part a material is (see crowdPart in the shader)
function partOf(name) {
  if (/Outfit_Top/.test(name)) return 1;
  if (/Outfit_Bottom/.test(name)) return 2;
  if (/Footwear/.test(name)) return 3;
  if (/Headwear/.test(name)) return 4;
  if (/Beard/.test(name)) return 5;
  if (/Wolf3D_(Skin|Body)/.test(name)) return 6;
  if (/^Ch03/.test(name)) return 7; // Michelle: one texture, trousers found by colour
  if (/VanguardBody/.test(name)) return 8; // tactical suit -> police / SWAT uniform colour
  return 0;
}

// realistic clothing palettes (sRGB)
const TOPS = [0xf2f2f0, 0x1c1c1e, 0xa3262a, 0x1f2f55, 0x6d6f73, 0x4f5b2e, 0x6a1f2b, 0xc99a2e, 0x1f6b6b, 0xd98aa6, 0x3e5f8a, 0xcbb994, 0x5a3d7a, 0xd7672a, 0x2e7d4f];
const BOTTOMS = [0x2c3e5c, 0x1a1a1c, 0xb8a27a, 0x5a5d63, 0x1e2a44, 0x5b4331, 0x4a5530, 0xd8d3c6, 0x5e1f2a, 0x7a8ca8];
const SHOES = [0xf0f0f0, 0x151515, 0x5a3a22, 0x7d7f84, 0xa52a2a, 0x2b3a67];
const lin = (hex) => new THREE.Color(hex);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

// copy any (possibly interleaved / normalized) attribute into a plain float attribute
function plain(attr) {
  const n = attr.count;
  const size = attr.itemSize;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = attr.getComponent(i, c);
  return new THREE.BufferAttribute(out, size);
}

// --- baking ----------------------------------------------------------------------------------------
const baked = new Map(); // look id -> crowd type data

function bakeType(id) {
  if (baked.has(id)) return baked.get(id);
  const tpl = getTemplate(id);
  const root = SkeletonUtils.clone(tpl.scene);
  const bones = {};
  const meshes = [];
  root.traverse((o) => {
    if (o.isBone && !bones[canon(o.name)]) bones[canon(o.name)] = o;
    if (o.isSkinnedMesh) meshes.push(o);
  });
  const order = tpl.order;
  const index = Object.fromEntries(order.map((n, i) => [n, i]));

  // per bone: boneInverse * bindMatrix (identical for every mesh sharing the bone)
  const offset = new Array(order.length);
  for (const mesh of meshes) {
    mesh.skeleton.bones.forEach((b, i) => {
      const k = index[canon(b.name)];
      if (k !== undefined && !offset[k]) offset[k] = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[i], mesh.bindMatrix);
    });
  }
  for (let k = 0; k < order.length; k++) offset[k] ||= new THREE.Matrix4();

  // sample every clip
  const mixer = new THREE.AnimationMixer(root);
  const clips = {};
  let rows = 0;
  for (const name of CLIPS) {
    const clip = tpl.clips[name];
    const loop = ['idle', 'walk', 'run', 'drive', 'phone', 'smoke', 'talk', 'listen', 'browse', 'loiter', 'sit'].includes(name);
    const frames = Math.max(1, Math.round(clip.duration * BAKE_FPS) + (loop ? 0 : 1));
    clips[name] = { start: rows, frames, loop, duration: clip.duration };
    rows += frames;
  }
  const width = order.length * 4;
  const data = new Float32Array(width * rows * 4);
  const hand = new Float32Array(rows * 16); // RightHand world matrix per frame (for held guns)
  const handIdx = index.RightHand;
  for (const name of CLIPS) {
    const info = clips[name];
    const action = mixer.clipAction(tpl.clips[name]);
    // one-shot clips must hold their last pose (the default LoopRepeat wraps t = duration to frame 0)
    if (!info.loop) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    action.play();
    for (let f = 0; f < info.frames; f++) {
      mixer.setTime(Math.min(info.duration, f / BAKE_FPS));
      root.updateMatrixWorld(true);
      const row = info.start + f;
      for (let k = 0; k < order.length; k++) {
        _m.multiplyMatrices(bones[order[k]].matrixWorld, offset[k]);
        _m.toArray(data, (row * width + k * 4) * 4);
      }
      bones[order[handIdx]].matrixWorld.toArray(hand, row * 16);
    }
    action.stop();
  }
  mixer.uncacheRoot(root);

  const tex = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  // one merged geometry per LOD; skin indices remapped to the global bone order
  const lods = [0, 1, 2].map((lod) => {
    const parts = meshes.filter((m) => m.userData.lod === lod);
    const geos = parts.map((mesh) => {
      const src = mesh.geometry;
      const g = new THREE.BufferGeometry();
      // (the optimized GLBs use interleaved vertex buffers: read through the accessors)
      for (const a of ['position', 'normal', 'uv', 'skinWeight']) if (src.attributes[a]) g.setAttribute(a, plain(src.attributes[a]));
      const si = src.attributes.skinIndex;
      const remap = new Uint16Array(si.count * 4);
      for (let i = 0; i < si.count; i++) {
        for (let c = 0; c < 4; c++) {
          const b = mesh.skeleton.bones[si.getComponent(i, c)];
          remap[i * 4 + c] = b ? index[canon(b.name)] ?? 0 : 0;
        }
      }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(remap, 4));
      g.setAttribute('crowdPart', new THREE.BufferAttribute(new Float32Array(si.count).fill(partOf(mesh.material.name)), 1));
      g.setIndex(src.index);
      return g;
    });
    const geometry = mergeGeometries(geos, true);
    const materials = parts.map((mesh) => {
      const mat = mesh.material.clone();
      mat.vertexColors = false;
      return injectSkinning(mat, tex);
    });
    return { geometry, materials, castShadow: lod < 2 };
  });
  const depth = injectSkinning(new THREE.MeshDepthMaterial(), tex);

  // gun placement: the aim pose's hand frame, with the barrel along +Z (model forward)
  const aimRow = clips.aim.start + clips.aim.frames - 1;
  const handAim = new THREE.Matrix4().fromArray(hand, aimRow * 16);
  handAim.decompose(_p, _q, _s);
  const gunInAim = new THREE.Matrix4().makeTranslation(_p.x, _p.y + 0.02, _p.z + 0.06);
  const gunOffset = handAim.clone().invert().multiply(gunInAim);

  const t = { id, tpl, tex, clips, hand, lods, depth, gunOffset, shoulderY: tpl.rest.LeftArm.pos.y };
  baked.set(id, t);
  return t;
}

// --- renderer ----------------------------------------------------------------------------------------
export class CrowdRenderer {
  static night = 0; // 0..1, set by PedestrianManager: weights which characters spawn
  constructor(scene, maxPeds, maxDrivers = 64) {
    this.scene = scene;
    this.maxPeds = maxPeds;
    this.cap = maxPeds + maxDrivers;
    CIVILIAN_DEFS = CHARACTERS.filter((c) => c.out !== 'police' && c.out !== 'hero');
    CIVILIANS = CIVILIAN_DEFS.map((c) => c.id);
    this.types = [...new Set([...CIVILIANS, POLICE])].map((id) => this._buildType(id, this.cap));
    this.typeIndex = Object.fromEntries(this.types.map((t, i) => [t.id, i]));

    // per slot state
    const n = this.cap;
    this.slotType = new Int8Array(n);
    this.slotScale = new Float32Array(n).fill(1);
    this.slotTint = new Float32Array(n).fill(1);
    this.slotTop = new Float32Array(n * 3);
    this.slotBottom = new Float32Array(n * 3);
    this.slotShoe = new Float32Array(n * 3);
    this.slotFlags = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) this._dress(i);
    this.visible = new Uint8Array(n);
    this.matrix = new Float32Array(n * 16);
    this.gun = new Uint8Array(n);
    this.anim = []; // { clip, time, prev, prevTime, blend, last }
    for (let i = 0; i < n; i++) this.anim.push({ clip: 'idle', time: Math.random() * 5, prev: null, prevTime: 0, blend: 1, last: 0 });

    // police weapons
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.7 });
    const gunGeo = mergeGeometries([
      new THREE.BoxGeometry(0.045, 0.07, 0.34).translate(0, 0.04, 0.1),
      new THREE.BoxGeometry(0.03, 0.1, 0.045).translate(0, -0.035, 0),
      new THREE.BoxGeometry(0.025, 0.14, 0.03).translate(0, -0.06, 0.12),
    ]);
    this.guns = new THREE.InstancedMesh(gunGeo, gunMat, maxPeds);
    this.guns.frustumCulled = false;
    this.guns.castShadow = true;
    this.guns.count = 0;
    this.guns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.guns);

    // AI drivers: vehicle -> slot
    this.driverSlots = new Map();
    this.freeDriverSlots = [];
    for (let i = this.cap - 1; i >= maxPeds; i--) this.freeDriverSlots.push(i);
    this.driverSeen = new Set();
  }

  _buildType(id, cap) {
    const t = bakeType(id);
    const meshes = t.lods.map((lod) => {
      const mesh = new THREE.InstancedMesh(lod.geometry, lod.materials, cap);
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      anim.setUsage(THREE.DynamicDrawUsage);
      mesh.geometry = lod.geometry.clone(); // own instanced attribute per mesh
      mesh.geometry.setAttribute('crowdAnim', anim);
      const wardrobe = {};
      for (const [name, size] of [['cTop', 3], ['cBottom', 3], ['cShoe', 3], ['cFlags', 4]]) {
        const at = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
        at.setUsage(THREE.DynamicDrawUsage);
        mesh.geometry.setAttribute(name, at);
        wardrobe[name] = at;
      }
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, _c.setScalar(1));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.customDepthMaterial = t.depth;
      mesh.castShadow = lod.castShadow;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      return { mesh, anim, wardrobe };
    });
    return { id, data: t, meshes };
  }

  // Random outfit for a slot: shirt / trousers / shoes colours, hat and beard on/off, skin tone.
  // police: navy uniform, swat: black.
  _dress(i, uniform = null) {
    lin(uniform ?? pick(TOPS)).toArray(this.slotTop, i * 3);
    lin(pick(BOTTOMS)).toArray(this.slotBottom, i * 3);
    lin(pick(SHOES)).toArray(this.slotShoe, i * 3);
    const f = i * 4;
    this.slotFlags[f] = Math.random() < 0.55 ? 1 : 0; // no hat
    this.slotFlags[f + 1] = Math.random() < 0.45 ? 1 : 0; // clean shaven
    this.slotFlags[f + 2] = [1, 0.92, 0.78, 0.62, 0.5][(Math.random() * 5) | 0]; // skin tone
  }

  // --- pedestrian interface (same as the old primitive renderer) --------------------------------------
  // Called when a pedestrian (re)spawns: pick its character and a little size/brightness variation.
  setColors(index, colors) {
    const police = index >= this.maxPedsCivilian;
    const civ = pickCivilian(CrowdRenderer.night);
    this.slotType[index] = this.typeIndex[police ? POLICE : civ];
    this.slotScale[index] = 0.94 + Math.random() * 0.1;
    // keep the realistic textures but vary them slightly (derived from the given clothing tone)
    const shirt = colors?.shirt;
    this.slotTint[index] = 0.92 + Math.random() * 0.1;
    // police get their force's uniform colour (from the manager), everyone else a random outfit
    this._dress(index, police ? (shirt && shirt.r + shirt.g + shirt.b < 0.12 ? 0x17181b : 0x1b2a4e) : null);
    const a = this.anim[index];
    a.prev = null;
    a.blend = 1;
    a.time = Math.random() * 5;
  }

  // the first `n` slots are civilians, the rest police (set by the manager)
  set civilianSlots(n) {
    this.maxPedsCivilian = n;
  }

  hide(index) {
    this.visible[index] = 0;
  }

  set(index, ped) {
    const a = this.anim[index];
    const now = performance.now() / 1000;
    const dt = a.last ? Math.min(0.2, now - a.last) : 0;
    a.last = now;

    // pick the clip for the pedestrian's state
    let clip = 'idle';
    let rate = 1;
    const st = ped.state;
    if (st === 'dead' || st === 'deadFlung' || st === 'flung' || st === 'down' || ped.fall > 0.3) clip = 'dead';
    // hands-up is a standing pose: a panicked pedestrian who is running away uses the run cycle instead (no sliding)
    else if ((ped.armRaise || 0) > 0.5 && !(ped.flee > 0 && (st === 'walk' || st === 'cross' || st === 'chase'))) clip = 'handsUp';
    else if ((ped.aim || 0) > 0.5) clip = 'aim';
    else if (st === 'chase' || ped.flee > 0) {
      clip = 'run';
      rate = st === 'chase' ? 1 : 1.1;
    } else if (st === 'walk' || st === 'cross') clip = 'walk';
    else if ((st === 'activity' || st === 'chat') && ped.act && this.types[0].data.clips[ped.act]) clip = ped.act;
    this._advance(a, clip, dt * rate);

    // instance transform: position, heading, backwards fall
    _q.setFromAxisAngle(Y, ped.yaw);
    if (ped.fall > 0) _q.multiply(_q2.setFromAxisAngle(X, -ped.fall));
    _p.copy(ped.pos);
    _p.y += 0.12 * Math.sin(ped.fall || 0);
    _m.compose(_p, _q, _s.setScalar(this.slotScale[index]));
    _m.toArray(this.matrix, index * 16);
    this.visible[index] = 1;
    this.gun[index] = ped.role && ped.role !== 'civ' && ped.alive !== false && clip !== 'dead' ? 1 : 0;
  }

  _advance(a, clip, dt) {
    if (clip !== a.clip) {
      a.prev = a.clip;
      a.prevTime = a.time;
      a.clip = clip;
      a.time = 0;
      a.blend = 0;
    }
    a.time += dt;
    a.prevTime += dt;
    a.blend = Math.min(1, a.blend + dt * FADE);
  }

  _frame(type, clip, time) {
    const c = type.data.clips[clip];
    let f = Math.floor(time * BAKE_FPS);
    f = c.loop ? f % c.frames : Math.min(f, c.frames - 1);
    return c.start + f;
  }

  // AI drivers: a seated character at the wheel of every NPC-driven car
  drivers(vehicles) {
    const seen = this.driverSeen;
    seen.clear();
    const now = performance.now() / 1000;
    for (const v of vehicles) {
      const show = v.driver && v.driver !== 'player' && v.state !== 'wrecked' && v.model.group.visible !== false;
      if (!show) continue;
      let slot = this.driverSlots.get(v);
      if (slot === undefined) {
        slot = this.freeDriverSlots.pop();
        if (slot === undefined) continue;
        this.driverSlots.set(v, slot);
        const police = v.homeRole === 'police' || v.driver === 'police';
        this.slotType[slot] = this.typeIndex[police ? POLICE : CIVILIANS[v.id % CIVILIANS.length]];
        this.slotScale[slot] = 1;
        this.slotTint[slot] = 0.9 + ((v.id * 37) % 10) / 100;
        this._dress(slot, police ? 0x1b2a4e : null);
        const a = this.anim[slot];
        Object.assign(a, { clip: 'drive', time: Math.random() * 3, prev: null, blend: 1, last: now });
      }
      seen.add(v);
      const a = this.anim[slot];
      a.time += Math.min(0.2, now - a.last);
      a.last = now;
      // seat: shoulders at the car's driver marker (same rule as the player's character)
      const type = this.types[this.slotType[slot]];
      const mk = v.model.driver.position;
      v.model.body.updateWorldMatrix(true, false);
      _m2.makeTranslation(mk.x, mk.y - type.data.shoulderY + 0.04, mk.z - 0.12);
      _m.multiplyMatrices(v.model.body.matrixWorld, _m2);
      _m.toArray(this.matrix, slot * 16);
      this.visible[slot] = 1;
      this.gun[slot] = 0;
    }
    for (const [v, slot] of this.driverSlots) {
      if (seen.has(v)) continue;
      this.visible[slot] = 0;
      this.driverSlots.delete(v);
      this.freeDriverSlots.push(slot);
    }
  }

  // Pack every visible instance into its (type, LOD) buffer.
  commit() {
    const cam = CharacterModel.camera;
    for (const t of this.types) for (const l of t.meshes) l.mesh.count = 0;
    let guns = 0;
    for (let i = 0; i < this.cap; i++) {
      if (!this.visible[i]) continue;
      const type = this.types[this.slotType[i]];
      const o = i * 16;
      _p.set(this.matrix[o + 12], this.matrix[o + 13], this.matrix[o + 14]);
      const d = cam ? _p.distanceTo(cam.position) : 0;
      const lod = d < LOD_DIST[0] ? 0 : d < LOD_DIST[1] ? 1 : 2;
      const { mesh, anim, wardrobe } = type.meshes[lod];
      const k = mesh.count++;
      wardrobe.cTop.array.set(this.slotTop.subarray(i * 3, i * 3 + 3), k * 3);
      wardrobe.cBottom.array.set(this.slotBottom.subarray(i * 3, i * 3 + 3), k * 3);
      wardrobe.cShoe.array.set(this.slotShoe.subarray(i * 3, i * 3 + 3), k * 3);
      wardrobe.cFlags.array.set(this.slotFlags.subarray(i * 4, i * 4 + 4), k * 4);
      mesh.instanceMatrix.array.set(this.matrix.subarray(o, o + 16), k * 16);
      _c.setScalar(this.slotTint[i]).toArray(mesh.instanceColor.array, k * 3);
      const a = this.anim[i];
      const fa = this._frame(type, a.clip, a.time);
      const fb = a.prev && a.blend < 1 ? this._frame(type, a.prev, a.prevTime) : fa;
      anim.array[k * 3] = fa;
      anim.array[k * 3 + 1] = fb;
      anim.array[k * 3 + 2] = a.prev ? 1 - a.blend : 0;

      if (this.gun[i] && guns < this.guns.instanceMatrix.count) {
        // gun follows the right hand of the baked pose
        _m2.fromArray(type.data.hand, fa * 16).multiply(type.data.gunOffset);
        _m.fromArray(this.matrix, o).multiply(_m2);
        this.guns.setMatrixAt(guns++, _m);
      }
    }
    for (const t of this.types) {
      for (const { mesh, anim, wardrobe } of t.meshes) {
        mesh.visible = mesh.count > 0;
        if (!mesh.count) continue;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.clearUpdateRanges();
        mesh.instanceColor.addUpdateRange(0, mesh.count * 3);
        mesh.instanceColor.needsUpdate = true;
        anim.clearUpdateRanges();
        anim.addUpdateRange(0, mesh.count * 3);
        anim.needsUpdate = true;
        for (const at of Object.values(wardrobe)) {
          at.clearUpdateRanges();
          at.addUpdateRange(0, mesh.count * at.itemSize);
          at.needsUpdate = true;
        }
      }
    }
    this.guns.count = guns;
    this.guns.instanceMatrix.needsUpdate = true;
  }
}
