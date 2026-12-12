import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { prepareTank } from './tank/TankLibrary.js';

// Real 3D vehicle models (GLB), normalized to the game's vehicle frame and fitted to the physics:
//   +z forward, +y up, left = +x, chassis origin midway between the axles.
// Each model's wheels are found by node name, measured, and become the physics wheel radius /
// wheelbase / track, so the visual wheels sit exactly where the RaycastVehicle wheels are.
// Sources: public/models/vehicles/CREDITS.md

const BASE = `${import.meta.env.BASE_URL}models/vehicles/`;
export const WHEEL_REST_Y = -0.59; // physics wheel centre at rest, relative to the chassis origin (minus radius)

// mass kg, engine (force units used by Vehicle), maxSpeed m/s, brake (x base), grip (front tyre friction)
// traffic: relative spawn weight for NPC traffic (0 = never), select: offered in the garage
export const VEHICLE_CATALOG = [
  { id: 'concept', name: 'Concept GT', cls: 'Supercar', file: 'concept.glb', kenney: false, length: 4.55, mass: 1350, engine: 6400, maxSpeed: 64, brake: 1.3, grip: 3.0, traffic: 0.6, select: true, lod: true },
  { id: 'ferrari', name: 'Italia 458', cls: 'Supercar', file: 'ferrari.glb', kenney: false, length: 4.53, mass: 1380, engine: 7000, maxSpeed: 70, brake: 1.4, grip: 3.15, traffic: 0.5, select: true, lod: true },
  { id: 'sedan', name: 'Sedan', cls: 'Sedan', file: 'sedan.glb', length: 4.7, mass: 1300, engine: 3500, maxSpeed: 43, brake: 1, grip: 2.6, traffic: 6, select: true },
  { id: 'sedan-sports', name: 'Sport Sedan', cls: 'Sports sedan', file: 'sedan-sports.glb', length: 4.7, mass: 1450, engine: 4900, maxSpeed: 53, brake: 1.15, grip: 2.8, traffic: 3, select: true },
  { id: 'hatchback-sports', name: 'Hot Hatch', cls: 'Hatchback', file: 'hatchback-sports.glb', length: 4.25, mass: 1150, engine: 4100, maxSpeed: 48, brake: 1.1, grip: 2.75, traffic: 4, select: true },
  { id: 'suv', name: 'SUV', cls: 'SUV', file: 'suv.glb', length: 4.75, mass: 1950, engine: 4700, maxSpeed: 41, brake: 1, grip: 2.5, traffic: 4, select: true },
  { id: 'suv-luxury', name: 'Luxury SUV', cls: 'SUV', file: 'suv-luxury.glb', length: 4.95, mass: 2150, engine: 5600, maxSpeed: 46, brake: 1.1, grip: 2.55, traffic: 3, select: true },
  { id: 'truck', name: 'Pickup', cls: 'Pickup truck', file: 'truck.glb', length: 5.3, mass: 2150, engine: 4900, maxSpeed: 39, brake: 0.95, grip: 2.45, traffic: 3, select: true },
  { id: 'truck-flat', name: 'Flatbed Pickup', cls: 'Pickup truck', file: 'truck-flat.glb', length: 5.4, mass: 2300, engine: 4700, maxSpeed: 36, brake: 0.95, grip: 2.4, traffic: 1.5, select: true },
  { id: 'van', name: 'Van', cls: 'Van', file: 'van.glb', length: 5.0, mass: 1950, engine: 4100, maxSpeed: 36, brake: 0.95, grip: 2.4, traffic: 3, select: true },
  { id: 'delivery', name: 'Box Truck', cls: 'Truck', file: 'delivery.glb', length: 6.2, mass: 3200, engine: 6200, maxSpeed: 31, brake: 0.9, grip: 2.35, traffic: 1.5, select: true },
  { id: 'delivery-flat', name: 'Stake Truck', cls: 'Truck', file: 'delivery-flat.glb', length: 6.2, mass: 3000, engine: 6000, maxSpeed: 32, brake: 0.9, grip: 2.35, traffic: 1, select: true },
  { id: 'taxi', name: 'Taxi', cls: 'Sedan', file: 'taxi.glb', length: 4.75, mass: 1350, engine: 3600, maxSpeed: 43, brake: 1, grip: 2.6, traffic: 3, select: true, fixedPaint: true },
  { id: 'police', name: 'Police Cruiser', cls: 'Police', file: 'police.glb', length: 4.9, mass: 1550, engine: 5400, maxSpeed: 52, brake: 1.15, grip: 2.75, traffic: 0, select: true, fixedPaint: true, siren: true },
  { id: 'ambulance', name: 'Ambulance', cls: 'Emergency', file: 'ambulance.glb', length: 6.0, mass: 2900, engine: 6000, maxSpeed: 38, brake: 0.95, grip: 2.4, traffic: 0.6, select: true, fixedPaint: true, siren: true },
  { id: 'firetruck', name: 'Fire Truck', cls: 'Emergency', file: 'firetruck.glb', length: 7.4, mass: 4800, engine: 9000, maxSpeed: 30, brake: 0.85, grip: 2.3, traffic: 0.3, select: true, fixedPaint: true, siren: true },
  { id: 'garbage-truck', name: 'Garbage Truck', cls: 'Truck', file: 'garbage-truck.glb', length: 7.0, mass: 4600, engine: 8500, maxSpeed: 27, brake: 0.85, grip: 2.3, traffic: 0.6, select: true, fixedPaint: true },
  { id: 'race', name: 'Track Racer', cls: 'Race car', file: 'race.glb', length: 4.5, mass: 950, engine: 6600, maxSpeed: 68, brake: 1.4, grip: 3.2, traffic: 0, select: true },
  // Main battle tank (tracked): own physics tuning (Vehicle._applyTankControls), gunnery, server-side damage
  {
    id: 'leopard2', name: 'Leopard 2A6', cls: 'Main battle tank', file: 'leopard2a6.glb', kenney: false, tank: {
      pivotRate: 0.8, yawResponse: 0.55, maxReverse: 8, traverseRate: 0.85, elevRate: 0.45,
      minElev: -0.157, maxElev: 0.35, recoilImpulse: 15000, recoilLength: 0.42,
      trunnionFromBreech: 0.9, wheelBase: 2.6, trackHalf: 1.3, collisionTopTrim: 0.75, trackScrollSign: 1,
    },
    wheelOpts: { radius: 0.45, suspensionStiffness: 55, dampingRelaxation: 3.6, dampingCompression: 5.5, maxSuspensionTravel: 0.25, rollInfluence: 0.02, maxSuspensionForce: 4e6 },
    mass: 16000, engine: 26000, maxSpeed: 19, brake: 1.6, grip: 3.6, traffic: 0, select: true, fixedPaint: true, lod: true,
  },
  { id: 'race-future', name: 'Hypercar', cls: 'Race car', file: 'race-future.glb', length: 4.6, mass: 1000, engine: 7200, maxSpeed: 72, brake: 1.45, grip: 3.3, traffic: 0, select: true },
];
// names used by existing game code (missions, police) -> models
export const VEHICLE_ALIASES = { compact: 'hatchback-sports', sports: 'ferrari' };

