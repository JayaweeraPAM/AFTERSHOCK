import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createHazeMaterial } from '../world/Haze.js';
import { VEHICLE_CATALOG, VEHICLE_ALIASES, WHEEL_REST_Y, getVehicleTemplate } from './VehicleLibrary.js';

// Visual vehicle built from a real 3D model (VehicleLibrary). Same interface as the old procedural
// model, so physics (Vehicle), characters, NPC drivers and multiplayer use it unchanged:
//   group (follows the chassis), body (sprung: squat/dive/roll), wheels[4] (physics wheel transforms:
//   suspension travel + steering + spin), hubs[4] (steering only: brake calipers), driver (seat marker),
//   bodyMat (paint), tailMat / reverseMat (lights), setLights / setColor / setDamageLook / setLOD.

export const BODY_BOTTOM = -0.3;

// Vehicle specs by id (+ aliases used by older code). Filled from the loaded models.
export const VEHICLE_TYPES = {};
export function registerVehicleTypes() {
  for (const def of VEHICLE_CATALOG) {
    const t = getVehicleTemplate(def.id);
    if (t) VEHICLE_TYPES[def.id] = t.spec;
  }
  for (const [alias, id] of Object.entries(VEHICLE_ALIASES)) VEHICLE_TYPES[alias] = VEHICLE_TYPES[id];
}

// realistic factory paints
export const CAR_COLORS = [
  0xb3121b, 0x1d3f8f, 0xe9e9e6, 0x111214, 0x8c9096, 0x2d5a3d, 0xc9a227, 0x4a2a6e, 0xd0661c, 0x14324f, 0xf3f1ea, 0x55585d,
  0x6b0f1a, 0x9fb3c8, 0x3b3f44, 0x7a5b3a,
];

const shared = {
  // tinted, see-through glass (no transmission pass: much cheaper than the model's original glass)
  glass: new THREE.MeshPhysicalMaterial({
    color: 0x0b1016, roughness: 0.05, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.5,
    envMapIntensity: 1.4,
  }),
  beam: createHazeMaterial(0xfff4e0),
};
const nightUniform = { value: 0 };
const _e = new THREE.Euler();
const _Y = new THREE.Vector3(0, 1, 0);
const sirenUniform = { value: new THREE.Vector2() };
const headMats = new Set(); // model head-lamp materials (night glow)

// Alternating red/blue strobe shared by all emergency vehicles. t: seconds
export function setSirenPhase(t) {
  const a = Math.floor(t * 6) % 4;
  sirenUniform.value.set(a < 2 ? 1 : 0.05, a >= 2 ? 1 : 0.05);
}

let nightLevel = 0;
export function setVehicleNight(n, rain = 0) {
  nightLevel = n;
  nightUniform.value = n;
  for (const m of headMats) m.emissiveIntensity = 0.6 + n * 5;
  const beam = n * (0.09 + 0.12 * rain);
  shared.beam.uniforms.uOpacity.value = beam;
  shared.beam.visible = beam > 0.002;
}

export function randomUnderglow() {
  return null; // underglow disabled on all cars
}

// --- Kenney palette models: paint swap + light glow driven from the palette texture ---------------------
// The kit bakes paint / windows / lamps into one palette texture. The paint texel colour is detected
// per model (most common texel on the body); it is swapped for the car's paint colour in the shader,
// red texels at the rear glow as brake lights, light texels at the front as head lamps (at night),
// and red / blue texels on the roof of emergency vehicles strobe.
const paletteCache = new WeakMap();
function paletteData(tex) {
  if (paletteCache.has(tex)) return paletteCache.get(tex);
  const img = tex.image;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = { w: c.width, h: c.height, px: g.getImageData(0, 0, c.width, c.height).data, flipY: tex.flipY };
  paletteCache.set(tex, d);
  return d;
}

