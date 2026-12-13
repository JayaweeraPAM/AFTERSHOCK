import * as THREE from 'three';

// City-wide InstancedMeshes have one bounding sphere covering the whole city, so frustum culling can never
// drop them: every instance is vertex-shaded in the main pass AND in the sun's shadow pass (which only covers
// ~70 m around the player). Splitting them into a coarse grid of chunk meshes lets three cull per chunk.
// Instanced attributes (InstancedBufferAttribute) and instance colours are split along with the matrices.

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

export function chunkInstanced(mesh, cell) {
  const n = mesh.count;
  const buckets = new Map();
  for (let i = 0; i < n; i++) {
    mesh.getMatrixAt(i, _m);
    _p.setFromMatrixPosition(_m);
    const key = `${Math.floor(_p.x / cell)},${Math.floor(_p.z / cell)}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(i);
  }
  if (buckets.size < 2) return null;
  const geo = mesh.geometry;
  const inst = Object.entries(geo.attributes).filter(([, a]) => a.isInstancedBufferAttribute);
  const out = [];
  for (const idx of buckets.values()) {
    let g = geo;
    if (inst.length) {
      g = geo.clone();
      for (const [name, a] of inst) {
        const arr = new a.array.constructor(idx.length * a.itemSize);
        idx.forEach((src, k) => arr.set(a.array.subarray(src * a.itemSize, (src + 1) * a.itemSize), k * a.itemSize));
        g.setAttribute(name, new THREE.InstancedBufferAttribute(arr, a.itemSize));
      }
    }
    const c = new THREE.InstancedMesh(g, mesh.material, idx.length);
    idx.forEach((src, k) => {
      mesh.getMatrixAt(src, _m);
      c.setMatrixAt(k, _m);
      if (mesh.instanceColor) {
        mesh.getColorAt(src, _c);
        c.setColorAt(k, _c);
      }
    });
    c.castShadow = mesh.castShadow;
    c.receiveShadow = mesh.receiveShadow;
    c.renderOrder = mesh.renderOrder;
    c.layers.mask = mesh.layers.mask;
    c.name = mesh.name;
    c.userData = mesh.userData;
    c.frustumCulled = mesh.frustumCulled;
    c.computeBoundingSphere();
    out.push(c);
  }
  return out;
}

// Replace the heavy instanced meshes among `group`'s direct children by grid chunks. Only meshes with a real
// vertex load are split (every chunk is a draw call, and draw calls cost CPU on integrated GPUs).
// Returns Map(original -> chunks) so owners can update their references.
export function chunkGroup(group, { cell = 260, minTris = 15000 } = {}) {
  const replaced = new Map();
  for (const o of [...group.children]) {
    if (!o.isInstancedMesh || o.frustumCulled === false || o.userData.noChunk) continue;
    const g = o.geometry;
    const tris = ((g.index ? g.index.count : g.attributes.position.count) / 3) * o.count;
    if (tris < minTris) continue;
    const chunks = chunkInstanced(o, cell);
    if (!chunks) continue;
    group.remove(o);
    for (const c of chunks) group.add(c);
    replaced.set(o, chunks);
  }
  return replaced;
}
