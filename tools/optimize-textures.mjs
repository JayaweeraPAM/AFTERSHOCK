// Re-encode downloaded Poly Haven texture sets (tools/fetch-polyhaven.mjs) into small WebP files for the game.
//   node tools/optimize-textures.mjs <inDir> <outDir> [size=1024]
// <inDir>/<id>/{diff,nor_gl,arm}.jpg  ->  <outDir>/<id>/{color,normal,orm}.webp
// orm: R = ambient occlusion, G = roughness, B = metalness (three.js aoMap / roughnessMap / metalnessMap layout).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [inDir, outDir, sizeArg] = process.argv.slice(2);
if (!inDir || !outDir) {
  console.error('usage: node tools/optimize-textures.mjs <inDir> <outDir> [size]');
  process.exit(1);
}
const size = Number(sizeArg) || 1024;
const JOBS = [
  ['diff.jpg', 'color.webp', { quality: 82 }],
  ['nor_gl.jpg', 'normal.webp', { quality: 90 }], // normals: keep more precision (banding shows as stepping)
  ['arm.jpg', 'orm.webp', { quality: 85 }],
];
let total = 0;
for (const id of fs.readdirSync(inDir)) {
  const src = path.join(inDir, id);
  if (!fs.statSync(src).isDirectory()) continue;
  const dst = path.join(outDir, id);
  fs.mkdirSync(dst, { recursive: true });
  for (const [from, to, opts] of JOBS) {
    const f = path.join(src, from);
    if (!fs.existsSync(f)) continue;
    const out = path.join(dst, to);
    await sharp(f).resize(size, size, { fit: 'fill' }).webp({ ...opts, effort: 6 }).toFile(out);
    const kb = fs.statSync(out).size / 1024;
    total += kb;
    console.log(`${id}/${to}  ${kb.toFixed(0)} KB`);
  }
}
console.log(`total ${(total / 1024).toFixed(2)} MB`);