// Paint detection, area-weighted over the body triangles (sampled at triangle centroids):
// the dominant *saturated hue family* is the paint (its shades are matched by hue in the shader).
// Mostly grey models fall back to their most common mid grey that isn't the dark trim.
// Returns { color (linear), mode: 1 hue match | 2 exact match } or null.
function detectPaint(parts) {
  const bins = new Map(); // hue bin -> { area, r, g, b }
  const greys = new Map();
  for (const { geometry, material } of parts) {
    if (!material.map) continue;
    const pal = paletteData(material.map);
    const pos = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    const idx = geometry.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], d = idx[t + 2];
      const ax = pos.getX(b) - pos.getX(a), ay = pos.getY(b) - pos.getY(a), az = pos.getZ(b) - pos.getZ(a);
      const bx = pos.getX(d) - pos.getX(a), by = pos.getY(d) - pos.getY(a), bz = pos.getZ(d) - pos.getZ(a);
      const area = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
      const u = (uv.getX(a) + uv.getX(b) + uv.getX(d)) / 3;
      let v = (uv.getY(a) + uv.getY(b) + uv.getY(d)) / 3;
      if (pal.flipY) v = 1 - v;
      const x = Math.min(pal.w - 1, Math.max(0, Math.floor(u * pal.w)));
      const y = Math.min(pal.h - 1, Math.max(0, Math.floor(v * pal.h)));
      const o = (y * pal.w + x) * 4;
      const r = pal.px[o], g = pal.px[o + 1], bl = pal.px[o + 2];
      const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      const sat = mx ? (mx - mn) / mx : 0;
      if (sat < 0.25) {
        const key = (r << 16) | (g << 8) | bl;
        greys.set(key, (greys.get(key) || 0) + area);
        continue;
      }
      let h = 0;
      if (mx === r) h = ((g - bl) / (mx - mn) + 6) % 6;
      else if (mx === g) h = (bl - r) / (mx - mn) + 2;
      else h = (r - g) / (mx - mn) + 4;
      const bin = Math.round(h * 2) % 12;
      const e = bins.get(bin) || { area: 0, r: 0, g: 0, b: 0 };
      e.area += area;
      e.r += r * area;
      e.g += g * area;
      e.b += bl * area;
      bins.set(bin, e);
    }
  }
  let best = null;
  for (const e of bins.values()) if (!best || e.area > best.area) best = e;
  if (best && best.area > 1) {
    return { color: new THREE.Color(best.r / best.area / 255, best.g / best.area / 255, best.b / best.area / 255).convertSRGBToLinear(), mode: 1 };
  }
  const gs = [...greys].sort((p, q) => q[1] - p[1]);
  const g2 = gs.find(([k]) => {
    const l = (((k >> 16) & 255) + ((k >> 8) & 255) + (k & 255)) / 3;
    return l > 115 && l < 235;
  });
  if (!g2) return null;
  const k = g2[0];
  return { color: new THREE.Color(((k >> 16) & 255) / 255, ((k >> 8) & 255) / 255, (k & 255) / 255).convertSRGBToLinear(), mode: 2 };
}