const templates = new Map();
let loading = null;

export function loadVehicles(onProgress) {
  if (loading) return loading;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  loading = Promise.all([
    MeshoptSimplifier.ready,
    ...VEHICLE_CATALOG.map((def) =>
      loader.loadAsync(BASE + def.file).then((gltf) => {
        onProgress?.(++done / VEHICLE_CATALOG.length);
        return [def, gltf];
      }),
    ),
  ]).then(([, ...list]) => {
    for (const [def, gltf] of list) templates.set(def.id, def.tank ? prepareTank(def, gltf) : prepare(def, gltf));
    return templates;
  });
  return loading;
}

export function getVehicleTemplate(id) {
  return templates.get(VEHICLE_ALIASES[id] || id) || null;
}

// ---------------------------------------------------------------------------------------------------
const WHEEL_RE = /wheel/i;
const NOT_WHEEL_RE = /steering/i;
const HUB_RE = /brakepad|caliper|^brake$/i; // steer with the wheel but don't spin
const INTERIOR_RE = /^(Interior|Engine)|Pedal|Floormat|^(leather|carpet|interior_\w+|steering_wheel)$/i; // dropped from the far LODs

function isWheelRoot(o) {
  if (!WHEEL_RE.test(o.name) || NOT_WHEEL_RE.test(o.name)) return false;
  for (let p = o.parent; p; p = p.parent) if (WHEEL_RE.test(p.name) && !NOT_WHEEL_RE.test(p.name)) return false;
  return true;
}

