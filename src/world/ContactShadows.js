import * as THREE from 'three';

// Cheap ambient-occlusion stand-in: soft dark gradient strips on the ground along the foot of every wall
// (and around pillar / planter bases). One instanced, alpha-blended draw call; no screen-space AO pass.
// rects: [{ x, z, w, d, y, width?, strength? }] axis-aligned footprints (centre, size, ground height).

function gradientTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    const v = y / (S - 1); // 0 at the wall -> 1 outward
    const fall = (1 - v) ** 2.2;
    for (let x = 0; x < S; x++) {
      const u = x / (S - 1);
      const ends = Math.min(1, Math.min(u, 1 - u) / 0.12); // soft ends (strips overlap at corners)
      const a = Math.round(fall * ends * 255);
      const p = (y * S + x) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = a;
      img.data[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function buildContactShadows(group, rects, { opacity = 0.55 } = {}) {
  const strips = [];
  for (const r of rects) {
    const wd = r.width ?? 2.2;
    const s = r.strength ?? 1;
    const hx = r.w / 2;
    const hz = r.d / 2;
    // [cx, cz, yaw (local +z points outward), length]
    strips.push([r.x, r.z + hz, 0, r.w + wd, r.y, wd, s]);
    strips.push([r.x, r.z - hz, Math.PI, r.w + wd, r.y, wd, s]);
    strips.push([r.x + hx, r.z, Math.PI / 2, r.d + wd, r.y, wd, s]);
    strips.push([r.x - hx, r.z, -Math.PI / 2, r.d + wd, r.y, wd, s]);
  }
  if (!strips.length) return null;
  // unit strip: x in [-0.5, 0.5] along the wall, z in [0, 1] outward (uv.y = 0 at the wall)
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setY(i, pos.getZ(i)); // v: 0 at the wall
  const mat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    alphaMap: gradientTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, strips.length);
  const dummy = new THREE.Object3D();
  strips.forEach(([x, z, yaw, len, y, wd, s], k) => {
    dummy.position.set(x, y + 0.01, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(len, 1, wd * s); // strength = a narrower (so lighter-looking) strip
    dummy.updateMatrix();
    mesh.setMatrixAt(k, dummy.matrix);
  });
  mesh.computeBoundingSphere();
  mesh.layers.set(1); // ground decal: excluded from the wet-road reflection pass
  mesh.renderOrder = 2;
  mesh.name = 'contactShadows';
  group.add(mesh);
  return mesh;
}
