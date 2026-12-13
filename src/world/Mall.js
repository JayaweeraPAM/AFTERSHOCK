import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from '../utils/constants.js';
import { mulberry32 } from '../utils/math.js';
import { pbrMaps } from './TextureLibrary.js';

// Walk-in shopping mall (one city block): three levels around a skylit atrium, galleries with glass
// balustrades, lit shop bays with neon name signs, escalators (pitched ramp colliders) and two entrances.
// Geometry is merged per material (about a dozen draw calls, only near the camera). Shop names and the
// mall name are invented for this game.

const SHOP_NAMES = [
  'MARLOW', 'KITE & CO', 'BRIGHTLINE', 'SUNDAE', 'NOVA TECH', 'TIDEPOOL', 'AMBER', 'COPPERLEAF',
  'MINT', 'ATLAS BOOKS', 'ROAM', 'BLOOM', 'HALO', 'ZEST', 'POLAR', 'DRIFT',
  'SAGE', 'MAPLE', 'RIVET', 'CITRUS', 'OPAL', 'INDIGO', 'VELO', 'PEBBLE',
];
const MALL_NAME = 'MERIDIAN';
const NEON = ['#ff4fb8', '#3ee8ff', '#b77cff', '#ffb347', '#5dff9a', '#ff5a6e', '#ffe066', '#7aa2ff'];

const L = [0.25, 6.25, 11.25]; // floor levels (top of slab)
const ROOF = 16.25;
const SLAB = 0.4;
const WALL = 0.5;
const SHOP_DEPTH = 6.5;
const BAY = 8;

