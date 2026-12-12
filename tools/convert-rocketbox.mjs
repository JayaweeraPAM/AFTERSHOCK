// Converts Microsoft Rocketbox avatars (MIT, https://github.com/microsoft/Microsoft-Rocketbox) from
// FBX + TGA to GLB, ready for tools/optimize-characters.mjs.
//   node tools/convert-rocketbox.mjs            (all folders in assets-src/characters/rocketbox/)
// Per avatar folder: <Name>.fbx, *_color.tga, *_normal.tga, *_opacity*.tga
// Output: assets-src/characters/rocketbox-glb/<name>.glb
//   * 3ds Max Biped bone names -> Mixamo names (Hips, Spine, LeftArm, ...), so the game's shared
//     retargeted animations work unchanged (CharacterLibrary / clips.js)
//   * Phong materials -> PBR (dielectric, rough); colour + normal maps; hair (opacity) as alpha mask
//   * textures decoded from TGA and stored as PNG (max 2048; optimize-characters makes 1024 WebP)
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const SRC = 'assets-src/characters/rocketbox';
const OUT = 'assets-src/characters/rocketbox-glb';

// --- Biped -> Mixamo bone names --------------------------------------------------------------------
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
function mixamoName(n) {
  // FBXLoader sanitizes names (spaces -> underscores): "Bip01_L_UpperArm"
  if (!/^Bip01[\s_]/.test(n)) return n;
  const s = n.replace(/_/g, ' ').replace(/^Bip01\s*/, '').trim();
  if (s === 'Pelvis') return 'Hips';
  if (/^Spine\d?$/.test(s)) return s === 'Spine' ? 'Spine' : `Spine${s.slice(5)}`;
  if (s === 'Neck') return 'Neck';
  if (s === 'Head') return 'Head';
  const m = s.match(/^([LR])\s+(.*)$/);
  if (!m) return n;
  const side = m[1] === 'L' ? 'Left' : 'Right';
  const part = m[2];
  const map = { Clavicle: 'Shoulder', UpperArm: 'Arm', Forearm: 'ForeArm', Hand: 'Hand', Thigh: 'UpLeg', Calf: 'Leg', Foot: 'Foot', Toe0: 'ToeBase' };
  if (map[part]) return side + map[part];
  const f = part.match(/^Finger(\d)(\d?)$/); // Finger0 = thumb, Finger01 = thumb segment 2 ...
  if (f) return `${side}Hand${FINGERS[+f[1]]}${f[2] === '' ? 1 : +f[2] + 1}`;
  return n;
}

// --- TGA decoder (uncompressed / RLE, 24/32 bit, true colour) -> RGBA ------------------------------
function decodeTGA(buf) {
  const idLen = buf[0], type = buf[2], w = buf.readUInt16LE(12), h = buf.readUInt16LE(14), bpp = buf[16], desc = buf[17];
  if (![2, 10].includes(type) || ![24, 32].includes(bpp)) throw new Error(`unsupported TGA type ${type}/${bpp}`);
  const px = bpp / 8;
  const out = Buffer.alloc(w * h * 4);
  let p = 18 + idLen + (buf[1] ? buf.readUInt16LE(5) * Math.ceil(buf[7] / 8) : 0);
  const put = (i, o) => {
    out[o] = buf[i + 2];
    out[o + 1] = buf[i + 1];
    out[o + 2] = buf[i];
    out[o + 3] = px === 4 ? buf[i + 3] : 255;
  };
  let n = 0;
  const total = w * h;
  const raw = Buffer.alloc(total * 4);
  if (type === 2) {
    for (; n < total; n++, p += px) put(p, n * 4);
    raw.set(out);
  } else {
    while (n < total) {
      const c = buf[p++];
      const count = (c & 0x7f) + 1;
      if (c & 0x80) {
        for (let k = 0; k < count; k++) put(p, (n + k) * 4);
        p += px;
      } else {
        for (let k = 0; k < count; k++, p += px) put(p, (n + k) * 4);
      }
      n += count;
    }
    raw.set(out);
  }
  // origin: bit 5 set = top-left; otherwise bottom-left -> flip rows
  if (!(desc & 0x20)) {
    const row = w * 4;
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  }
  return { data: out, width: w, height: h };
}

