import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../utils/math.js';

// Realistic-looking but cheap trees: instanced trunks + canopies made of alpha-tested "leaf cards"
// (a procedurally painted leaf-cluster texture on crossed quads). Canopy normals point away from the
// canopy centre so the foliage shades softly like a real crown. Gentle wind sway in the vertex shader.

function paintLeafTexture(needles = false) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = mulberry32(needles ? 77 : 41);
  // twigs
  g.strokeStyle = 'rgba(70,52,34,0.9)';
  g.lineWidth = 4;
  for (let i = 0; i < 7; i++) {
    const a = rng() * Math.PI * 2;
    g.beginPath();
    g.moveTo(S / 2, S / 2);
    g.lineTo(S / 2 + Math.cos(a) * S * 0.36, S / 2 + Math.sin(a) * S * 0.36);
    g.stroke();
  }
  const count = needles ? 520 : 260;
  for (let i = 0; i < count; i++) {
    // denser toward the middle so the card edge never shows
    const r = Math.sqrt(rng()) * S * 0.42;
    const a = rng() * Math.PI * 2;
    const x = S / 2 + Math.cos(a) * r;
    const y = S / 2 + Math.sin(a) * r;
    const hue = needles ? 140 + rng() * 25 : 78 + rng() * 40;
    const sat = needles ? 30 + rng() * 20 : 38 + rng() * 30;
    const lig = needles ? 16 + rng() * 14 : 20 + rng() * 22;
    g.save();
    g.translate(x, y);
    g.rotate(a + (rng() - 0.5) * 1.4);
    g.fillStyle = `hsl(${hue},${sat}%,${lig}%)`;
    g.beginPath();
    if (needles) g.ellipse(0, 0, 3, 16 + rng() * 10, 0, 0, Math.PI * 2);
    else g.ellipse(0, 0, 9 + rng() * 6, 17 + rng() * 9, 0, 0, Math.PI * 2);
    g.fill();
    if (!needles) {
      // highlight + midrib
      g.fillStyle = `hsla(${hue},${sat}%,${lig + 14}%,0.55)`;
      g.beginPath();
      g.ellipse(-3, -4, 4, 9, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = `hsla(${hue},${sat}%,${lig - 8}%,0.8)`;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(0, -16);
      g.lineTo(0, 16);
      g.stroke();
    }
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Leaf cards scattered through ellipsoid "blobs". blobs: [{ x, y, z, rx, ry, rz }]
function cardCanopy(blobs, cardsPerBlob, cardSize, rng, base) {
  const geos = [];
  // canopy centre (for normals)
  const cx = blobs.reduce((s, b) => s + b.x, 0) / blobs.length;
  const cy = blobs.reduce((s, b) => s + b.y, 0) / blobs.length;
  const cz = blobs.reduce((s, b) => s + b.z, 0) / blobs.length;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of blobs) {
    minY = Math.min(minY, b.y - b.ry);
    maxY = Math.max(maxY, b.y + b.ry);
  }
  const e = new THREE.Euler();
  const col = new THREE.Color();
  for (const b of blobs) {
    for (let i = 0; i < cardsPerBlob; i++) {
      // random point inside the ellipsoid, biased toward the surface
      const u = rng() * Math.PI * 2;
      const v = Math.acos(2 * rng() - 1);
      const r = 0.55 + 0.45 * Math.cbrt(rng());
      const px = b.x + Math.sin(v) * Math.cos(u) * b.rx * r;
      const py = b.y + Math.cos(v) * b.ry * r;
      const pz = b.z + Math.sin(v) * Math.sin(u) * b.rz * r;
      const s = cardSize * (0.75 + rng() * 0.55);
      const g = new THREE.PlaneGeometry(s, s);
      e.set(rng() * Math.PI, rng() * Math.PI * 2, rng() * Math.PI);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e));
      g.translate(px, py, pz);
      // normals radiate from the crown centre; colour: darker inside & low, lighter outside & high
      const pos = g.attributes.position;
      const nrm = g.attributes.normal;
      const colors = new Float32Array(pos.count * 3);
      for (let k = 0; k < pos.count; k++) {
        const dx = pos.getX(k) - cx;
        const dy = (pos.getY(k) - cy) * 0.8;
        const dz = pos.getZ(k) - cz;
        const len = Math.hypot(dx, dy, dz) || 1;
        nrm.setXYZ(k, dx / len, dy / len + 0.25, dz / len);
        const outer = Math.min(1, len / Math.max(b.rx, b.ry, b.rz, 0.1));
        const h = (pos.getY(k) - minY) / Math.max(0.1, maxY - minY);
        col.copy(base).multiplyScalar(0.55 + 0.35 * outer + 0.3 * h + (rng() - 0.5) * 0.08);
        colors.set([col.r, col.g, col.b], k * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geos.push(g);
    }
  }
  return mergeGeometries(geos);
}

function trunkGeometry(rng, height, r0, branches) {
  const parts = [new THREE.CylinderGeometry(r0 * 0.55, r0, height, 7).translate(0, height / 2, 0)];
  for (let b = 0; b < branches; b++) {
    const len = 1.0 + rng() * 0.9;
    const br = new THREE.CylinderGeometry(r0 * 0.2, r0 * 0.42, len, 5).translate(0, len / 2, 0);
    br.rotateZ(0.55 + rng() * 0.45);
    br.rotateY((b / branches) * Math.PI * 2 + rng());
    br.translate(0, height * (0.55 + rng() * 0.35), 0);
    parts.push(br);
  }
  parts.push(new THREE.CylinderGeometry(r0 * 1.05, r0 * 1.5, 0.3, 7).translate(0, 0.15, 0));
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
}

const LEAF_GREEN = new THREE.Color(1, 1, 1); // texture carries the colour; vertex colours shade it

function broadleaf(rng) {
  const h = 2.8 + rng() * 0.6;
  const blobs = [{ x: 0, y: h + 1.6, z: 0, rx: 2.0, ry: 1.5, rz: 2.0 }];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng();
    blobs.push({ x: Math.cos(a) * 1.3, y: h + 1.0 + rng() * 1.0, z: Math.sin(a) * 1.3, rx: 1.3, ry: 1.0, rz: 1.3 });
  }
  return { trunk: trunkGeometry(rng, h + 0.8, 0.2, 4), leaves: cardCanopy(blobs, 14, 1.5, rng, LEAF_GREEN) };
}

