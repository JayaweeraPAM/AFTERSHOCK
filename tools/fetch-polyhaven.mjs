// Download CC0 texture sets from Poly Haven (https://polyhaven.com, CC0 1.0) for tools/optimize-textures.mjs.
//   node tools/fetch-polyhaven.mjs <outDir> <asset id> [<asset id> ...]
// Each asset goes into its own fresh directory <outDir>/<id>/ (diffuse, OpenGL normal, ARM = AO/rough/metal),
// 1k JPG. Sizes and MD5s come from the Poly Haven API; downloads are verified against the MD5.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [outDir, ...ids] = process.argv.slice(2);
if (!outDir || !ids.length) {
  console.error('usage: node tools/fetch-polyhaven.mjs <outDir> <asset id> [...]');
  process.exit(1);
}
const MAPS = { Diffuse: 'diff', nor_gl: 'nor_gl', arm: 'arm' };
const RES = '1k';
const UA = { 'User-Agent': 'streetline-texture-fetch' };

let total = 0;
for (const id of ids) {
  if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`bad asset id: ${id}`);
  const dir = path.join(outDir, id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA });
  if (!res.ok) throw new Error(`${id}: API ${res.status}`);
  const files = await res.json();
  for (const [key, name] of Object.entries(MAPS)) {
    const f = files[key]?.[RES]?.jpg;
    if (!f?.url?.startsWith('https://dl.polyhaven.org/')) throw new Error(`${id}: no ${key} ${RES} jpg`);
    const r = await fetch(f.url, { headers: UA });
    if (!r.ok) throw new Error(`${id}/${key}: ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    if (f.md5 && md5 !== f.md5) throw new Error(`${id}/${key}: md5 mismatch`);
    fs.writeFileSync(path.join(dir, `${name}.jpg`), buf);
    total += buf.length;
    console.log(`${id}/${name}.jpg  ${(buf.length / 1024).toFixed(0)} KB`);
  }
}
console.log(`total ${(total / 1048576).toFixed(1)} MB`);
