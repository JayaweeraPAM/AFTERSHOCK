import * as THREE from 'three';
import { CITY } from '../utils/constants.js';
import { mulberry32, randRange, pick } from '../utils/math.js';
import { createBuildingMaterial, FACADE_MARGIN } from './buildingMaterial.js';
import { textureSet } from './TextureLibrary.js';
import { buildFacades } from './Facades.js';
import { planFlyovers, flyoverClearance, Flyovers } from './Flyovers.js';
import { Skyways } from './Skyways.js';
import { Mall } from './Mall.js';
import { chunkGroup } from './InstanceChunks.js';
import { createTextures, withRepeat } from './Textures.js';
import { foliageMap, pbrMaps } from './TextureLibrary.js';
import { Trees } from './Trees.js';
import { makeWet } from './WetSurface.js';
import { createHazeMaterial } from './Haze.js';
import { BEACH } from './Beach.js';
import { NeonSigns, buildNeonStrips } from './Neon.js';
import { Billboards } from './Billboards.js';
import { buildLandmarks } from './Landmarks.js';
import { buildStreetProps, buildRooftopMasts } from './StreetProps.js';
import { buildContactShadows } from './ContactShadows.js';

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();
const LAMP_LIGHTS_MAX = 6;
const LAMP_LIGHT_INTENSITY = 90; // candela-ish (physically based lights, decay 2)

// darker, richer palette: charcoal / graphite metal, warm stone and cream, terracotta, bronze
const BUILDING_COLORS = [
  0x3c4046, 0x5a5e64, 0x8e9196, 0xcfc6b6, 0xded6c8, 0x9c5d40, 0x6f5a47, 0x2f3338, 0xb8ad9b, 0x7a736b,
];
const GLASS_COLORS = [0x34414d, 0x3e5160, 0x5d6b72, 0x4b463f];
const PODIUM_COLORS = [0x2f3338, 0x45403a, 0xcfc6b6, 0x9c5d40, 0x5a5e64, 0xb8ad9b];
const HOSPITAL_BLOCK = [3, 6];
// avenues (road-centre indices) lined with palms; road 5 crosses the city centre (spawn)
const PALM_AVENUES = new Set([2, 5, 8]);
const POLICE_BLOCK = [6, 3];
const MALL_BLOCK = [4, 5]; // walk-in mall, across the avenue from the spawn