function tallOval(rng) {
  const h = 3.0;
  const blobs = [
    { x: 0, y: h + 1.2, z: 0, rx: 1.4, ry: 1.4, rz: 1.4 },
    { x: 0.1, y: h + 2.6, z: -0.1, rx: 1.2, ry: 1.5, rz: 1.2 },
    { x: -0.1, y: h + 3.9, z: 0.1, rx: 0.8, ry: 1.0, rz: 0.8 },
  ];
  return { trunk: trunkGeometry(rng, h + 2.5, 0.17, 3), leaves: cardCanopy(blobs, 18, 1.3, rng, LEAF_GREEN) };
}

function streetTree(rng) {
  // lighter, more open crown for sidewalks
  const h = 3.2;
  const blobs = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.6;
    const d = i === 0 ? 0 : 1.0;
    blobs.push({ x: Math.cos(a) * d, y: h + 1.2 + rng() * 0.8, z: Math.sin(a) * d, rx: 1.2, ry: 0.95, rz: 1.2 });
  }
  return { trunk: trunkGeometry(rng, h + 0.6, 0.15, 3), leaves: cardCanopy(blobs, 11, 1.25, rng, LEAF_GREEN) };
}

function conifer(rng) {
  const blobs = [];
  for (let i = 0; i < 5; i++) {
    const r = 1.8 - i * 0.33;
    blobs.push({ x: 0, y: 2.0 + i * 1.05, z: 0, rx: r, ry: 0.6, rz: r });
  }
  return { trunk: trunkGeometry(rng, 6.5, 0.16, 0), leaves: cardCanopy(blobs, 12, 1.1, rng, LEAF_GREEN), needles: true };
}

// Foliage material: leaf texture, alpha test, vertex-colour shading and wind sway.
function foliageMaterial(uniforms, map) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    vertexColors: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.82,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float h = max(position.y - 2.0, 0.0);
          float t = uTime * 1.3 + ip.x * 0.21 + ip.z * 0.17;
          transformed.x += sin(t) * 0.035 * h + sin(t * 3.1 + position.y * 2.0 + position.x) * 0.02;
          transformed.z += cos(t * 0.8) * 0.03 * h + cos(t * 2.7 + position.z * 2.0) * 0.02;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'streetline-foliage-cards';
  return mat;
}

export class Trees {
  constructor(group) {
    this.group = group;
    this.uniforms = { uTime: { value: 0 } };
    const rng = mulberry32(31337);
    // indices: 0,1 broadleaf, 2 tall oval, 3 conifer, 4 street tree
    this.variants = [broadleaf(rng), broadleaf(rng), tallOval(rng), conifer(rng), streetTree(rng)];
    this.barkMat = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.95 });
    this.leafMat = foliageMaterial(this.uniforms, paintLeafTexture(false));
    this.needleMat = foliageMaterial(this.uniforms, paintLeafTexture(true));
    this.needleMat.customProgramCacheKey = () => 'streetline-foliage-cards'; // same program
    this.variants[3].mat = this.needleMat;
    this.castShadow = true;
    this.meshes = [];
  }

  setNight() {}

  setShadows(on) {
    for (const m of this.meshes) m.castShadow = on;
  }

  // list: [{ x, y, z, s, rot, variant, tint }]
  build(list) {
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    this.variants.forEach((v, vi) => {
      const items = list.filter((t) => t.variant === vi);
      if (!items.length) return;
      const trunks = new THREE.InstancedMesh(v.trunk, this.barkMat, items.length);
      const leaves = new THREE.InstancedMesh(v.leaves, v.mat || this.leafMat, items.length);
      items.forEach((t, k) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(k, dummy.matrix);
        leaves.setMatrixAt(k, dummy.matrix);
        // natural variation: slightly yellower / bluer / darker greens
        leaves.setColorAt(k, c.setHSL(0.22 + t.tint * 0.08, 0.25, 0.8 + t.tint * 0.25));
      });
      trunks.castShadow = leaves.castShadow = true;
      leaves.receiveShadow = true;
      trunks.computeBoundingSphere();
      leaves.computeBoundingSphere();
      this.meshes.push(trunks, leaves);
      this.group.add(trunks, leaves);
    });
  }

  update(dt) {
    this.uniforms.uTime.value += dt;
  }
}
