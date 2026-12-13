// Build the foliage textures shipped in public/textures/foliage/ from Poly Haven CC0 downloads
// (fetched with tools/fetch-polyhaven-maps.mjs into <src>):
//   leaves.webp       island_tree_01 leaf sprites (diffuse + alpha), 512x512 RGBA
//   grass_clumps.webp grass_medium_01 grass clump sprites (bottom strip of the atlas), RGBA
//   lawn_color.webp / lawn_normal.webp  leafy_grass, nudged greener for a city park lawn
//   node tools/build-foliage.mjs <src> <out>
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [src, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const p = (...a) => path.join(src, ...a);

async function rgba(diff, alpha, extract, size) {
  let d = sharp(diff).removeAlpha();
  let a = sharp(alpha).greyscale();
  if (extract) {
    d = d.extract(extract);
    a = a.extract(extract);
  }
  const [w, h] = size;
  const db = await d.resize(w, h).raw().toBuffer();
  const ab = await a.resize(w, h).raw().toBuffer();
  const px = Buffer.alloc(w * h * 4);
  // transparent texels get the average opaque colour, so mip-mapped edges don't fade to black
  let sr = 0, sg = 0, sb = 0, sn = 0;
  for (let i = 0; i < w * h; i++) {
    if (ab[i] > 200) {
      sr += db[i * 3];
      sg += db[i * 3 + 1];
      sb += db[i * 3 + 2];
      sn++;
    }
  }
  const avg = [sr / sn, sg / sn, sb / sn];
  for (let i = 0; i < w * h; i++) {
    const k = ab[i] / 255;
    for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(db[i * 3 + c] * k + avg[c] * (1 - k));
    px[i * 4 + 3] = ab[i];
  }
  // bleed colour into transparent texels so mip-mapped edges don't go dark
  return sharp(px, { raw: { width: w, height: h, channels: 4 } });
}

await (await rgba(p('island_tree_01', 'leaves_diff.jpg'), p('island_tree_01', 'leaves_alpha.png'), null, [512, 512]))
  .webp({ quality: 88, alphaQuality: 90 })
  .toFile(path.join(out, 'leaves.webp'));
// grass clumps live in the bottom strip (y 760..1024) of the 1k atlas
await (await rgba(p('grass_medium_01', 'Diffuse.jpg'), p('grass_medium_01', 'Alpha.png'), { left: 0, top: 760, width: 1024, height: 264 }, [1024, 264]))
  .webp({ quality: 88, alphaQuality: 90 })
  .toFile(path.join(out, 'grass_clumps.webp'));
// lawn at 2048 px (sharp at grazing angles from high views); uses the 2k download if present (<src>-2k)
const lawnSrc = fs.existsSync(`${src}k/leafy_grass/Diffuse.jpg`) ? `${src}k` : src;
await sharp(path.join(lawnSrc, 'leafy_grass', 'Diffuse.jpg')).resize(2048, 2048).modulate({ saturation: 1.25, hue: 22, brightness: 1.05 }).webp({ quality: 82 }).toFile(path.join(out, 'lawn_color.webp'));
await sharp(path.join(lawnSrc, 'leafy_grass', 'nor_gl.jpg')).resize(2048, 2048).webp({ quality: 82 }).toFile(path.join(out, 'lawn_normal.webp'));
for (const f of fs.readdirSync(out)) console.log(f, (fs.statSync(path.join(out, f)).size / 1024).toFixed(0) + ' KB');
// bark (tiling): broadleaf + palm trunks, 512 is plenty for a trunk
for (const [id, name] of [['bark_brown_02', 'bark'], ['palm_tree_bark', 'palm_bark']]) {
  await sharp(p(id, 'Diffuse.jpg')).resize(512, 512).webp({ quality: 85 }).toFile(path.join(out, `${name}_color.webp`));
  await sharp(p(id, 'nor_gl.jpg')).resize(512, 512).webp({ quality: 85 }).toFile(path.join(out, `${name}_normal.webp`));
}
for (const f of fs.readdirSync(out)) console.log(f, (fs.statSync(path.join(out, f)).size / 1024).toFixed(0) + ' KB');