// Procedurally generated grid city. Also exposes layout data for AI / minimap.
export class City {
  constructor(scene, physics, seed = 1337, anisotropy = 8, reflection = null) {
    this.scene = scene;
    this.physics = physics;
    this.reflection = reflection;
    this.rng = mulberry32(seed);
    this.anisotropy = anisotropy;
    this.tex = createTextures(anisotropy);
    this.group = new THREE.Group();
    this.group.name = 'city';
    scene.add(this.group);

    this.roadCenters = [];
    for (let i = 0; i <= CITY.blocks; i++) {
      this.roadCenters.push(CITY.origin + i * CITY.cell + CITY.roadWidth / 2);
    }
    this.blocks = [];
    this.buildings = [];
    this.lampHeads = [];
    this.benchPoses = {};
    // elevated highways are planned first so buildings under the connector ramp can be kept low
    this.flyRoutes = planFlyovers(this.roadCenters);

    this.buildingMaterial = createBuildingMaterial(textureSet('concrete_wall_008'));
    this.lampMaterial = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffd9a0, emissiveIntensity: 0 });
    this.poolMaterial = new THREE.MeshBasicMaterial({
      color: 0xffcf8a,
      map: makeRadialTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this._layout();
    this._buildGround();
    this._buildBlocks();
    if (this.mallBlock) {
      this.mall = new Mall(this.group, this, physics, this.mallBlock);
      this.benchPoses.mall = this.mall.benchPose;
    }
    this._buildBuildings();
    this._buildRoofDetails();
    this._buildRoadMarkings();
    this._buildStreetLights();
    this._buildParks();
    this._buildHospitalDecor();
    this._buildPoliceDecor();
    this._buildBounds();

    // neon city dressing
    this.neonSigns = new NeonSigns(this.group, this);
    this.billboards = new Billboards(this.group, this);
    this.neonStrips = buildNeonStrips(this.group, this);
    this.landmarks = buildLandmarks(this.group, this, physics);
    this.streetProps = buildStreetProps(this.group, this, physics);
    this.masts = buildRooftopMasts(this.group, this);
    this.facades = buildFacades(this.group, this);
    this.flyovers = new Flyovers(this.group, this, physics, this.flyRoutes);
    this.benchPoses.flyover = this.flyovers.benchPose;
    this.skyways = new Skyways(this.group, this, physics);
    // soft AO strips along the foot of every building (plus anything that registered `aoRects`)
    const lotY = CITY.curbHeight + 0.04;
    this.aoRects = this.aoRects || [];
    // (towers rising out of a podium get theirs on the podium roof)
    for (const b of this.buildings) this.aoRects.push({ x: b.x, z: b.z, w: b.w, d: b.d, y: b.signBase ?? lotY });
    // (no square contact-shadow decals under the round flyover / monorail columns: they read as dark rectangles)
    if (this.mall) this.aoRects.push(this.mall.aoRect);
    this.contactShadows = buildContactShadows(this.group, this.aoRects);
    // split the heavy city-wide instanced meshes into ~260 m chunks: per-chunk frustum culling (main + shadow)
    const replaced = chunkGroup(this.group, { cell: 260, minTris: 15000 });
    if (this.trees) this.trees.meshes = this.trees.meshes.flatMap((m) => replaced.get(m) || [m]);
    const bm = replaced.get(this.buildingMesh);
    if (bm) this.buildingMesh = bm[0];
    this.buildingMeshes = bm || [this.buildingMesh];
    // layer 2: small props, facade details and trees: drawn by the main camera (and they cast shadows) but
    // skipped by the wet-road reflection pass and the glass reflection probe (barely visible there)
    const trees = new Set(this.trees?.meshes || []);
    this.group.traverse((o) => {
      if (o.userData.detailShadow || trees.has(o)) o.layers.set(2);
    });
  }

  // Low quality: small props / facade details stop casting sun shadows (the shadow pass is vertex bound there)
  setDetailShadows(on) {
    this.group.traverse((o) => {
      if (o.userData.detailShadow) o.castShadow = on;
    });
  }

  blockAt_(x, z) {
    return this.blockAt(Math.floor((x - CITY.origin) / CITY.cell), Math.floor((z - CITY.origin) / CITY.cell));
  }

  blockBounds(i, j) {
    const x0 = CITY.origin + i * CITY.cell + CITY.roadWidth;
    const z0 = CITY.origin + j * CITY.cell + CITY.roadWidth;
    return { x0, z0, x1: x0 + CITY.blockSize, z1: z0 + CITY.blockSize };
  }

  // True if (x,z) is on the road surface (not sidewalk/block).
  isOnRoad(x, z) {
    const lx = (((x - CITY.origin) % CITY.cell) + CITY.cell) % CITY.cell;
    const lz = (((z - CITY.origin) % CITY.cell) + CITY.cell) % CITY.cell;
    return lx < CITY.roadWidth || lz < CITY.roadWidth;
  }

  // Night factor 0..1 drives emissive lamps and windows.
  setNight(n, rain = 0) {
    this.buildingMaterial.userData.uniforms.uNight.value = n;
    this.lampMaterial.emissiveIntensity = n * 1.5;
    // lamp light pools (decals): the real lamp lights near the camera do most of the work now
    this.poolMaterial.opacity = n * (0.35 - 0.15 * rain);
    this._rain = rain;
    this.hazeMaterial.uniforms.uOpacity.value = n * (0.05 + 0.12 * rain);
    this.neonStrips.setNight(n);
    this.landmarks.setNight(n);
    this.facades?.setNight(n);
    this.trees?.setNight(n);
    this._night = n;
  }

  // Real street-lamp light: a small, fixed pool of point lights follows the lamps nearest the camera, so
  // characters, cars and the tank are actually lit at night (the ground pools alone light nothing).
  // count: per quality (light count changes recompile shaders, so it only changes with the quality setting).
  initLampLights(scene, count) {
    this.lampLights = [];
    for (let i = 0; i < LAMP_LIGHTS_MAX; i++) {
      const l = new THREE.PointLight(0xffd2a0, 0, 20, 2);
      l.visible = false;
      l.userData.lamp = null;
      scene.add(l);
      this.lampLights.push(l);
    }
    this._lampCut = 40;
    this._lampTimer = 0;
    this.setLampLightCount(count);
  }

  setLampLightCount(count) {
    this.lampLightCount = Math.min(count, LAMP_LIGHTS_MAX);
    this.lampLights?.forEach((l, i) => (l.visible = i < this.lampLightCount && this._night > 0.02));
    this._lampTimer = 0;
  }

  updateLampLights(dt, camPos) {
    const lights = this.lampLights;
    if (!lights) return;
    const n = this._night || 0;
    const on = n > 0.02;
    const count = this.lampLightCount;
    for (let i = 0; i < count; i++) if (lights[i].visible !== on) lights[i].visible = on;
    if (!on) return;
    // re-pick the nearest lamps a few times a second
    this._lampTimer -= dt;
    if (this._lampTimer <= 0) {
      this._lampTimer = 0.25;
      const near = [];
      for (const p of this.lampHeads) {
        const d = Math.abs(p.x - camPos.x) + Math.abs(p.z - camPos.z);
        if (d < 90) near.push([p.distanceToSquared(camPos), p]);
      }
      near.sort((a, b) => a[0] - b[0]);
      // fade radius: distance of the first lamp that did not get a light (no popping at the edge)
      this._lampCut = near[count] ? Math.sqrt(near[count][0]) : 60;
      for (let i = 0; i < count; i++) {
        const p = near[i]?.[1] || null;
        lights[i].userData.lamp = p;
        if (p) lights[i].position.set(p.x, p.y - 0.45, p.z);
      }
    }
    const base = LAMP_LIGHT_INTENSITY * n * (1 - 0.3 * (this._rain || 0));
    const cut = this._lampCut;
    for (let i = 0; i < count; i++) {
      const l = lights[i];
      const p = l.userData.lamp;
      if (!p) {
        l.intensity = 0;
        continue;
      }
      const d = p.distanceTo(camPos);
      const t = Math.min(1, Math.max(0, (d - cut * 0.7) / (cut * 0.3 + 1e-3)));
      l.intensity = base * (1 - t * t * (3 - 2 * t));
    }
  }

  _layout() {
    const rng = this.rng;
    const srng = mulberry32(4711); // facade styles (separate stream: the street layout stays the same)
    const half = CITY.size / 2;
    const center = Math.floor(CITY.blocks / 2);
    for (let i = 0; i < CITY.blocks; i++) {
      for (let j = 0; j < CITY.blocks; j++) {
        const b = this.blockBounds(i, j);
        const isSpawn = i === center && j === center;
        const isHospital = i === HOSPITAL_BLOCK[0] && j === HOSPITAL_BLOCK[1];
        const isStation = i === POLICE_BLOCK[0] && j === POLICE_BLOCK[1];
        const type = isHospital ? 'hospital' : isStation ? 'police' : !isSpawn && rng() < 0.1 ? 'park' : 'buildings';
        const block = { i, j, ...b, type };
        this.blocks.push(block);
        // the mall block: its lots are still drawn below (same random sequence -> the rest of the city keeps
        // its layout) but no buildings are created
        const isMall = i === MALL_BLOCK[0] && j === MALL_BLOCK[1];
        if (isMall) {
          block.type = 'mall';
          this.mallBlock = block;
        }
        if (isHospital) {
          this._layoutHospital(block);
          continue;
        }
        if (isStation) {
          this._layoutPoliceStation(block);
          continue;
        }
        if (type !== 'buildings') continue;

        const ix0 = b.x0 + CITY.sidewalk + 1;
        const iz0 = b.z0 + CITY.sidewalk + 1;
        const inner = CITY.blockSize - (CITY.sidewalk + 1) * 2;
        const cols = 1 + Math.floor(rng() * 3);
        const rows = 1 + Math.floor(rng() * 3);
        const gap = 3;
        const lw = (inner - gap * (cols - 1)) / cols;
        const ld = (inner - gap * (rows - 1)) / rows;
        const cx = (b.x0 + b.x1) / 2;
        const cz = (b.z0 + b.z1) / 2;
        const distFactor = Math.min(1, Math.hypot(cx, cz) / half);
        const downtown = (1 - distFactor) ** 2;

        for (let c = 0; c < cols; c++) {
          for (let r = 0; r < rows; r++) {
            const insetX = randRange(rng, 0, 1.5);
            const insetZ = randRange(rng, 0, 1.5);
            const w = lw - insetX * 2;
            const d = ld - insetZ * 2;
            const x = ix0 + c * (lw + gap) + lw / 2;
            const z = iz0 + r * (ld + gap) + ld / 2;
            let h = (12 + downtown * 95) * randRange(rng, 0.4, 1.2);
            const tower = rng() < 0.1 + downtown * 0.25;
            if (tower) h *= 1.5;
            h = Math.max(7, h);
            const color = tower && rng() < 0.7 ? pick(rng, GLASS_COLORS) : pick(rng, BUILDING_COLORS);
            if (isMall) continue;
            // keep clear of the flyover connector (lower the building, or leave the lot as a plaza)
            const clear = flyoverClearance(this.flyRoutes, x - w / 2, z - d / 2, x + w / 2, z + d / 2);
            if (clear < 7) continue;
            h = Math.min(h, clear);
            this._addBuilding(srng, { x, z, w, d, h, color });
          }
        }
      }
    }
  }

  // Facade style + massing for one lot: a single block, or a low podium (shops) wrapped around the base of a
  // narrower tower. Styles: [window-cell width, floor height, skin (0 punched, 1 curtain, 2 ribbon), 0].
  _addBuilding(r, b) {
    const tall = b.h > 34;
    const roll = r();
    const skin = tall ? (roll < 0.45 ? 1 : roll < 0.8 ? 2 : 0) : roll < 0.3 ? 2 : 0;
    const floorH = skin === 1 ? 3.8 : 3.1 + r() * 0.8;
    const cell = skin === 1 ? 1.5 + r() * 0.6 : 1.8 + r() * 1.8;
    const fins = tall && skin !== 2 && r() < 0.45;
    const crown = b.h > 75 && r() < 0.6;
    let podium = null;
    if (tall && Math.min(b.w, b.d) > 17 && r() < 0.6) {
      const inset = 2.5 + r() * 1.5;
      const floors = 1 + Math.floor(r() * 3);
      const pStyle = [2.6 + r() * 0.8, 3.6, r() < 0.5 ? 2 : 0, 0];
      podium = { x: b.x, z: b.z, w: b.w, d: b.d, h: 4.6 + floors * 3.6 + 0.6, color: pick(r, PODIUM_COLORS), kind: 'podium' };
      podium.style = this._fitStyle(pStyle, podium.w, podium.d);
      b.w -= inset * 2;
      b.d -= inset * 2;
      b.signBase = podium.h;
      b.kind = 'tower';
      this.buildings.push(podium);
    }
    b.style = this._fitStyle([cell, floorH, skin, 0], b.w, b.d);
    b.fins = fins;
    b.crown = crown;
    this.buildings.push(b);
  }

  // nudge the target cell width so the shader's round(usable / cell) can't flip on a float rounding edge
  // (fins and other geometry are placed from the same numbers on the CPU)
  _fitStyle(style, w, d) {
    for (let k = 0; k < 8; k++) {
      const ok = [w, d].every((len) => {
        const q = Math.max(len - FACADE_MARGIN * 2, 1) / style[0];
        return Math.abs((q % 1) - 0.5) > 0.06;
      });
      if (ok) break;
      style[0] *= 1.037;
    }
    return style;
  }

  _layoutHospital(b) {
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    const w = 34;
    const d = 40;
    const h = 22;
    this.buildings.push({ x: cx + 4, z: cz, w, d, h, color: 0xe6e6e2 });
    this.buildings.push({ x: cx - 14, z: cz, w: 10, d: 16, h: 6, color: 0xd0d4d8 }); // entrance wing
    // spawn on the west sidewalk, facing the road (-x)
    this.hospital = {
      x: cx,
      z: cz,
      spawn: new THREE.Vector3(b.x0 + 2, 0.4, cz),
      yaw: -Math.PI / 2,
      roof: { x: cx + 4, z: cz, y: h },
    };
  }

  _layoutPoliceStation(b) {
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    this.buildings.push({ x: cx + 3, z: cz, w: 36, d: 30, h: 14, color: 0x6c7a8c });
    this.buildings.push({ x: cx + 14, z: cz - 12, w: 12, d: 12, h: 26, color: 0x5d6a7a });
    // spawn on the west sidewalk in front of the entrance, facing the road
    this.policeStation = {
      x: cx,
      z: cz,
      spawn: new THREE.Vector3(b.x0 + 2, 0.4, cz),
      yaw: -Math.PI / 2,
      signX: cx + 3 - 18.05,
    };
  }

  _buildPoliceDecor() {
    const ps = this.policeStation;
    if (!ps) return;
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#16307a';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#ffffff';
    g.font = 'bold 84px Segoe UI, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('POLICE', 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 2.25),
      new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5 }),
    );
    sign.rotation.y = -Math.PI / 2;
    sign.position.set(ps.signX - 0.02, 6.5, ps.z);
    // blue lamps either side of the door
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x2040a0, emissive: 0x3060ff, emissiveIntensity: 2.5 });
    for (const dz of [-3, 3]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4), lampMat);
      lamp.position.set(ps.signX - 0.3, 3.2, ps.z + dz);
      this.group.add(lamp);
    }
    this.group.add(sign);
  }

  _buildHospitalDecor() {
    const hsp = this.hospital;
    if (!hsp) return;
    const red = new THREE.MeshStandardMaterial({ color: 0xd02020, emissive: 0xff2020, emissiveIntensity: 0.4 });
    const a = new THREE.Mesh(new THREE.BoxGeometry(12, 0.3, 3.5), red);
    const b = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.3, 12), red);
    a.position.set(hsp.roof.x, hsp.roof.y + 0.15, hsp.roof.z);
    b.position.copy(a.position);
    // sign over the entrance wing
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.4, 2.4), red);
    sign.position.set(hsp.x - 19.2, 4.6, hsp.z);
    const signBar = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.7, 1.8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    signBar.position.copy(sign.position);
    const signBar2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.8, 0.7), signBar.material);
    signBar2.position.copy(sign.position);
    this.group.add(a, b, sign, signBar, signBar2);
  }

  blockAt(i, j) {
    if (i < 0 || j < 0 || i >= CITY.blocks || j >= CITY.blocks) return null;
    return this.blocks[i * CITY.blocks + j];
  }

  _buildGround() {
    const t = this.tex;
    // photo asphalt (4.5 m per tile) with a large-scale macro variation on top; procedural fallback
    const photo = pbrMaps('asphalt_04', CITY.size / 4.5, this.anisotropy);
    const rep = CITY.size / 16; // procedural: one asphalt tile per 16 m
    const asphalt = new THREE.Mesh(
      new THREE.PlaneGeometry(CITY.size, CITY.size).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial(
        photo
          ? { color: 0xa2a2a4, ...photo, normalScale: new THREE.Vector2(1.1, 1.1), roughness: 1, aoMapIntensity: 0.7 }
          : { color: 0xffffff, map: withRepeat(t.asphalt.map, rep), bumpMap: withRepeat(t.asphalt.bump, rep), bumpScale: 1.2, roughness: 0.88 },
      ),
    );
    asphalt.receiveShadow = true;
    this._ground(asphalt, { strength: 1, puddles: 1, key: 'wet-road', macro: t.macro, macroScale: 1 / 90, macroAmt: photo ? 1 : 0.4 });
    this.group.add(asphalt);

    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x9aa890, map: withRepeat(t.grass.map, 400), roughness: 1 }),
    );
    outer.position.y = -6; // under the beach / ocean (world/Beach.js)
    this.group.add(outer);
  }

  _buildBlocks() {
    const t = this.tex;
    const n = this.blocks.length;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const innerSize = CITY.blockSize - CITY.sidewalk * 2;
    const swRep = CITY.blockSize / 4; // 1 m paving slabs, 4 per texture
    // warm terracotta pavers (2.4 m per photo tile); procedural slabs as fallback
    const pavers = pbrMaps('concrete_pavers_02', CITY.blockSize / 2.4, this.anisotropy);
    const sidewalks = new THREE.InstancedMesh(
      box,
      new THREE.MeshStandardMaterial(
        pavers
          ? { color: 0xf2e6dc, ...pavers, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 1, aoMapIntensity: 0.8 }
          : { color: 0xffffff, map: withRepeat(t.sidewalk.map, swRep), bumpMap: withRepeat(t.sidewalk.bump, swRep), bumpScale: 1.5, roughness: 0.85 },
      ),
      n,
    );
    const parks = this.blocks.filter((b) => b.type === 'park');
    const paved = this.blocks.filter((b) => b.type !== 'park');
    // plazas / forecourts: large granite tiles (3 m per photo tile)
    const granite = pbrMaps('granite_tile', innerSize / 3, this.anisotropy);
    const lots = new THREE.InstancedMesh(
      box,
      new THREE.MeshStandardMaterial(
        granite
          ? { color: 0xffffff, ...granite, roughness: 2.2, aoMapIntensity: 0.6 } // (x map: honed, not polished)
          : { color: 0xffffff, map: withRepeat(t.concrete.map, innerSize / 8), bumpMap: withRepeat(t.concrete.bump, innerSize / 8), bumpScale: 1, roughness: 0.92 },
      ),
      paved.length,
    );
    const lawns = new THREE.InstancedMesh(
      box,
      foliageMap('lawn_color')
        ? new THREE.MeshStandardMaterial({
            // photo lawn (CC0), 4 m per tile; the grass blades (GrassField) sit on top of it up close
            color: 0xbcccaa,
            map: withRepeat(foliageMap('lawn_color'), innerSize / 4),
            normalMap: withRepeat(foliageMap('lawn_normal'), innerSize / 4),
            normalScale: new THREE.Vector2(0.8, 0.8),
            roughness: 0.95,
          })
        : new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: withRepeat(t.grass.map, innerSize / 6),
            bumpMap: withRepeat(t.grass.bump, innerSize / 6),
            bumpScale: 2,
            roughness: 1,
          }),
      Math.max(1, parks.length),
    );
    lawns.count = parks.length;
    if (foliageMap('lawn_color')) {
      // sharp at grazing angles (high / aerial views) + large-scale colour variation and soft mowing
      // stripes, so a park still reads as real grass from far away (the photo tile alone goes flat)
      const lm = lawns.material;
      lm.map.anisotropy = lm.normalMap.anisotropy = 16;
      lm.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vLawnW;')
          .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n  vLawnW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec2 vLawnW;
            float lawnNoise(vec2 p) {
              vec2 i = floor(p), f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5);
              float b = fract(sin(dot(i + vec2(1, 0), vec2(127.1, 311.7))) * 43758.5);
              float c = fract(sin(dot(i + vec2(0, 1), vec2(127.1, 311.7))) * 43758.5);
              float d = fract(sin(dot(i + vec2(1, 1), vec2(127.1, 311.7))) * 43758.5);
              return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
            }`,
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            {
              float n = lawnNoise(vLawnW / 9.0) * 0.6 + lawnNoise(vLawnW / 3.1) * 0.4;
              // patches: lusher / drier
              diffuseColor.rgb *= mix(vec3(0.86, 0.95, 0.82), vec3(1.1, 1.06, 0.9), n);
              // mowing stripes, 4 m wide, very soft
              float st = smoothstep(-0.25, 0.25, sin(vLawnW.x * 0.785));
              diffuseColor.rgb *= 0.95 + 0.08 * st;
            }`,
          );
      };
      lm.customProgramCacheKey = () => 'streetline-lawn';
    }
    sidewalks.receiveShadow = lots.receiveShadow = lawns.receiveShadow = true;
    const ch = CITY.curbHeight;

    const place = (mesh, k, b, size, h) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set((b.x0 + b.x1) / 2, h / 2, (b.z0 + b.z1) / 2);
      dummy.scale.set(size, h, size);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
    };
    this.blocks.forEach((b, k) => {
      place(sidewalks, k, b, CITY.blockSize, ch);
      this.physics.addStaticBox((b.x0 + b.x1) / 2, ch / 2, (b.z0 + b.z1) / 2, CITY.blockSize / 2, ch / 2, CITY.blockSize / 2);
    });
    paved.forEach((b, k) => place(lots, k, b, innerSize, ch + 0.04));
    parks.forEach((b, k) => place(lawns, k, b, innerSize, ch + 0.06));
    for (const m of [sidewalks, lots, lawns]) m.computeBoundingSphere();
    this._ground(sidewalks, { strength: 0.85, puddles: 0.45, key: 'wet-walk', macro: t.macro, macroScale: 1 / 40, macroAmt: 0.6 });
    this._ground(lots, { strength: 0.8, puddles: 0.6, key: 'wet-lot', macro: t.macro, macroScale: 1 / 50, macroAmt: 0.5 });
    this.group.add(sidewalks, lots, lawns);
  }

  // Ground surfaces: wet/reflective material patch, and layer 1 so the reflection pass skips them.
  _ground(mesh, opts) {
    mesh.layers.set(1);
    if (this.reflection && opts) makeWet(mesh.material, this.reflection, opts);
  }

  // Cornices/parapets, rooftop AC units, stair huts and water tanks.
  _buildRoofDetails() {
    const rng = mulberry32(777);
    const list = this.buildings;
    const cornice = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      list.length,
    );
    const units = [];
    const huts = [];
    const tanks = [];
    list.forEach((b, k) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(b.x, b.h + 0.25, b.z);
      dummy.scale.set(b.w + 0.5, 0.7, b.d + 0.5);
      dummy.updateMatrix();
      cornice.setMatrixAt(k, dummy.matrix);
      cornice.setColorAt(k, tmpColor.set(b.color).multiplyScalar(0.7));
      const nUnits = Math.floor(rng() * 4);
      for (let u = 0; u < nUnits; u++) {
        units.push([b.x + (rng() - 0.5) * (b.w - 4), b.h, b.z + (rng() - 0.5) * (b.d - 4), rng() * Math.PI]);
      }
      if (b.w > 10 && rng() < 0.55) huts.push([b.x + (rng() - 0.5) * (b.w - 6), b.h, b.z + (rng() - 0.5) * (b.d - 6)]);
      if (b.h < 45 && b.w > 9 && rng() < 0.22) tanks.push([b.x + (rng() - 0.5) * (b.w - 6), b.h, b.z + (rng() - 0.5) * (b.d - 6)]);
    });
    cornice.castShadow = cornice.receiveShadow = true;
    cornice.computeBoundingSphere();
    this.group.add(cornice);

    const metal = new THREE.MeshStandardMaterial({ color: 0x9a9ea3, roughness: 0.45, metalness: 0.6 });
    const brick = new THREE.MeshStandardMaterial({ color: 0x6d6a66, roughness: 0.9 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 0.9 });
    const make = (geo, mat, arr, fn) => {
      if (!arr.length) return;
      const m = new THREE.InstancedMesh(geo, mat, arr.length);
      arr.forEach((a, k) => {
        fn(a);
        dummy.updateMatrix();
        m.setMatrixAt(k, dummy.matrix);
      });
      m.castShadow = true;
      m.userData.detailShadow = true;
      m.computeBoundingSphere();
      this.group.add(m);
    };
    make(new THREE.BoxGeometry(1.6, 1.1, 1.2), metal, units, ([x, y, z, r]) => {
      dummy.position.set(x, y + 0.55, z);
      dummy.rotation.set(0, r, 0);
      dummy.scale.set(1, 1, 1);
    });
    make(new THREE.BoxGeometry(3.2, 2.8, 3.2), brick, huts, ([x, y, z]) => {
      dummy.position.set(x, y + 1.4, z);
      dummy.rotation.set(0, 0, 0);
    });
    make(new THREE.CylinderGeometry(1.5, 1.5, 3, 12), wood, tanks, ([x, y, z]) => {
      dummy.position.set(x, y + 3.6, z);
    });
    make(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 4).translate(0, 0, 0), metal, tanks.flatMap(([x, y, z]) => [
      [x - 1, y, z - 1], [x + 1, y, z - 1], [x - 1, y, z + 1], [x + 1, y, z + 1],
    ]), ([x, y, z]) => {
      dummy.position.set(x, y + 1.1, z);
    });
  }

  _buildBuildings() {
    const list = this.buildings;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const style = new Float32Array(list.length * 4);
    list.forEach((b, k) => b.style && style.set(b.style, k * 4));
    geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(style, 4));
    const mesh = new THREE.InstancedMesh(geo, this.buildingMaterial, list.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    list.forEach((b, k) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(b.x, b.h / 2, b.z);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      mesh.setColorAt(k, tmpColor.set(b.color));
      this.physics.addStaticBox(b.x, b.h / 2, b.z, b.w / 2, b.h / 2, b.d / 2);
    });
    mesh.computeBoundingSphere();
    this.buildingMesh = mesh;
    this.group.add(mesh);
  }

  _buildRoadMarkings() {
    const marks = [];
    const WHITE = 0xe8e8e0;
    const YELLOW = 0xe0b82e;
    const rw = CITY.roadWidth;
    const lane = CITY.laneWidth;

    // axis 'x': road runs along x at z = c. axis 'z': road runs along z at x = c.
    const add = (axis, c, along, across, lenAlong, lenAcross, color) => {
      if (axis === 'x') marks.push({ x: along, z: c + across, sx: lenAlong, sz: lenAcross, color });
      else marks.push({ x: c + across, z: along, sx: lenAcross, sz: lenAlong, color });
    };

    for (const c of this.roadCenters) {
      for (let i = 0; i < CITY.blocks; i++) {
        const a0 = CITY.origin + i * CITY.cell + rw;
        const a1 = a0 + CITY.blockSize;
        const mid = (a0 + a1) / 2;
        for (const axis of ['x', 'z']) {
          // double yellow center line
          add(axis, c, mid, -0.18, CITY.blockSize - 9, 0.12, YELLOW);
          add(axis, c, mid, 0.18, CITY.blockSize - 9, 0.12, YELLOW);
          // dashed lane dividers
          for (let a = a0 + 6; a < a1 - 5; a += 6) {
            add(axis, c, a, -lane, 3, 0.12, WHITE);
            add(axis, c, a, lane, 3, 0.12, WHITE);
          }
          // crosswalks at both ends
          for (let s = -rw / 2 + 1; s <= rw / 2 - 1; s += 1.2) {
            add(axis, c, a0 + 2, s, 3, 0.6, WHITE);
            add(axis, c, a1 - 2, s, 3, 0.6, WHITE);
          }
          // stop lines
          add(axis, c, a0 + 4.2, rw / 4, 0.4, rw / 2 - 0.6, WHITE);
          add(axis, c, a1 - 4.2, -rw / 4, 0.4, rw / 2 - 0.6, WHITE);
        }
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.tex.wear,
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, marks.length);
    mesh.receiveShadow = true;
    marks.forEach((m, k) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(m.x, 0.015, m.z);
      dummy.scale.set(m.sx, 1, m.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      mesh.setColorAt(k, tmpColor.set(m.color));
    });
    mesh.computeBoundingSphere();
    this._ground(mesh, { strength: 0.9, puddles: 0.5, key: 'wet-mark' });
    this.group.add(mesh);
  }

  _buildStreetLights() {
    const lights = [];
    const spacing = 20;
    const inset = 0.9;
    const armLen = 1.8;
    for (const b of this.blocks) {
      for (let t = 10; t <= CITY.blockSize - 10; t += spacing) {
        // [x, z, dirX, dirZ] where dir points toward the road
        lights.push([b.x0 + t, b.z0 + inset, 0, -1]);
        lights.push([b.x0 + t, b.z1 - inset, 0, 1]);
        lights.push([b.x0 + inset, b.z0 + t, -1, 0]);
        lights.push([b.x1 - inset, b.z0 + t, 1, 0]);
      }
    }
    const n = lights.length;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6, metalness: 0.5 });
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.13, 6, 6), poleMat, n);
    poles.userData.detailShadow = true;
    const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(armLen, 0.1, 0.1), poleMat, n);
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.16, 0.36), this.lampMaterial, n);
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(11, 11).rotateX(-Math.PI / 2), this.poolMaterial, n);
    poles.castShadow = true;
    const h = 6 + CITY.curbHeight;

    lights.forEach(([x, z, dx, dz], k) => {
      const yaw = Math.atan2(-dz, dx); // rotates the arm's +x axis onto (dx, dz)
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(x, CITY.curbHeight + 3, z);
      dummy.updateMatrix();
      poles.setMatrixAt(k, dummy.matrix);

      dummy.rotation.set(0, yaw, 0);
      dummy.position.set(x + (dx * armLen) / 2, h, z + (dz * armLen) / 2);
      dummy.updateMatrix();
      arms.setMatrixAt(k, dummy.matrix);

      const hx = x + dx * armLen;
      const hz = z + dz * armLen;
      dummy.position.set(hx, h - 0.1, hz);
      dummy.updateMatrix();
      heads.setMatrixAt(k, dummy.matrix);
      this.lampHeads.push(new THREE.Vector3(hx, h - 0.1, hz));

      dummy.rotation.set(0, 0, 0);
      dummy.position.set(hx, 0.2, hz);
      dummy.updateMatrix();
      pools.setMatrixAt(k, dummy.matrix);
    });
    for (const m of [poles, arms, heads, pools]) m.computeBoundingSphere();
    pools.renderOrder = 1;
    pools.layers.set(1);
    // volumetric haze cone under each lamp (visible at night, stronger in rain)
    this.hazeMaterial = createHazeMaterial(0xffd2a0);
    const cones = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 2.8, 6, 18, 1, true).translate(0, -3, 0), this.hazeMaterial, n);
    this.lampHeads.forEach((p, k) => {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.copy(p);
      dummy.updateMatrix();
      cones.setMatrixAt(k, dummy.matrix);
    });
    cones.computeBoundingSphere();
    cones.renderOrder = 4;
    this.group.add(poles, arms, heads, pools, cones);
  }

  _buildParks() {
    const rng = this.rng;
    const trees = [];
    for (const b of this.blocks) {
      if (b.type !== 'park') continue;
      const m = CITY.sidewalk + 3;
      const count = 14 + Math.floor(rng() * 10);
      for (let k = 0; k < count; k++) {
        trees.push({
          x: randRange(rng, b.x0 + m, b.x1 - m),
          z: randRange(rng, b.z0 + m, b.z1 - m),
          s: randRange(rng, 0.8, 1.4),
        });
      }
    }
    const list = trees.map((t) => {
      const r = rng();
      // parks: broadleaf mix + some conifers, palms and red ornamentals
      const variant = r < 0.18 ? 3 : r < 0.36 ? 5 + (r < 0.27 ? 0 : 1) : r < 0.5 ? 7 : Math.floor(rng() * 3);
      return { x: t.x, y: 0.2, z: t.z, s: t.s, rot: rng() * Math.PI * 2, variant, tint: rng() };
    });
    for (const t of list) this.physics.addStaticBox(t.x, 1.5, t.z, 0.25 * t.s, 1.5, 0.25 * t.s);

    // street trees along the curb between the street lights (on ~60% of blocks); palms line the avenues
    const inset = 1.0;
    for (const b of this.blocks) {
      const park = b.type === 'park';
      const treed = !park && rng() <= 0.6;
      const roads = [b.j, b.j + 1, b.i, b.i + 1]; // road index each side faces (z0, z1, x0, x1)
      for (const t of [20, 40]) {
        const spots = [
          [b.x0 + t, b.z0 + inset],
          [b.x0 + t, b.z1 - inset],
          [b.x0 + inset, b.z0 + t],
          [b.x1 - inset, b.z0 + t],
        ];
        spots.forEach(([x, z], si) => {
          const avenue = PALM_AVENUES.has(roads[si]);
          if (!avenue && !treed) return;
          let variant;
          let s;
          if (avenue) {
            variant = rng() < 0.5 ? 5 : 6;
            s = randRange(rng, 0.85, 1.1);
          } else {
            const r = rng();
            variant = r < 0.18 ? 7 : r < 0.75 ? 4 : Math.floor(rng() * 3); // mostly open-crowned street trees
            s = randRange(rng, 0.72, 0.9);
          }
          list.push({ x, y: CITY.curbHeight, z, s, rot: rng() * Math.PI * 2, variant, tint: rng() });
          this.physics.addStaticBox(x, 1.5, z, 0.2, 1.5, 0.2);
        });
      }
    }
    // palm promenade on the beach around the city
    {
      const prng = mulberry32(3131);
      const d = CITY.size / 2 + 9;
      for (let a = -CITY.size / 2; a <= CITY.size / 2; a += 15) {
        for (const [x, z] of [[a, -d], [a, d], [-d, a], [d, a]]) {
          const px = x + (prng() - 0.5) * 3;
          const pz = z + (prng() - 0.5) * 3;
          const y = -0.03 + Math.sin(px * 0.07) * Math.cos(pz * 0.05) * 0.18 - 0.1; // (Beach.js dune height)
          list.push({ x: px, y, z: pz, s: randRange(prng, 0.9, 1.2), rot: prng() * Math.PI * 2, variant: prng() < 0.5 ? 5 : 6, tint: prng() });
          this.physics.addStaticBox(px, 1.5, pz, 0.25, 1.5, 0.25);
        }
      }
    }
    // planter boxes with shrubs: building side of the sidewalk (benches use t = 25) and podium roof terraces
    this.planters = [];
    {
      const prng = mulberry32(2727);
      const PH = 0.55; // planter height
      for (const b of this.blocks) {
        if (b.type !== 'buildings') continue;
        for (const t of [12.5, 51.5]) {
          const sides = [
            [b.x0 + t, b.z0 + 3.3, 0],
            [b.x0 + t, b.z1 - 3.3, 0],
            [b.x0 + 3.3, b.z0 + t, Math.PI / 2],
            [b.x1 - 3.3, b.z0 + t, Math.PI / 2],
          ];
          for (const [x, z, yaw] of sides) if (prng() < 0.3) this.planters.push({ x, y: CITY.curbHeight, z, yaw });
        }
      }
      for (const bd of this.buildings) {
        if (bd.kind !== 'podium') continue;
        const hx = bd.w / 2 - 1.6;
        const hz = bd.d / 2 - 1.6;
        for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          if (prng() < 0.75) this.planters.push({ x: bd.x + sx * hx, y: bd.h, z: bd.z + sz * hz, yaw: prng() < 0.5 ? 0 : Math.PI / 2 });
        }
        if (prng() < 0.5) list.push({ x: bd.x + hx * 0.9, y: bd.h, z: bd.z - hz * 0.2, s: 0.7, rot: prng() * 6.28, variant: 5, tint: prng() });
      }
      for (const p of this.planters) {
        list.push({ x: p.x, y: p.y + PH, z: p.z, s: 1, rot: p.yaw, variant: 8, tint: prng() });
      }
      // palm in the mall atrium (under the skylight)
      const ps = this.mall?.palmSpot;
      if (ps) list.push({ x: ps.x, y: ps.y, z: ps.z, s: 0.95, rot: 0.6, variant: 5, tint: 0.5 });
    }
    // tree pits (dark soil squares) under street trees
    const pits = list.filter((t) => t.y === CITY.curbHeight);
    if (pits.length) {
      const pitMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.3, 0.04, 1.3),
        new THREE.MeshStandardMaterial({ color: 0x2e2419, roughness: 1 }),
        pits.length,
      );
      pits.forEach((t, k) => {
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(t.x, CITY.curbHeight + 0.005, t.z);
        dummy.updateMatrix();
        pitMesh.setMatrixAt(k, dummy.matrix);
      });
      pitMesh.receiveShadow = true;
      pitMesh.computeBoundingSphere();
      this.group.add(pitMesh);
    }
    this.trees = new Trees(this.group);
    this.trees.build(list);
  }

  update(dt) {
    this.trees?.update(dt);
    this.neonSigns.update(dt, this._night ?? 1);
    this.billboards.update(dt, this._night ?? 1);
    this.masts?.update(dt);
    this.flyovers?.update(dt, this._night ?? 0);
    this.skyways?.update(dt, this._night ?? 0);
    this.mall?.update(dt);
  }

  _buildBounds() {
    const half = BEACH.shore; // waterline (the sand around the city is walkable)
    const t = 2;
    this.physics.addStaticBox(0, 25, -half - t, half + t, 25, t, 0, false);
    this.physics.addStaticBox(0, 25, half + t, half + t, 25, t, 0, false);
    this.physics.addStaticBox(-half - t, 25, 0, t, 25, half + t, 0, false);
    this.physics.addStaticBox(half + t, 25, 0, t, 25, half + t, 0, false);
  }
}

function makeRadialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
