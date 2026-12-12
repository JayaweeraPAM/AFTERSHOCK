// Build-time optimizer for the player character GLBs.
//   node tools/optimize-characters.mjs
// Reads the source models from assets-src/, writes public/models/characters/<id>.glb:
//   * drops unused animations (only the Soldier's Idle/Walk/Run are kept — they are shared by all rigs)
//   * welds/dedups/prunes, resamples animation keys
//   * textures -> WebP, max 1024 px
//   * adds two simplified LOD meshes per skinned mesh (<name>_LOD1 / _LOD2). They share the original
//     vertex attributes + skin (only a smaller index buffer), so they deform exactly like LOD0.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, weld, textureCompress } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SRC = 'assets-src';
const OUT = 'public/models/characters';
const MODELS = [
  { id: 'soldier', file: 'Soldier.glb', keepAnims: ['Idle', 'Walk', 'Run'] },
  { id: 'rpm', file: 'readyplayer.me.glb', keepAnims: [] },
  // Microsoft Rocketbox avatars (converted from FBX by tools/convert-rocketbox.mjs)
  ...(fs.existsSync(`${SRC}/characters/rocketbox-glb`) ? fs.readdirSync(`${SRC}/characters/rocketbox-glb`) : [])
    .filter((f) => f.endsWith('.glb'))
    .map((f) => ({ id: f.replace(/\.glb$/, '').toLowerCase(), file: `characters/rocketbox-glb/${f}`, keepAnims: [] })),
];
// optional filter: node tools/optimize-characters.mjs <id>
const ONLY = process.argv[2];
const LODS = [
  { suffix: '_LOD1', ratio: 0.35, error: 0.02 },
  { suffix: '_LOD2', ratio: 0.1, error: 0.08 },
];

fs.mkdirSync(OUT, { recursive: true });
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

for (const m of MODELS.filter((x) => !ONLY || x.id === ONLY)) {
  const doc = await io.read(path.join(SRC, m.file));
  const root = doc.getRoot();
  for (const a of root.listAnimations()) {
    if (m.keepAnims.includes(a.getName())) continue;
    for (const smp of a.listSamplers()) {
      smp.getInput()?.dispose();
      smp.getOutput()?.dispose();
    }
    a.dispose();
  }

  await doc.transform(
    weld(),
    dedup(),
    resample(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
  );

  // LODs
  const buffer = root.listBuffers()[0];
  let tris0 = 0;
  const lodTris = LODS.map(() => 0);
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !node.getSkin()) continue;
    const parent = node.getParentNode();
    const scene = root.listScenes()[0];
    LODS.forEach((lod, li) => {
      const lodMesh = doc.createMesh(mesh.getName() + lod.suffix);
      for (const prim of mesh.listPrimitives()) {
        const idx = Uint32Array.from(prim.getIndices().getArray());
        const pos = prim.getAttribute('POSITION').getArray();
        if (li === 0) tris0 += idx.length / 3;
        const target = Math.max(3, Math.floor((idx.length / 3) * lod.ratio) * 3);
        const [out] = MeshoptSimplifier.simplify(idx, pos, 3, target, lod.error, ['LockBorder']);
        lodTris[li] += out.length / 3;
        const p = doc
          .createPrimitive()
          .setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(buffer))
          .setMaterial(prim.getMaterial());
        for (const sem of prim.listSemantics()) p.setAttribute(sem, prim.getAttribute(sem));
        lodMesh.addPrimitive(p);
      }
      const n = doc.createNode(node.getName() + lod.suffix).setMesh(lodMesh).setSkin(node.getSkin());
      n.setTranslation(node.getTranslation()).setRotation(node.getRotation()).setScale(node.getScale());
      if (parent) parent.addChild(n);
      else scene.addChild(n);
    });
  }

  await doc.transform(prune());
  const outFile = path.join(OUT, `${m.id}.glb`);
  await io.write(outFile, doc);
  const kb = (f) => (fs.statSync(f).size / 1024).toFixed(0);
  console.log(
    `${m.id}: ${kb(path.join(SRC, m.file))} KB -> ${kb(outFile)} KB | tris LOD0 ${tris0} / LOD1 ${lodTris[0]} / LOD2 ${lodTris[1]} | anims: ${root
      .listAnimations()
      .map((a) => a.getName())
      .join(', ') || '-'}`,
  );
}