function prepare(def, gltf) {
  const root = new THREE.Group();
  const model = gltf.scene;
  root.add(model);
  root.updateMatrixWorld(true);
  // glTF is y-up; make the car's long axis z
  const b0 = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  if (b0.x > b0.z) {
    model.rotation.y = Math.PI / 2;
    root.updateMatrixWorld(true);
  }

  // the four wheels: front = larger z, left = larger x (after making +z the front)
  let wheels = [];
  model.traverse((o) => {
    if (isWheelRoot(o)) wheels.push(o);
  });
  const centre = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  // extra wheels (e.g. a spare on the tailgate) are body parts: keep the 4 nearest the road
  if (wheels.length > 4) {
    wheels = wheels.sort((a, b) => centre(a).y - centre(b).y).slice(0, 4); // (already y-up here)
  }
  if (wheels.length !== 4) throw new Error(`${def.id}: expected 4 wheels, found ${wheels.length}`);
  // make the front face +z: the car's front is where the hood / head lights are; for these models the
  // front axle is the one nearer the long end with the lights. Use name hints first, else assume +z.
  const named = (re) => wheels.filter((w) => re.test(w.name));
  const fronts = named(/front|_f[lr]$/i);
  if (fronts.length === 2) {
    const fz = (centre(fronts[0]).z + centre(fronts[1]).z) / 2;
    const rz = wheels.filter((w) => !fronts.includes(w)).reduce((s, w) => s + centre(w).z, 0) / 2;
    if (fz < rz) {
      model.rotation.y += Math.PI; // front was -z
      root.updateMatrixWorld(true);
    }
  }

  // scale to the real-world length
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const s = def.length / size.z;
  model.scale.multiplyScalar(s);
  root.updateMatrixWorld(true);

  // wheel centres / radius
  const wc = wheels.map((w) => centre(w));
  const wBox = new THREE.Box3().setFromObject(wheels[0]);
  const radius = (wBox.max.y - wBox.min.y) / 2;
  const order = [...wheels.keys()].sort((a, b) => wc[b].z - wc[a].z); // front first
  const front = order.slice(0, 2).sort((a, b) => wc[b].x - wc[a].x); // left (+x) first
  const rear = order.slice(2).sort((a, b) => wc[b].x - wc[a].x);
  const idx = [front[0], front[1], rear[0], rear[1]]; // FL FR RL RR, like the physics
  wheels = idx.map((i) => wheels[i]);
  const centres = idx.map((i) => wc[i]);
  const zF = (centres[0].z + centres[1].z) / 2;
  const zR = (centres[2].z + centres[3].z) / 2;
  const track = (Math.abs(centres[0].x - centres[1].x) + Math.abs(centres[2].x - centres[3].x)) / 4;

  // move the car: x centred, axle midpoint at z=0, wheel centres at the physics rest height
  box.setFromObject(model);
  const wheelY = (centres[0].y + centres[2].y) / 2;
  const offset = new THREE.Vector3(-(box.min.x + box.max.x) / 2, radius + WHEEL_REST_Y - wheelY, -(zF + zR) / 2);
  model.position.add(offset);
  root.updateMatrixWorld(true);
  for (const c of centres) c.add(offset);
  box.setFromObject(model);

  // split into: static body (per material), wheel spin parts, wheel hub parts
  const wheelOf = new Map();
  wheels.forEach((w, i) => w.traverse((o) => wheelOf.set(o, i)));
  const bodyParts = []; // { geo, mat, interior }
  const wheelParts = wheels.map(() => ({ spin: [], hub: [] }));
  const m4 = new THREE.Matrix4();
  model.traverse((o) => {
    if (!o.isMesh) return;
    const wi = wheelOf.get(o);
    // plain float copies (the GLB is quantized / interleaved by meshopt; transforms get baked in below)
    const src = o.geometry;
    const geo = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) if (src.attributes[k]) geo.setAttribute(k, plain(src.attributes[k]));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    geo.setIndex(src.index ? Array.from(src.index.array) : [...Array(geo.attributes.position.count).keys()]);
    if (wi === undefined) {
      geo.applyMatrix4(o.matrixWorld);
      let interior = false;
      for (let p = o; p && p !== model; p = p.parent) if (INTERIOR_RE.test(p.name)) interior = true;
      bodyParts.push({ geo, mat: o.material, interior, name: o.name });
    } else {
      // wheel-local: centred on the wheel, axes aligned with the chassis
      geo.applyMatrix4(m4.copy(o.matrixWorld)).translate(-centres[wi].x, -centres[wi].y, -centres[wi].z);
      (HUB_RE.test(o.name) ? wheelParts[wi].hub : wheelParts[wi].spin).push({ geo, mat: o.material });
    }
  });

  const kenney = def.kenney !== false;
  const lods = buildLods(bodyParts, def.lod);
  const wheelMeshes = wheelParts.map((p) => ({ spin: mergeByMaterial(p.spin), hub: mergeByMaterial(p.hub) }));

  // physics spec derived from the model
  const top = box.max.y;
  const halfH = (top - -0.3) / 2;
  const spec = {
    id: def.id,
    name: def.name,
    def,
    size: [box.max.x - box.min.x, halfH, box.max.z - box.min.z],
    cabin: [(box.max.x - box.min.x) * 0.9, halfH, (box.max.z - box.min.z) * 0.5],
    cabinZ: 0,
    wheelBase: (zF - zR) / 2,
    track,
    radius,
    mass: def.mass,
    engine: def.engine,
    maxSpeed: def.maxSpeed,
    brake: def.brake,
    grip: def.grip,
    // driver's shoulders (seat marker used by characters), head lamps (beams)
    seat: new THREE.Vector3(track * 0.55, box.min.y + (top - box.min.y) * (kenney ? 0.6 : 0.68), (zF + zR) / 2 + (zF - zR) * (kenney ? 0.05 : -0.02)),
    lampY: box.min.y + (top - box.min.y) * (kenney ? 0.3 : 0.38),
    bottom: box.min.y,
    top,
    kenney,
  };
  return { def, spec, lods, wheels: wheelMeshes };
}

