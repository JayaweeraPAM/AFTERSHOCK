// Download individual CC0 maps from Poly Haven (any map key, e.g. leaves_diff / leaves_alpha / Alpha).
//   node tools/fetch-polyhaven-maps.mjs <outDir> <res> <id>:<key>[,<key>...] ...
// Files go to <outDir>/<id>/<key>.<ext> (PNG preferred for alpha maps, else JPG), MD5-verified.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [outDir, res, ...specs] = process.argv.slice(2);
const UA = { 'User-Agent': 'streetline-texture-fetch' };
let total = 0;
for (const spec of specs) {
  const [id, keys] = spec.split(':');
  if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`bad id ${id}`);
  const dir = path.join(outDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();
  for (const key of keys.split(',')) {
    const m = files[key]?.[res];
    const f = /alpha/i.test(key) ? m?.png || m?.jpg : m?.jpg || m?.png;
    if (!f?.url?.startsWith('https://dl.polyhaven.org/')) throw new Error(`${id}: no ${key} ${res}`);
    const buf = Buffer.from(await (await fetch(f.url, { headers: UA })).arrayBuffer());
    if (f.md5 && crypto.createHash('md5').update(buf).digest('hex') !== f.md5) throw new Error(`${id}/${key}: md5 mismatch`);
    const out = path.join(dir, `${key}${path.extname(new URL(f.url).pathname)}`);
    fs.writeFileSync(out, buf);
    total += buf.length;
    console.log(out, (buf.length / 1024).toFixed(0) + ' KB');
  }
}
console.log(`total ${(total / 1048576).toFixed(1)} MB`);
