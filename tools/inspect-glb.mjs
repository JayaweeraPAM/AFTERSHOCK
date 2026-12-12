// Print a GLB's meshes, skins/bones, animations and texture sizes (reads the JSON chunk only).
import fs from 'node:fs';

for (const file of process.argv.slice(2)) {
  const buf = fs.readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  console.log(`\n=== ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
  console.log('meshes:', (j.meshes || []).map((m) => `${m.name}[${m.primitives.length}]`).join(', '));
  let verts = 0;
  for (const m of j.meshes || []) for (const p of m.primitives) verts += j.accessors[p.attributes.POSITION].count;
  console.log('vertices:', verts);
  for (const s of j.skins || []) console.log('skin joints:', s.joints.length, s.joints.slice(0, 60).map((i) => j.nodes[i].name).join(' '));
  console.log('animations:', (j.animations || []).map((a) => a.name).join(', ') || '(none)');
  console.log('materials:', (j.materials || []).map((m) => m.name).join(', '));
  console.log('images:', (j.images || []).map((im) => `${im.name || ''}:${im.mimeType}:${im.bufferView != null ? j.bufferViews[im.bufferView].byteLength : im.uri}`).join(', '));
  console.log('morph targets:', (j.meshes || []).filter((m) => m.primitives[0].targets).map((m) => `${m.name}:${m.primitives[0].targets.length}`).join(', ') || '(none)');
}
