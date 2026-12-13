import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../utils/math.js';
import { foliageMap } from './TextureLibrary.js';

// Realistic-looking but cheap trees: instanced trunks + canopies made of alpha-tested "leaf cards"
// (a procedurally painted leaf-cluster texture on crossed quads). Canopy normals point away from the
// canopy centre so the foliage shades softly like a real crown. Gentle wind sway in the vertex shader.

// Photo leaf sprites in foliage/leaves.webp (512 px atlas): [x, y, w, h], stem at the bottom
const LEAF_SPRITES = [
  [8, 10, 66, 251], [84, 10, 88, 190], [355, 10, 62, 201], [185, 16, 62, 169],
  [265, 25, 67, 160], [111, 295, 71, 217], [216, 309, 71, 203], [9, 322, 93, 190],
];

// Leaf-cluster card built from photo-scanned leaves: twigs + ~170 leaves radiating from the centre.
function photoLeafTexture(red) {
  const atlas = foliageMap('leaves')?.image;
  if (!atlas) return null;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = mulberry32(red ? 59 : 43);
  g.strokeStyle = 'rgba(64,48,32,0.95)';
  g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const a = rng() * Math.PI * 2;
    g.lineWidth = 2 + rng() * 3;
    g.beginPath();
    g.moveTo(S / 2, S / 2);
    g.quadraticCurveTo(S / 2 + Math.cos(a + 0.3) * S * 0.2, S / 2 + Math.sin(a + 0.3) * S * 0.2, S / 2 + Math.cos(a) * S * 0.4, S / 2 + Math.sin(a) * S * 0.4);
    g.stroke();
  }
  for (let i = 0; i < 300; i++) {
    const r = Math.sqrt(rng()) * S * 0.34;
    const a = rng() * Math.PI * 2;
    const [sx, sy, sw, sh] = LEAF_SPRITES[Math.floor(rng() * LEAF_SPRITES.length)];
    const len = 62 + rng() * 44; // leaf length in px
    const k = len / sh;
    g.save();
    g.translate(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
    g.rotate(a + Math.PI / 2 + (rng() - 0.5) * 1.2); // leaf tip points outward
    // colour variation per leaf: brightness / hue (red: autumn-red ornamental)
    const bri = 0.75 + rng() * 0.5;
    g.filter = red ? `hue-rotate(${-75 - rng() * 30}deg) saturate(1.8) brightness(${bri})` : `hue-rotate(${(rng() - 0.3) * 22}deg) saturate(${1 + rng() * 0.35}) brightness(${bri})`;
    g.drawImage(atlas, sx, sy, sw, sh, (-sw * k) / 2, -sh * k, sw * k, sh * k);
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// kind: false / 'leaf' (green broadleaf), true / 'needle' (conifer), 'red' (red-leaf ornamental)
function paintLeafTexture(kind = false) {
  const needles = kind === true || kind === 'needle';
  const red = kind === 'red';
  if (!needles) {
    const photo = photoLeafTexture(red);
    if (photo) return photo;
  }
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rng = mulberry32(needles ? 77 : red ? 53 : 41);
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
    const hue = needles ? 140 + rng() * 25 : red ? (rng() < 0.8 ? -8 + rng() * 26 : 28 + rng() * 10) : 78 + rng() * 40;
    const sat = needles ? 30 + rng() * 20 : red ? 62 + rng() * 25 : 38 + rng() * 30;
    const lig = needles ? 16 + rng() * 14 : red ? 26 + rng() * 22 : 20 + rng() * 22;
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
        col.copy(base).multiplyScalar(0.68 + 0.3 * outer + 0.25 * h + (rng() - 0.5) * 0.08);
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

// Palm frond texture: a curved central rib with long leaflets on both sides (alpha-tested card).
function paintFrondTexture() {
  const W = 512;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const rng = mulberry32(606);
  const mid = H / 2;
  // leaflets: angled strokes from the rib toward the tip, shorter near the base and the tip
  for (let i = 0; i < 70; i++) {
    const t = 0.04 + (i / 70) * 0.94;
    const x = t * W;
    const len = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (H * 0.46) * (0.8 + rng() * 0.25);
    for (const side of [-1, 1]) {
      const hue = 85 + rng() * 25;
      const lig = 22 + rng() * 14;
      g.strokeStyle = `hsl(${hue},${40 + rng() * 20}%,${lig}%)`;
      g.lineWidth = 4 + rng() * 2;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, mid);
      g.quadraticCurveTo(x + len * 0.45, mid + side * len * 0.55, x + len * 0.7, mid + side * len * (0.95 + rng() * 0.1));
      g.stroke();
    }
  }
  // rib
  g.strokeStyle = 'rgb(118,104,64)';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(0, mid);
  g.lineTo(W, mid);
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Palm: slender bent trunk with bark rings (vertex colours) + a crown of arched frond cards.
function palm(rng) {
  const h = 7.5 + rng() * 2.5;
  const bend = (rng() - 0.3) * 1.6;
  const trunk = new THREE.CylinderGeometry(0.15, 0.24, h, 7, 10, false).translate(0, h / 2, 0);
  const p = trunk.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = y / h;
    p.setX(i, p.getX(i) + bend * t * t);
    const ring = 0.78 + 0.22 * (Math.abs(((y / 0.34) % 1) - 0.5) * 2); // banded leaf scars
    const k = ring * (0.9 + 0.1 * t);
    col.set([k, k, k], i * 3);
  }
  trunk.setAttribute('color', new THREE.BufferAttribute(col, 3));
  trunk.computeVertexNormals();
  // crown base at the bent top
  const top = new THREE.Vector3(bend, h, 0);
  const geos = [];
  const n = 13;
  for (let i = 0; i < n; i++) {
    const lower = i >= 8;
    const len = (lower ? 3.0 : 3.5) * (0.85 + rng() * 0.3);
    const wid = 1.0;
    const g = new THREE.PlaneGeometry(len, wid, 5, 1).translate(len / 2, 0, 0);
    const gp = g.attributes.position;
    const lift = lower ? -0.15 : 0.35 + rng() * 0.25; // initial angle up
    const droop = lower ? 1.9 : 1.2 + rng() * 0.5;
    // arch: rises, then droops toward the tip; leaflets fold into a shallow V (card y -> world z)
    const uv = g.attributes.uv;
    for (let k = 0; k < gp.count; k++) {
      const side = (uv.getY(k) - 0.5) * wid;
      const x = gp.getX(k);
      const u = x / len;
      gp.setY(k, x * lift - droop * u * u * len * 0.45 - Math.abs(side) * 0.35);
      gp.setZ(k, side);
    }
    g.rotateY((i / n) * Math.PI * 2 * (lower ? 1 : 1) + (lower ? 0.25 : 0) + rng() * 0.35);
    g.translate(top.x, top.y - (lower ? 0.25 : 0), top.z);
    // normals: up + outward from the crown, soft like a real crown
    const nrm = g.attributes.normal;
    const cc = new Float32Array(gp.count * 3);
    for (let k = 0; k < gp.count; k++) {
      const dx = gp.getX(k) - top.x;
      const dz = gp.getZ(k) - top.z;
      const l = Math.hypot(dx, dz) || 1;
      nrm.setXYZ(k, (dx / l) * 0.6, 0.8, (dz / l) * 0.6);
      const shade = 0.75 + 0.35 * Math.min(1, l / 3) + (rng() - 0.5) * 0.06;
      cc.set([shade, shade, shade], k * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    geos.push(g);
  }
  return { trunk, leaves: mergeGeometries(geos), palm: true };
}

function redOrnamental(rng) {
  // compact, wide crown on a short trunk (red-leaf street ornamental)
  const h = 2.2 + rng() * 0.4;
  const blobs = [{ x: 0, y: h + 1.3, z: 0, rx: 2.1, ry: 1.2, rz: 2.1 }];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng();
    blobs.push({ x: Math.cos(a) * 1.5, y: h + 0.9 + rng() * 0.8, z: Math.sin(a) * 1.5, rx: 1.2, ry: 0.85, rz: 1.2 });
  }
  return { trunk: trunkGeometry(rng, h + 0.6, 0.17, 4), leaves: cardCanopy(blobs, 13, 1.35, rng, LEAF_GREEN), red: true };
}

function shrub(rng) {
  // low hedge for planter boxes (sits on the planter top, y = 0 at the soil)
  const blobs = [];
  for (let i = 0; i < 3; i++) blobs.push({ x: (i - 1) * 0.75, y: 0.35 + rng() * 0.1, z: 0, rx: 0.6, ry: 0.42, rz: 0.42 });
  return { trunk: null, leaves: cardCanopy(blobs, 10, 0.7, rng, LEAF_GREEN), shrub: true };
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
  // canvas textures: upload premultiplied so the mip-maps don't darken leaf edges (transparent texels
  // are black), then un-premultiply in the shader
  map.premultiplyAlpha = true;
  map.needsUpdate = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // un-premultiply, but never by a tiny alpha: at soft edges in small mips that blew colours up into
        // bright sparkles (flicker, amplified by bloom). Anything under the cutoff is discarded anyway.
        diffuseColor.rgb = min(diffuseColor.rgb / max(diffuseColor.a, 0.42), vec3(1.0));
        // sharpened alpha: a stable cut-out edge that doesn't crawl / flicker at a distance
        diffuseColor.a = clamp((diffuseColor.a - 0.42) / max(fwidth(diffuseColor.a), 1e-4) + 0.5, 0.0, 1.0);`,
      )
      // cards are double-sided but their normals are hand-made (radiating from the crown): don't flip
      // them on back faces, or every card seen from behind turns dark
      .replace('#include <normal_fragment_begin>', '#undef DOUBLE_SIDED\n#include <normal_fragment_begin>');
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
    // indices: 0,1 broadleaf, 2 tall oval, 3 conifer, 4 street tree, 5/6 palms, 7 red ornamental, 8 shrub
    this.variants = [broadleaf(rng), broadleaf(rng), tallOval(rng), conifer(rng), streetTree(rng), palm(rng), palm(rng), redOrnamental(rng), shrub(rng)];
    // photo bark (tiling) when available, flat colour otherwise
    const bark = (name, rx, ry) => {
      const m = foliageMap(`${name}_color`);
      const n = foliageMap(`${name}_normal`);
      if (!m) return {};
      const rep = (t) => {
        const c = t.clone();
        c.repeat.set(rx, ry);
        c.needsUpdate = true;
        return c;
      };
      return { map: rep(m), ...(n ? { normalMap: rep(n), normalScale: new THREE.Vector2(1.2, 1.2) } : {}) };
    };
    const b1 = bark('bark', 2, 3);
    this.barkMat = new THREE.MeshStandardMaterial({ color: b1.map ? 0xb8a898 : 0x5a4636, roughness: 0.95, ...b1 });
    const b2 = bark('palm_bark', 1, 6);
    this.palmBarkMat = new THREE.MeshStandardMaterial({ color: b2.map ? 0xffffff : 0x7d6e5c, roughness: 0.9, vertexColors: !b2.map, ...b2 });
    this.leafMat = foliageMaterial(this.uniforms, paintLeafTexture(false));
    this.needleMat = foliageMaterial(this.uniforms, paintLeafTexture(true));
    this.needleMat.customProgramCacheKey = () => 'streetline-foliage-cards'; // same program
    this.redMat = foliageMaterial(this.uniforms, paintLeafTexture('red'));
    this.frondMat = foliageMaterial(this.uniforms, paintFrondTexture());
    this.frondMat.alphaTest = 0.3;
    this.variants[3].mat = this.needleMat;
    for (const v of this.variants) {
      if (v.palm) {
        v.mat = this.frondMat;
        v.barkMat = this.palmBarkMat;
      }
      if (v.red) v.mat = this.redMat;
    }
    this.castShadow = true;
    this.meshes = [];
  }

  setNight() {}

  setShadows(on) {
    for (const m of this.meshes) m.castShadow = on && !m.userData.noShadow;
  }

  // list: [{ x, y, z, s, rot, variant, tint }]
  build(list) {
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    this.variants.forEach((v, vi) => {
      const items = list.filter((t) => t.variant === vi);
      if (!items.length) return;
      const trunks = v.trunk ? new THREE.InstancedMesh(v.trunk, v.barkMat || this.barkMat, items.length) : null;
      const leaves = new THREE.InstancedMesh(v.leaves, v.mat || this.leafMat, items.length);
      items.forEach((t, k) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.s);
        dummy.updateMatrix();
        trunks?.setMatrixAt(k, dummy.matrix);
        leaves.setMatrixAt(k, dummy.matrix);
        // natural variation: slightly yellower / bluer / darker greens (red / palm textures: near-neutral tint)
        if (v.red || v.palm) leaves.setColorAt(k, c.setHSL(0.08 + t.tint * 0.05, 0.12, 0.85 + t.tint * 0.2));
        else leaves.setColorAt(k, c.setHSL(0.17 + t.tint * 0.07, 0.18, 0.85 + t.tint * 0.22));
      });
      leaves.castShadow = !v.shrub;
      leaves.userData.noShadow = !!v.shrub;
      leaves.receiveShadow = true;
      leaves.computeBoundingSphere();
      this.meshes.push(leaves);
      this.group.add(leaves);
      if (trunks) {
        trunks.castShadow = true;
        trunks.computeBoundingSphere();
        this.meshes.push(trunks);
        this.group.add(trunks);
      }
    });
  }

  update(dt) {
    this.uniforms.uTime.value += dt;
  }
}