function kenneyMaterial(src, paint, spec) {
  const paintSrc = paint?.color;
  const m = src.clone();
  m.roughness = 0.38;
  m.metalness = 0.35;
  const u = {
    uPaintSrc: { value: paintSrc || new THREE.Color(-1, -1, -1) },
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uPaintOn: { value: paint ? paint.mode : 0 },
    uBrake: { value: 0 },
    uReverse: { value: 0 },
    uDamage: { value: 1 },
    uNight: nightUniform,
    uSiren: sirenUniform,
    uSirenOn: { value: spec.def.siren ? 1 : 0 },
    uLen: { value: spec.size[2] / 2 },
    uTop: { value: spec.top },
  };
  m.userData.u = u;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCarPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCarPos;
uniform vec3 uPaintSrc, uPaint; uniform float uPaintOn, uBrake, uReverse, uDamage, uNight, uSirenOn, uLen, uTop; uniform vec2 uSiren;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec3 tex = diffuseColor.rgb;
float tl = dot(tex, vec3(0.333));
vec3 tc = tex - tl;
vec3 sc = uPaintSrc - dot(uPaintSrc, vec3(0.333));
float isPaint = 0.0;
if (uPaintOn > 1.5) isPaint = 1.0 - step(0.05, distance(tex, uPaintSrc));
else if (uPaintOn > 0.5) isPaint = step(0.15, length(tc) / max(tl, 0.02)) * smoothstep(0.86, 0.95, dot(normalize(tc + 1e-5), normalize(sc + 1e-5)));
diffuseColor.rgb = mix(tex, uPaint * (dot(tex, vec3(0.333)) / max(dot(uPaintSrc, vec3(0.333)), 0.02)), isPaint);
diffuseColor.rgb *= uDamage;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float l = dot(tex, vec3(0.333));
float red = step(0.35, tex.r) * step(tex.g * 2.2, tex.r) * step(tex.b * 2.2, tex.r);
float blue = step(0.3, tex.b) * step(tex.r * 1.8, tex.b);
float rear = smoothstep(-uLen * 0.72, -uLen * 0.86, vCarPos.z);
float front = smoothstep(uLen * 0.72, uLen * 0.86, vCarPos.z);
totalEmissiveRadiance += vec3(1.0, 0.05, 0.03) * red * rear * (0.6 + uNight * 2.0 + uBrake * 5.0);
totalEmissiveRadiance += vec3(1.0) * step(0.8, l) * rear * uReverse * 2.5;
totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * step(0.72, l) * front * (0.3 + uNight * 4.0) * (1.0 - isPaint);
float roof = step(uTop - 0.32, vCarPos.y) * uSirenOn;
totalEmissiveRadiance += (vec3(1.0, 0.05, 0.05) * red * uSiren.x + vec3(0.1, 0.25, 1.0) * blue * uSiren.y) * roof * 7.0;`,
      );
  };
  m.customProgramCacheKey = () => 'kenney-car';
  return m;
}

const beamCache = new Map();
function beamGeometry(spec) {
  if (beamCache.has(spec)) return beamCache.get(spec);
  const L = spec.size[2];
  const w = spec.size[0];
  const make = (x) => {
    const g = new THREE.CylinderGeometry(1.9, 0.12, 14, 14, 1, true).rotateX(Math.PI / 2).translate(0, 0, 7);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // bright at the lamp
    g.rotateX(0.07);
    return g.translate(x, spec.lampY, L / 2 - 0.05);
  };
  const g = mergeGeometries([make(w / 2 - 0.35), make(-(w / 2 - 0.35))]);
  beamCache.set(spec, g);
  return g;
}

// per template: detected Kenney paint texel (cached)
const paintSrcCache = new Map();

export class VehicleModel {
  static camera = null; // set by the game: LOD selection
  static LOD_DIST = [22, 60];

  constructor(spec, color, livery = null) {
    if (livery === 'police' && VEHICLE_TYPES.police) spec = VEHICLE_TYPES.police;
    const tpl = getVehicleTemplate(spec.id);
    if (!tpl) throw new Error(`vehicle model "${spec.id}" not loaded`);
    this._spec = spec;
    this.spec = spec;
    this.group = new THREE.Group();
    this.body = new THREE.Group(); // sprung body
    this.group.add(this.body);
    this.baseColor = new THREE.Color(color);
    this._brake = 0;
    this.glow = null;

    // materials for this car
    const kenney = spec.kenney;
    let paintSrc = null;
    if (kenney && !spec.def.fixedPaint) {
      if (!paintSrcCache.has(spec.id)) paintSrcCache.set(spec.id, detectPaint(tpl.lods[0]));
      paintSrc = paintSrcCache.get(spec.id);
    }
    const matMap = new Map();
    this.paintMats = [];
    this.kenneyMats = [];
    const mat = (src) => {
      if (matMap.has(src)) return matMap.get(src);
      let m = src;
      const n = src.name || '';
      if (kenney) {
        m = kenneyMaterial(src, paintSrc, spec);
        this.kenneyMats.push(m);
      } else if (/glass|window/i.test(n) && !/taillight|projector/i.test(n)) m = shared.glass;
      else if (/^Paint 1|^Body_Color$/i.test(n)) {
        m = src.clone(); // main body paint: per car
        m.clearcoat = 1;
        m.clearcoatRoughness = 0.04;
        m.metalness = 0.6;
        m.roughness = 0.28;
        this.paintMats.push(m);
      } else if (/brakelight|taillight/i.test(n)) {
        if (this.tailMat) return (matMap.set(src, this.tailMat), this.tailMat);
        m = src.clone();
        m.emissive = new THREE.Color(0xff1020);
        this.tailMat = m;
      } else if (/^Ferrari_Yellow$/i.test(n)) {
        m = src.clone(); // de-brand the badges: dark anodised metal
        m.color.set(0x1a1a1c);
        m.metalness = 0.8;
        m.roughness = 0.35;
      } else if (/^Tires$/i.test(n)) {
        m = src.clone();
        m.metalness = 0;
        m.roughness = 0.88;
      } else if (/headlight|projector/i.test(n)) {
        m = src.clone();
        m.emissive = new THREE.Color(0xfff6e8);
        headMats.add(m);
      }
      matMap.set(src, m);
      return m;
    };

    // body LODs
    this.lodGroups = tpl.lods.map((parts, i) => {
      const g = new THREE.Group();
      for (const { geometry, material } of parts) {
        const mesh = new THREE.Mesh(geometry, mat(material));
        mesh.castShadow = i < 2 && !/glass/i.test(material.name || '');
        mesh.receiveShadow = i === 0;
        g.add(mesh);
      }
      g.visible = i === 0;
      this.body.add(g);
      return g;
    });
    this.lod = 0;

    // wheels: spin groups follow the physics wheel transform; hubs only steer
    this.wheels = [];
    this.hubs = [];
    for (const w of tpl.wheels) {
      const spin = new THREE.Group();
      for (const { geometry, material } of w.spin) {
        const mesh = new THREE.Mesh(geometry, mat(material));
        mesh.castShadow = true;
        spin.add(mesh);
      }
      this.group.add(spin);
      this.wheels.push(spin);
      // rest position (physics overwrites it every frame; remote players' cars keep it)
      const i = this.wheels.length - 1;
      spin.position.set(i % 2 ? -spec.track : spec.track, spec.radius + WHEEL_REST_Y, i < 2 ? spec.wheelBase : -spec.wheelBase);
      const hub = new THREE.Group();
      for (const { geometry, material } of w.hub) hub.add(new THREE.Mesh(geometry, mat(material)));
      hub.position.copy(spin.position);
      this.group.add(hub);
      this.hubs.push(hub);
    }

    // lights without separate meshes on this model: keep the old interface
    if (!this.tailMat) this.tailMat = new THREE.MeshStandardMaterial({ emissive: 0xff1020, emissiveIntensity: 0 });
    this.reverseMat = new THREE.MeshStandardMaterial({ emissive: 0xffffff, emissiveIntensity: 0 });
    this.reverseMesh = new THREE.Object3D();
    this.reverseMesh.visible = false;
    this.body.add(this.reverseMesh);

    // paint: the colour multiplayer reads/sends
    this.bodyMat = this.paintMats[0] || new THREE.MeshStandardMaterial({ color });
    this.setColor(color);

    // driver seat marker (shoulder height of the driver)
    this.driver = new THREE.Object3D();
    this.driver.position.copy(spec.seat);
    this.driver.visible = false;
    this.body.add(this.driver);

    // headlight beams (volumetric, night only)
    const beams = new THREE.Mesh(beamGeometry(spec), shared.beam);
    beams.frustumCulled = false;
    this.body.add(beams);
  }

  // camera distance -> LOD (models without LODs just stay on level 0)
  updateLOD(camPos) {
    if (this.lodGroups.length < 2 || !camPos) return;
    const d = this.group.position.distanceTo(camPos);
    const [a, b] = VehicleModel.LOD_DIST;
    const lod = d < a ? 0 : d < b ? 1 : 2;
    if (lod === this.lod) return;
    this.lodGroups[this.lod].visible = false;
    this.lodGroups[lod].visible = true;
    this.lod = lod;
  }

  setUnderglow() {}

  // Cars without physics (other players' cars): roll the wheels by the distance travelled and steer.
  spinWheels(dist, steer = 0) {
    const a = dist / this.spec.radius;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.userData.spin = (w.userData.spin || 0) + a;
      const st = i < 2 ? steer * 0.5 : 0;
      w.quaternion.setFromEuler(_e.set(w.userData.spin, st, 0, 'YXZ'));
      if (i < 2) this.hubs[i].quaternion.setFromAxisAngle(_Y, st);
    }
  }

  // Brake lights flare when braking (smoothed), reverse lights when backing up.
  setLights(braking, reversing, dt) {
    this._brake += ((braking ? 1 : 0) - this._brake) * Math.min(1, dt * 18);
    this.tailMat.emissiveIntensity = 0.5 + nightLevel * 2.2 + this._brake * (3.5 + nightLevel * 3);
    this.reverseMat.emissiveIntensity = reversing ? 2.5 + nightLevel * 2 : 0;
    for (const m of this.kenneyMats) {
      m.userData.u.uBrake.value = this._brake;
      m.userData.u.uReverse.value = reversing ? 1 : 0;
    }
  }

  // health 0..1, wrecked -> charred
  setDamageLook(health01, wrecked) {
    const k = wrecked ? 0.12 : 0.35 + 0.65 * health01;
    for (const m of this.paintMats) m.color.copy(this.baseColor).multiplyScalar(k);
    for (const m of this.kenneyMats) m.userData.u.uDamage.value = wrecked ? 0.18 : 0.55 + 0.45 * health01;
  }

  setColor(color) {
    this.baseColor.setHex(color);
    this.bodyMat.color.setHex(color);
    for (const m of this.paintMats) m.color.setHex(color);
    for (const m of this.kenneyMats) m.userData.u.uPaint.value.setHex(color);
  }
}
