// Build-time optimizer for the vehicle models.  node tools/optimize-vehicles.mjs  (npm run vehicles)
// Sources in assets-src/vehicles/, output public/models/vehicles/:
//   concept.glb  <- Khronos glTF-Sample-Assets "CarConcept" (CC-BY 4.0): pruned, welded,
//                   textures -> WebP (max 1024 px), geometry meshopt-compressed. LODs are generated at load time (VehicleLibrary).
//   <name>.glb   <- Kenney Car Kit (CC0) road vehicles, pruned.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, textureCompress, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import draco3d from 'draco3dgltf';

const SRC = 'assets-src/vehicles';
const OUT = 'public/models/vehicles';
const KENNEY = [
  'sedan', 'sedan-sports', 'hatchback-sports', 'suv', 'suv-luxury', 'truck', 'truck-flat', 'van', 'delivery',
  'delivery-flat', 'taxi', 'police', 'ambulance', 'firetruck', 'garbage-truck', 'race', 'race-future',
];

fs.mkdirSync(OUT, { recursive: true });
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'draco3d.decoder': await draco3d.createDecoderModule() });
const kb = (f) => (fs.statSync(f).size / 1024).toFixed(0);

{
  const src = path.join(SRC, 'CarConcept.glb');
  const doc = await io.read(src);
  await doc.transform(
    weld(),
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }), // EXT_meshopt_compression (decoded in the browser)
  );
  const out = path.join(OUT, 'concept.glb');
  await io.write(out, doc);
  console.log(`concept: ${kb(src)} KB -> ${kb(out)} KB`);
}

{
  // Ferrari 458 Italia (three.js examples, originally Sketchfab / vicent091036): Draco -> meshopt
  const src = path.join(SRC, 'ferrari.glb');
  const doc = await io.read(src);
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose();
  await doc.transform(weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const out = path.join(OUT, 'ferrari.glb');
  await io.write(out, doc);
  console.log(`ferrari: ${kb(src)} KB -> ${kb(out)} KB`);
}

{
  // Leopard 2 A6 (Sketchfab, buh-late, CC BY 4.0): textures -> WebP, geometry meshopt-compressed.
  // Node names / hierarchy are kept (turret, gun, tracks and wheels are animated separately).
  const src = path.join(SRC, 'leopard2a6', 'leopard_2_a6.glb');
  const doc = await io.read(src);
  await doc.transform(
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 88 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const out = path.join(OUT, 'leopard2a6.glb');
  await io.write(out, doc);
  console.log(`leopard2a6: ${kb(src)} KB -> ${kb(out)} KB`);
}

for (const name of KENNEY) {
  const src = path.join(SRC, 'kenney-kit/Models/GLB format', `${name}.glb`);
  const doc = await io.read(src);
  await doc.transform(dedup(), prune());
  const out = path.join(OUT, `${name}.glb`);
  await io.write(out, doc);
}
console.log(`kenney: ${KENNEY.length} models, ${KENNEY.reduce((s, n) => s + +kb(path.join(OUT, `${n}.glb`)), 0)} KB total`);