async function tgaToPNG(file) {
  const t = decodeTGA(fs.readFileSync(file));
  return sharp(t.data, { raw: { width: t.width, height: t.height, channels: 4 } }).resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

// --- FBX loading in Node: textures are only recorded (by file name), never decoded by three ----------
function makeLoader() {
  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.(tga|png|jpe?g|dds|bmp|tif)$/i, {
    load(url) {
      const t = new THREE.Texture();
      t.userData.file = path.basename(decodeURIComponent(url)).toLowerCase();
      return t;
    },
    setPath() { return this; },
    setCrossOrigin() { return this; },
  });
  return new FBXLoader(manager);
}

async function convert(dir, name) {
  const fbxFile = fs.readdirSync(dir).find((f) => /\.fbx$/i.test(f) && !/facial/i.test(f));
  const files = fs.readdirSync(dir);
  const buf = fs.readFileSync(path.join(dir, fbxFile));
  const scene = makeLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), dir + '/');
  scene.updateMatrixWorld(true);

  const doc = new Document();
  const buffer = doc.createBuffer();
  const gscene = doc.createScene(name);
  const nodeOf = new Map();
  const texCache = new Map();

  // node hierarchy (bones renamed), meshes attached later
  const walk = (o, parentNode) => {
    if (o.isLight || o.isCamera) return;
    const n = doc.createNode(o.isBone ? mixamoName(o.name) : o.name || 'node');
    n.setTranslation(o.position.toArray()).setRotation(o.quaternion.toArray()).setScale(o.scale.toArray());
    if (parentNode) parentNode.addChild(n);
    else gscene.addChild(n);
    nodeOf.set(o, n);
    for (const c of o.children) walk(c, n);
  };
  walk(scene, null);

  const texture = async (fileLower) => {
    if (!fileLower) return null;
    const real = files.find((f) => f.toLowerCase() === fileLower) || files.find((f) => f.toLowerCase() === fileLower.replace(/\.\w+$/, '.tga'));
    if (!real) return null;
    if (!texCache.has(real)) texCache.set(real, doc.createTexture(real).setMimeType('image/png').setImage(await tgaToPNG(path.join(dir, real))));
    return texCache.get(real);
  };
  // the normal map that belongs to a colour map: m002_body_color.tga -> m002_body_normal.tga
  // (some avatars use variant suffixes: f110_head_color_a.tga -> f110_head_normal_a.tga)
  const normalFor = (colorFile) => (colorFile && /_color(_\w+)?\./.test(colorFile) ? colorFile.replace('_color', '_normal') : null);

  const matCache = new Map();
  const material = async (m) => {
    if (matCache.has(m)) return matCache.get(m);
    const colorFile = m.map?.userData.file || null;
    const isHair = /opacity/i.test(colorFile || '') || !!m.alphaMap || m.transparent;
    const gm = doc.createMaterial(m.name || 'mat').setMetallicFactor(0).setRoughnessFactor(isHair ? 0.6 : 0.7);
    const base = await texture(colorFile || m.alphaMap?.userData.file);
    if (base) gm.setBaseColorTexture(base);
    else gm.setBaseColorFactor([...m.color.toArray(), 1]);
    const nrm = await texture(m.normalMap?.userData.file || normalFor(colorFile));
    if (nrm && !isHair) gm.setNormalTexture(nrm);
    if (isHair) gm.setAlphaMode('MASK').setAlphaCutoff(0.45).setDoubleSided(true);
    matCache.set(m, gm);
    return gm;
  };

  const acc = (arr, type) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
  let tris = 0;
  for (const [o, node] of nodeOf) {
    if (!o.isSkinnedMesh) continue;
    const g = o.geometry;
    const count = g.attributes.position.count;
    // Bake the rest pose into the vertices: Rocketbox stores the mesh Z-up and lets the bind matrices
    // rotate it upright. Engines (and the game's bounds / LOD code) expect bind-space geometry that
    // already matches the skeleton, like Mixamo exports.
    o.skeleton.update();
    const P = new Float32Array(count * 3);
    const N = new Float32Array(count * 3);
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    const srcN = g.attributes.normal;
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(g.attributes.position, i);
      const base = v.clone();
      o.applyBoneTransform(i, v).applyMatrix4(o.matrixWorld);
      P.set([v.x, v.y, v.z], i * 3);
      if (srcN) {
        w.fromBufferAttribute(srcN, i).multiplyScalar(0.5).add(base);
        o.applyBoneTransform(i, w).applyMatrix4(o.matrixWorld).sub(v).normalize();
        N.set([w.x, w.y, w.z], i * 3);
      }
    }
    // vertices are in world space now: the mesh node sits at the scene root with an identity transform
    node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
    node.getParentNode()?.removeChild(node);
    gscene.addChild(node);
    const pos = acc(P, 'VEC3');
    const nor = srcN && acc(N, 'VEC3');
    const uvArr = g.attributes.uv && new Float32Array(g.attributes.uv.array);
    if (uvArr) for (let i = 1; i < uvArr.length; i += 2) uvArr[i] = 1 - uvArr[i]; // three flipY -> glTF top-left
    const uv = uvArr && acc(uvArr, 'VEC2');
    const ji = new Uint16Array(g.attributes.skinIndex.array);
    const wsrc = g.attributes.skinWeight.array;
    const wt = new Float32Array(wsrc.length);
    for (let i = 0; i < wt.length; i += 4) {
      const s = wsrc[i] + wsrc[i + 1] + wsrc[i + 2] + wsrc[i + 3] || 1;
      for (let k = 0; k < 4; k++) wt[i + k] = wsrc[i + k] / s;
    }
    const joints = acc(ji, 'VEC4');
    const weights = acc(wt, 'VEC4');
    const mesh = doc.createMesh(o.name || 'body');
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : count, materialIndex: 0 }];
    // one primitive per material (FBX polygon groups alternate materials: 11 groups -> 3 draw calls)
    const byMat = new Map();
    for (const grp of groups) {
      const mi = grp.materialIndex ?? 0;
      if (!byMat.has(mi)) byMat.set(mi, []);
      for (let i = 0; i < grp.count; i++) byMat.get(mi).push(g.index ? g.index.array[grp.start + i] : grp.start + i);
    }
    for (const [mi, list] of byMat) {
      const idx = Uint32Array.from(list);
      tris += idx.length / 3;
      const prim = doc.createPrimitive().setIndices(acc(idx, 'SCALAR')).setAttribute('POSITION', pos).setAttribute('JOINTS_0', joints).setAttribute('WEIGHTS_0', weights);
      if (nor) prim.setAttribute('NORMAL', nor);
      if (uv) prim.setAttribute('TEXCOORD_0', uv);
      prim.setMaterial(await material(mats[mi]));
      mesh.addPrimitive(prim);
    }
    node.setMesh(mesh);
    // geometry is now in bind (rest) world space with an identity mesh transform: IBM = inverse(joint world)
    const skel = o.skeleton;
    const ibm = new Float32Array(skel.bones.length * 16);
    skel.bones.forEach((b, i) => ibm.set(new THREE.Matrix4().copy(b.matrixWorld).invert().elements, i * 16));
    const skin = doc.createSkin(`${name}_skin`).setInverseBindMatrices(acc(ibm, 'MAT4'));
    for (const b of skel.bones) skin.addJoint(nodeOf.get(b));
    skin.setSkeleton(nodeOf.get(skel.bones[0]));
    node.setSkin(skin);
  }
  const out = path.join(OUT, `${name}.glb`);
  await new NodeIO().write(out, doc);
  const bones = [...nodeOf.keys()].filter((o) => o.isBone).map((o) => mixamoName(o.name));
  const missing = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftHandMiddle1', 'RightHandMiddle1'].filter((b) => !bones.includes(b));
  console.log(`${name}: ${tris} tris, ${matCache.size} materials, ${texCache.size} textures -> ${(fs.statSync(out).size / 1048576).toFixed(1)} MB${missing.length ? `  MISSING BONES: ${missing.join(',')}` : ''}`);
}

fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2];
for (const name of fs.readdirSync(SRC).sort()) {
  const dir = path.join(SRC, name);
  if (!fs.statSync(dir).isDirectory() || (only && name !== only)) continue;
  if (!fs.readdirSync(dir).some((f) => /\.fbx$/i.test(f))) continue;
  try {
    await convert(dir, name);
  } catch (e) {
    console.error(`${name}: FAILED ${e.message}`);
  }
}