function plain(attr) {
  const n = attr.count;
  const size = attr.itemSize;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = attr.getComponent(i, c);
  return new THREE.BufferAttribute(out, size);
}

function mergeByMaterial(parts) {
  const byMat = new Map();
  for (const p of parts) {
    if (!byMat.has(p.mat)) byMat.set(p.mat, []);
    byMat.get(p.mat).push(p.geo);
  }
  const out = [];
  for (const [mat, geos] of byMat) {
    const g = mergeGeometries(geos);
    if (!g) continue;
    g.computeBoundingSphere();
    out.push({ geometry: g, material: mat });
  }
  return out;
}

// LOD0 everything; LOD1 without interior, ~35% triangles; LOD2 ~12%
function buildLods(parts, wantLod) {
  const lod0 = mergeByMaterial(parts);
  if (!wantLod) return [lod0];
  const ext = parts.filter((p) => !p.interior);
  const simplify = (list, ratio, err) =>
    list.map(({ geometry, material }) => {
      const g = geometry.clone();
      const idx = new Uint32Array(g.index.array);
      const target = Math.max(3, Math.floor((idx.length / 3) * ratio) * 3);
      const [out] = MeshoptSimplifier.simplify(idx, new Float32Array(g.attributes.position.array), 3, target, err, ['LockBorder']);
      g.setIndex(new THREE.BufferAttribute(out, 1));
      return { geometry: g, material };
    });
  const ext0 = mergeByMaterial(ext);
  return [lod0, simplify(ext0, 0.35, 0.01), simplify(ext0, 0.12, 0.04)];
}