// UVs from world position (metres / scale), per face orientation: texture density independent of box size
function worldUV(geo, scale) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const [u, v] = ay > 0.5 ? [p.getX(i), p.getZ(i)] : ax > 0.5 ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function signAtlas(names) {
  const C = 4;
  const R = Math.ceil(names.length / C);
  const W = 256;
  const H = 96;
  const c = document.createElement('canvas');
  c.width = C * W;
  c.height = R * H;
  const g = c.getContext('2d');
  g.fillStyle = '#0c0d12';
  g.fillRect(0, 0, c.width, c.height);
  names.forEach((t, k) => {
    const x = (k % C) * W;
    const y = Math.floor(k / C) * H;
    const col = NEON[k % NEON.length];
    g.font = `bold ${t.length > 9 ? 34 : 44}px "Segoe UI", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = col;
    g.shadowBlur = 14;
    g.fillStyle = col;
    g.fillText(t, x + W / 2, y + H / 2 + 2);
    g.shadowBlur = 0;
    g.fillStyle = '#ffffff';
    g.globalAlpha = 0.55;
    g.fillText(t, x + W / 2, y + H / 2 + 2);
    g.globalAlpha = 1;
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, cell: (k) => [(k % C) / C, 1 - (Math.floor(k / C) + 1) / R, 1 / C, 1 / R] };
}

function bigSign(text) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.font = 'bold 150px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = '#7fe8ff';
  g.shadowBlur = 24;
  g.fillStyle = '#e9fbff';
  g.fillText(text, 512, 104);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function stepTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#3a3d42';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#8d9096';
  for (let y = 0; y < 64; y += 8) g.fillRect(0, y, 64, 3);
  g.fillStyle = '#d7b13a';
  g.fillRect(0, 0, 4, 64);
  g.fillRect(60, 0, 4, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export class Mall {
  constructor(group, city, physics, block) {
    this.group = new THREE.Group();
    this.group.name = 'mall';
    group.add(this.group);
    const rng = mulberry32(5555);
    const b = block;
    const X0 = b.x0 + 6;
    const X1 = b.x1 - 10; // east: main entrance + plaza toward the avenue
    const Z0 = b.z0 + 9; // south: second entrance
    const Z1 = b.z1 - 6;
    const cx = (X0 + X1) / 2;
    const cz = (Z0 + Z1) / 2;
    const AX0 = cx - 9;
    const AX1 = cx + 9;
    const AZ0 = cz - 15;
    const AZ1 = cz + 15;
    Object.assign(this, { X0, X1, Z0, Z1, cx, cz, AX0, AX1, AZ0, AZ1 });

    const parts = { floor: [], wall: [], shell: [], metal: [], glass: [], light: [], shop: [], sign: [], step: [], skylight: [] };
    const solid = (list, x0, y0, z0, x1, y1, z1, collide = true) => {
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      list.push(g.toNonIndexed());
      if (collide) physics.addStaticBox((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2);
    };

    // ---- floors / slabs / roof ----
    // slab = marble walking surface on top + light plaster ceiling underneath (one collider)
    const slab = (x0, z0, x1, z1, y) => {
      solid(parts.floor, x0, y - 0.06, z0, x1, y, z1, false);
      solid(parts.wall, x0, y - SLAB, z0, x1, y - 0.06, z1, false);
      physics.addStaticBox((x0 + x1) / 2, y - SLAB / 2, (z0 + z1) / 2, (x1 - x0) / 2, SLAB / 2, (z1 - z0) / 2);
    };
    solid(parts.floor, X0, 0.05, Z0, X1, L[0], Z1);
    for (const y of [L[1], L[2]]) {
      slab(X0, Z0, AX0, Z1, y);
      slab(AX1, Z0, X1, Z1, y);
      slab(AX0, Z0, AX1, AZ0, y);
      slab(AX0, AZ1, AX1, Z1, y);
    }
    solid(parts.wall, X0, ROOF, Z0, AX0, ROOF + 0.5, Z1);
    solid(parts.wall, AX1, ROOF, Z0, X1, ROOF + 0.5, Z1);
    solid(parts.wall, AX0, ROOF, Z0, AX1, ROOF + 0.5, AZ0);
    solid(parts.wall, AX0, ROOF, AZ1, AX1, ROOF + 0.5, Z1);
    // skylight: glass + a frame grid over the atrium (glass casts no shadow: a sunlit atrium floor)
    solid(parts.skylight, AX0, ROOF + 0.2, AZ0, AX1, ROOF + 0.3, AZ1);
    for (let x = AX0 + 3; x < AX1 - 1; x += 3) solid(parts.metal, x - 0.08, ROOF + 0.1, AZ0, x + 0.08, ROOF + 0.45, AZ1, false);
    for (let z = AZ0 + 3; z < AZ1 - 1; z += 3) solid(parts.metal, AX0, ROOF + 0.1, z - 0.08, AX1, ROOF + 0.45, z + 0.08, false);

    // ---- outer walls (doors: east main entrance 8 m, south entrance 6 m) ----
    const top = ROOF + 1.2; // parapet
    const door = 4.6;
    solid(parts.wall, X0 - WALL, 0, Z0 - WALL, X0, top, Z1 + WALL); // west
    solid(parts.wall, X0, 0, Z1, X1, top, Z1 + WALL); // north
    solid(parts.wall, X0, 0, Z0 - WALL, cx - 3, top, Z0); // south, either side of the door
    solid(parts.wall, cx + 3, 0, Z0 - WALL, X1, top, Z0);
    solid(parts.wall, cx - 3, door, Z0 - WALL, cx + 3, top, Z0);
    // east facade: solid ends + a full-height glass curtain wall with the main doors
    solid(parts.wall, X1, 0, Z0 - WALL, X1 + WALL, top, cz - 11);
    solid(parts.wall, X1, 0, cz + 11, X1 + WALL, top, Z1 + WALL);
    solid(parts.glass, X1 + 0.1, door, cz - 11, X1 + 0.3, top - 1.2, cz + 11);
    solid(parts.glass, X1 + 0.1, 0.25, cz - 11, X1 + 0.3, door, cz - 4);
    solid(parts.glass, X1 + 0.1, 0.25, cz + 4, X1 + 0.3, door, cz + 11);
    solid(parts.metal, X1 + 0.05, door - 0.3, cz - 11, X1 + 0.35, door, cz + 11, false);
    for (let z = cz - 11; z <= cz + 11.01; z += 2.75) solid(parts.metal, X1 + 0.05, 0.25, z - 0.08, X1 + 0.4, top - 1.2, z + 0.08, false);
    for (const y of [L[1], L[2]]) solid(parts.metal, X1 + 0.05, y - 0.5, cz - 11, X1 + 0.4, y, cz + 11, false);
    // entrance canopy
    solid(parts.metal, X1 + 0.3, door + 0.1, cz - 6, X1 + 4.5, door + 0.5, cz + 6, false);
    solid(parts.light, X1 + 4.3, door + 0.02, cz - 5.8, X1 + 4.45, door + 0.1, cz + 5.8, false);
    // exterior cladding: dark vertical fins on the solid facades
    for (let z = Z0 + 2; z < Z1 - 1; z += 2.4) solid(parts.shell, X0 - WALL - 0.35, 1, z - 0.12, X0 - WALL, top - 0.4, z + 0.12, false);
    for (let x = X0 + 2; x < X1 - 1; x += 2.4) {
      solid(parts.shell, x - 0.12, 1, Z1 + WALL, x + 0.12, top - 0.4, Z1 + WALL + 0.35, false);
      if (Math.abs(x - cx) > 4) solid(parts.shell, x - 0.12, door + 0.5, Z0 - WALL - 0.35, x + 0.12, top - 0.4, Z0 - WALL, false);
    }
    // the big name sign over the main entrance
    {
      const sg = new THREE.PlaneGeometry(18, 3.4).rotateY(Math.PI / 2).translate(X1 + 0.6, ROOF - 2.2, cz);
      this.nameSign = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: bigSign(MALL_NAME), transparent: true, depthWrite: false, color: new THREE.Color(1.6, 1.6, 1.6) }));
      this.nameSign.renderOrder = 5;
      this.group.add(this.nameSign);
    }

    // ---- shop bays along the outer walls on every level ----
    const atlas = signAtlas(SHOP_NAMES);
    let shopIdx = Math.floor(rng() * SHOP_NAMES.length);
    const shopColors = [0xffd9a8, 0xbfe8ff, 0xffc2e6, 0xd8ffd0, 0xfff1b8, 0xd9ccff];
    const addShops = (axis, fixed, from, to, inward, y0, y1) => {
      // axis: shops line a wall running along `axis`; `fixed` = wall plane coordinate; inward = +1 / -1
      const n = Math.floor((to - from) / BAY);
      const pad = (to - from - n * BAY) / 2;
      for (let k = 0; k <= n; k++) {
        const a = from + pad + k * BAY;
        // partition walls between bays (and at both ends)
        const d0 = fixed;
        const d1 = fixed + inward * SHOP_DEPTH;
        const [p0, p1] = [Math.min(d0, d1), Math.max(d0, d1)];
        if (axis === 'x') solid(parts.wall, a - 0.12, y0, p0, a + 0.12, y1, p1);
        else solid(parts.wall, p0, y0, a - 0.12, p1, y1, a + 0.12);
        if (k === n) break;
        const mid = a + BAY / 2;
        // lit display back wall (unlit material: reads as a bright shop interior)
        const backD = fixed + inward * 0.05;
        const col = new THREE.Color(shopColors[(shopIdx + k) % shopColors.length]);
        const panel = axis === 'x'
          ? new THREE.BoxGeometry(BAY - 0.8, y1 - y0 - 1.2, 0.08).translate(mid, (y0 + y1) / 2 - 0.2, backD)
          : new THREE.BoxGeometry(0.08, y1 - y0 - 1.2, BAY - 0.8).translate(backD, (y0 + y1) / 2 - 0.2, mid);
        const pg = panel.toNonIndexed();
        const cc = new Float32Array(pg.attributes.position.count * 3);
        for (let i = 0; i < cc.length; i += 3) cc.set([col.r, col.g, col.b], i);
        pg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
        parts.shop.push(pg);
        // shop ceiling light
        const ld = fixed + inward * (SHOP_DEPTH / 2);
        if (axis === 'x') solid(parts.light, mid - 2.5, y1 - 0.06, ld - 0.6, mid + 2.5, y1, ld + 0.6, false);
        else solid(parts.light, ld - 0.6, y1 - 0.06, mid - 2.5, ld + 0.6, y1, mid + 2.5, false);
        // neon name sign over the shop front (facing the corridor)
        const front = fixed + inward * (SHOP_DEPTH + 0.06);
        const [u0, v0, du, dv] = atlas.cell(shopIdx % SHOP_NAMES.length);
        shopIdx++;
        const sg = new THREE.PlaneGeometry(BAY - 3, (BAY - 3) * 0.375);
        const uv = sg.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
        // plane faces +z; turn it to face the corridor (-inward along the wall normal)
        if (axis === 'x') sg.rotateY(inward > 0 ? 0 : Math.PI);
        else sg.rotateY(inward > 0 ? Math.PI / 2 : -Math.PI / 2);
        const sy = y1 - 1.05;
        if (axis === 'x') sg.translate(mid, sy, front);
        else sg.translate(front, sy, mid);
        parts.sign.push(sg.toNonIndexed());
        // fascia band above the shop opening
        const fd0 = fixed + inward * SHOP_DEPTH;
        if (axis === 'x') solid(parts.metal, a, y1 - 2.1, Math.min(fd0, fd0 + inward * 0.05), a + BAY, y1, Math.max(fd0, fd0 + inward * 0.05), false);
        else solid(parts.metal, Math.min(fd0, fd0 + inward * 0.05), y1 - 2.1, a, Math.max(fd0, fd0 + inward * 0.05), y1, a + BAY, false);
      }
    };
    for (let lv = 0; lv < 3; lv++) {
      const y0 = L[lv];
      const y1 = lv < 2 ? L[lv + 1] - SLAB : ROOF;
      addShops('z', X0, Z0 + 0.5, Z1 - 0.5, 1, y0, y1); // west wall
      addShops('x', Z1, X0 + SHOP_DEPTH + 0.5, X1 - SHOP_DEPTH - 0.5, -1, y0, y1); // north wall (corners: west / east shops)
      if (lv > 0) addShops('z', X1, Z0 + 0.5, Z1 - 0.5, -1, y0, y1); // east (upper levels)
      // south wall: either side of the entrance on the ground floor
      if (lv === 0) {
        addShops('x', Z0, X0 + SHOP_DEPTH + 0.5, cx - 3.5, 1, y0, y1);
        addShops('x', Z0, cx + 3.5, X1 - SHOP_DEPTH - 1, 1, y0, y1);
      } else addShops('x', Z0, X0 + SHOP_DEPTH + 0.5, X1 - SHOP_DEPTH - 0.5, 1, y0, y1);
    }

    // ---- corridor ceiling lights (under each slab, around the atrium) ----
    for (const y of [L[1] - SLAB, L[2] - SLAB, ROOF]) {
      for (let z = Z0 + 4; z < Z1 - 3; z += 6) {
        solid(parts.light, AX0 - 4.5, y - 0.05, z - 0.4, AX0 - 2.5, y, z + 0.4, false);
        solid(parts.light, AX1 + 2.5, y - 0.05, z - 0.4, AX1 + 4.5, y, z + 0.4, false);
      }
    }

    // ---- escalators (pitched ramp colliders) + glass balustrades with gaps where they arrive ----
    this.escalators = [];
    const ramp = (x0, y0, z0, x1, y1, z1, dir = 1, w = 1.25) => {
      const run = Math.hypot(x1 - x0, z1 - z0);
      const rise = y1 - y0;
      const len = Math.hypot(run, rise);
      const yaw = Math.atan2(x1 - x0, z1 - z0);
      const pitch = -Math.atan2(rise, run);
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      const mz = (z0 + z1) / 2;
      const up = new THREE.Vector3(0, 1, 0).applyMatrix4(m);
      const c = new THREE.Vector3(mx, my, mz).addScaledVector(up, -0.15);
      const tread = new THREE.BoxGeometry(w, 0.3, len).applyMatrix4(m).translate(c.x, c.y, c.z);
      parts.step.push(tread.toNonIndexed());
      // side panels (glass) + handrails (dark)
      const right = new THREE.Vector3(1, 0, 0).applyMatrix4(m);
      for (const s of [-1, 1]) {
        const off = right.clone().multiplyScalar(s * (w / 2 + 0.06));
        const pnl = new THREE.BoxGeometry(0.06, 1.0, len).applyMatrix4(m);
        const pc = c.clone().add(off).addScaledVector(up, 0.65);
        parts.glass.push(pnl.translate(pc.x, pc.y, pc.z).toNonIndexed());
        const rail = new THREE.BoxGeometry(0.12, 0.08, len).applyMatrix4(m);
        const rc = c.clone().add(off).addScaledVector(up, 1.17);
        parts.metal.push(rail.translate(rc.x, rc.y, rc.z).toNonIndexed());
        const skirt = new THREE.BoxGeometry(0.1, 0.5, len).applyMatrix4(m);
        const kc = c.clone().add(off).addScaledVector(up, -0.15);
        parts.metal.push(skirt.translate(kc.x, kc.y, kc.z).toNonIndexed());
      }
      physics.addStaticBox(c.x, c.y, c.z, w / 2, 0.15, len / 2, yaw, true, pitch);
      this.escalators.push({ x0, y0, z0, x1, y1, z1, dir });
    };
    const run1 = (L[1] - L[0]) / Math.tan((20 * Math.PI) / 180);
    // ground -> level 1: two parallel escalators rising toward -z onto the south gallery
    ramp(AX0 + 1.0, L[0], AZ0 + run1, AX0 + 1.0, L[1], AZ0, 1);
    ramp(AX0 + 2.6, L[0], AZ0 + run1, AX0 + 2.6, L[1], AZ0, -1);
    // level 1 -> level 2: across the void from the west gallery to the east gallery
    const ez = cz + 8;
    ramp(AX0, L[1], ez - 0.8, AX1, L[2], ez - 0.8, 1);
    ramp(AX0, L[1], ez + 0.8, AX1, L[2], ez + 0.8, -1);
    // balustrades around the atrium on levels 1 and 2 (gaps at the escalator landings)
    const rail = (y, x0, z0, x1, z1) => {
      const h = 1.1;
      const ax = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      solid(parts.glass, ax ? x0 : x0 - 0.04, y, ax ? z0 - 0.04 : z0, ax ? x1 : x0 + 0.04, y + h, ax ? z0 + 0.04 : z1);
      solid(parts.metal, ax ? x0 : x0 - 0.07, y + h, ax ? z0 - 0.07 : z0, ax ? x1 : x0 + 0.07, y + h + 0.06, ax ? z0 + 0.07 : z1, false);
    };
    for (const lv of [1, 2]) {
      const y = L[lv];
      // south edge (gap for the escalators from the ground floor on level 1)
      if (lv === 1) rail(y, AX0 + 3.6, AZ0, AX1, AZ0);
      else rail(y, AX0, AZ0, AX1, AZ0);
      rail(y, AX0, AZ1, AX1, AZ1); // north edge
      // west edge (gap for the level-1 -> 2 escalators on level 1), east edge (gap on level 2)
      if (lv === 1) {
        rail(y, AX0, AZ0, AX0, ez - 1.8);
        rail(y, AX0, ez + 1.8, AX0, AZ1);
        rail(y, AX1, AZ0, AX1, AZ1);
      } else {
        rail(y, AX0, AZ0, AX0, AZ1);
        rail(y, AX1, AZ0, AX1, ez - 1.8);
        rail(y, AX1, ez + 1.8, AX1, AZ1);
      }
    }
    // atrium centrepiece: a low planter ring with a palm (the city's tree system draws the palm)
    solid(parts.wall, cx + 1.5, L[0], cz - 9, cx + 6.5, L[0] + 0.6, cz - 4);
    this.palmSpot = { x: cx + 4, y: L[0] + 0.6, z: cz - 6.5 };

    // ---- materials + merged meshes ----
    const aniso = city.anisotropy;
    const marble = pbrMaps('floor_tiles_02', 1, aniso, { ao: false });
    const concrete = pbrMaps('concrete_wall_008', 1, aniso, { ao: false });
    this.stepTex = stepTexture();
    this.stepTex.repeat.set(1, 4);
    const mats = {
      floor: new THREE.MeshStandardMaterial({ color: 0xf4f1ec, roughness: marble ? 1 : 0.25, envMapIntensity: 0.6, ...(marble || {}) }),
      wall: new THREE.MeshStandardMaterial({ color: 0xece8e1, roughness: 0.85, ...(concrete || {}) }),
      shell: new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.45, metalness: 0.6 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.35, metalness: 0.7 }),
      glass: new THREE.MeshStandardMaterial({ color: 0xa8dcff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.22, depthWrite: false }),
      skylight: new THREE.MeshStandardMaterial({ color: 0xcfeaff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.18, depthWrite: false }),
      light: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.05, 1.8) }),
      shop: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.95, 0.95), vertexColors: true }),
      sign: new THREE.MeshBasicMaterial({ map: atlas.tex, color: new THREE.Color(1.5, 1.5, 1.5) }),
      step: new THREE.MeshStandardMaterial({ map: this.stepTex, roughness: 0.5, metalness: 0.5 }),
    };
    this.meshes = [];
    for (const [k, list] of Object.entries(parts)) {
      if (!list.length) continue;
      let geo = mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
        // align attribute sets (some parts carry vertex colours)
        if (k !== 'shop') g.deleteAttribute('color');
        return g;
      }));
      if (k === 'floor' || k === 'wall') geo = worldUV(geo, k === 'floor' ? 2.5 : 3.5);
      const mesh = new THREE.Mesh(geo, mats[k]);
      const transparent = k === 'glass' || k === 'skylight';
      mesh.castShadow = !transparent && k !== 'light' && k !== 'sign' && k !== 'shop';
      mesh.receiveShadow = !transparent;
      if (transparent) mesh.renderOrder = 3;
      mesh.name = `mall-${k}`;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
    this.aoRect = { x: (X0 + X1) / 2, z: (Z0 + Z1) / 2, w: X1 - X0 + 1, d: Z1 - Z0 + 1, y: CITY.curbHeight + 0.04 };
    // photo / bench pose: inside by the main entrance, looking across the atrium at the escalators
    this.benchPose = { name: 'mall', cam: [X1 - 3, 1.7, cz - 7], look: [AX0, 5.5, cz + 2], hour: 14, rain: 0, player: [X1 - 4, L[0] + 0.3, cz - 6] };
  }

  // inside the shell (any level)
  contains(p, margin = 0) {
    return p.x > this.X0 - margin && p.x < this.X1 + margin && p.z > this.Z0 - margin && p.z < this.Z1 + margin && p.y < ROOF + 0.5;
  }

  update(dt) {
    this.stepTex.offset.y -= dt * 0.9; // escalator treads move
  }

  // Escalators carry a player who stands on them (up or down); walking on them is free.
  // Called before the physics step. (Player contacts are frictionless, so without this you'd slide down.)
  conveyor(player) {
    if (!player.grounded || player.vehicle || player.dead) return;
    const b = player.body.position;
    if (!this.contains(b)) return;
    for (const e of this.escalators) {
      const dx = e.x1 - e.x0;
      const dz = e.z1 - e.z0;
      const len = Math.hypot(dx, dz);
      const ux = dx / len;
      const uz = dz / len;
      const rx = b.x - e.x0;
      const rz = b.z - e.z0;
      const t = (rx * ux + rz * uz) / len;
      if (t < 0 || t > 1 || Math.abs(rx * uz - rz * ux) > 0.75) continue;
      if (Math.abs(b.y - (e.y0 + t * (e.y1 - e.y0))) > 0.8) continue;
      if (player._move && player._move.lengthSq() > 0.01) return; // walking: no conveyor
      const v = player.body.velocity;
      v.x = ux * 0.9 * e.dir;
      v.z = uz * 0.9 * e.dir;
      return;
    }
  }
}
