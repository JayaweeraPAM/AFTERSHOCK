import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

// Turns the imported tank model (Leopard 2 A6, buh-late, CC BY 4.0) into game parts, by node name:
//   body / track.002 -> hull (static) · track / track.001 -> tracks (texture scrolls per side)
//   turret -> turret (yaw)            · gun -> gun (pitch about the trunnions, recoils)
//   "* wheel*" -> running gear (road wheels, sprocket, idler, return rollers; spun per side)
// The model is metre scale with its gun toward -z: it is turned to face +z (game frame: +z forward,
// left = +x) and lifted so the track bottoms sit on the physics wheels' ground line.

const GROUND_Y = -0.7; // chassis-frame ground height at rest (tank wheel setup in the catalog)

function plainGeometry(mesh, matrix) {
  const src = mesh.geometry;
  const geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const a = src.attributes[k];
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    geo.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize));
  }
  geo.setIndex(src.index ? Array.from(src.index.array) : [...Array(geo.attributes.position.count).keys()]);
  geo.applyMatrix4(matrix);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  return geo;
}

function mergeByMaterial(parts) {
  const byMat = new Map();
  for (const p of parts) {
    if (!byMat.has(p.mat)) byMat.set(p.mat, []);
    byMat.get(p.mat).push(p.geo);
  }
  const out = [];
  for (const [material, geos] of byMat) {
    const g = geos.length > 1 ? mergeGeometries(geos) : geos[0];
    g.computeBoundingSphere();
    out.push({ geometry: g, material });
  }
  return out;
}

// LOD0 full, LOD1 ~40 %, LOD2 ~12 % triangles (meshoptimizer, borders locked)
function lods(parts, small = false) {
  const lod0 = mergeByMaterial(parts);
  const simplify = (ratio, err) =>
    lod0.map(({ geometry, material }) => {
      const g = geometry.clone();
      const idx = new Uint32Array(g.index.array);
      const target = Math.max(3, Math.floor((idx.length / 3) * ratio) * 3);
      const [out] = MeshoptSimplifier.simplify(idx, new Float32Array(g.attributes.position.array), 3, target, err, ['LockBorder']);
      g.setIndex(new THREE.BufferAttribute(out, 1));
      return { geometry: g, material };
    });
  return small ? [lod0, lod0, simplify(0.3, 0.05)] : [lod0, simplify(0.4, 0.01), simplify(0.12, 0.04)];
}

// metres of track per texture repeat + which UV axis runs along the track (measured on the mesh)
function trackUV(geo) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const idx = geo.index.array;
  let su = 0, sv = 0, sz = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1];
    const dz = Math.abs(pos.getZ(b) - pos.getZ(a));
    if (dz < 1e-4 || Math.abs(pos.getY(b) - pos.getY(a)) > dz * 0.2) continue; // edges running along the hull
    su += Math.abs(uv.getX(b) - uv.getX(a));
    sv += Math.abs(uv.getY(b) - uv.getY(a));
    sz += dz;
  }
  const axis = su >= sv ? 'u' : 'v';
  const perM = (axis === 'u' ? su : sv) / Math.max(sz, 1e-6);
  return { axis, metresPerRepeat: perM > 1e-4 ? 1 / perM : 1 };
}

export function prepareTank(def, gltf) {
  const scene = gltf.scene;
  const root = new THREE.Group();
  root.add(scene);
  scene.rotation.y = Math.PI; // gun toward +z
  root.updateMatrixWorld(true);

  // ground line from the track bottoms -> lift into the chassis frame
  const trackBox = new THREE.Box3();
  scene.traverse((o) => o.isMesh && /^track(001)?_0$/.test(o.name) && trackBox.expandByObject(o));
  scene.position.y = GROUND_Y - trackBox.min.y;
  root.updateMatrixWorld(true);

  const hull = [], turret = [], gun = [], tracks = { L: [], R: [] }, wheels = [];
  const box = new THREE.Box3();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.name.replace(/_0$/, '');
    const geo = plainGeometry(o, o.matrixWorld);
    const mat = o.material;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const c = bb.getCenter(new THREE.Vector3());
    if (/wheel/.test(name)) {
      geo.translate(-c.x, -c.y, -c.z);
      wheels.push({ name, geo, mat, centre: c, radius: (bb.max.y - bb.min.y) / 2, side: c.x > 0 ? 'L' : 'R' });
    } else if (name === 'turret') turret.push({ geo, mat });
    else if (name === 'gun') gun.push({ geo, mat });
    else if (name === 'track' || name === 'track001') tracks[c.x > 0 ? 'L' : 'R'].push({ geo, mat });
    else hull.push({ geo, mat });
    if (name === 'body' || name === 'turret' || /^track(001)?$/.test(name)) box.union(bb);
  });
  if (!turret.length || !gun.length || !hull.length || wheels.length < 8) throw new Error(`${def.id}: unexpected model structure`);

  // turret ring centre: footprint of the turret's lowest band of vertices
  const tGeo = turret[0].geo;
  tGeo.computeBoundingBox();
  const tMinY = tGeo.boundingBox.min.y;
  const ring = new THREE.Box3();
  const tp = tGeo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < tp.count; i++) if (v.fromBufferAttribute(tp, i).y < tMinY + 0.12) ring.expandByPoint(v);
  const ringC = ring.getCenter(new THREE.Vector3());
  const turretPivot = new THREE.Vector3(0, tMinY, ringC.z);

  // gun: axis height from the barrel tube near the muzzle; trunnions just behind the mantlet
  const gGeo = gun[0].geo;
  gGeo.computeBoundingBox();
  const gb = gGeo.boundingBox;
  const gp = gGeo.attributes.position;
  const tube = new THREE.Box3();
  for (let i = 0; i < gp.count; i++) if (v.fromBufferAttribute(gp, i).z > gb.max.z - 1.2) tube.expandByPoint(v);
  const axis = tube.getCenter(new THREE.Vector3());
  const gunWorld = new THREE.Vector3(axis.x, axis.y, gb.min.z + def.tank.trunnionFromBreech);
  const gunPivot = gunWorld.clone().sub(turretPivot); // in turret space
  const muzzle = new THREE.Vector3(axis.x, axis.y, gb.max.z + 0.1).sub(gunWorld); // in gun space

  // move parts into their pivot frames
  for (const p of turret) p.geo.translate(-turretPivot.x, -turretPivot.y, -turretPivot.z);
  for (const p of gun) p.geo.translate(-gunWorld.x, -gunWorld.y, -gunWorld.z);

  const uv = trackUV(tracks.L[0].geo);
  const spec = {
    id: def.id,
    name: def.name,
    def,
    size: [box.max.x - box.min.x, 0, box.max.z - box.min.z],
    cabin: [0, 0, 0],
    cabinZ: 0,
    wheelBase: def.tank.wheelBase,
    track: def.tank.trackHalf,
    radius: def.wheelOpts.radius,
    wheelOpts: def.wheelOpts,
    mass: def.mass,
    engine: def.engine,
    maxSpeed: def.maxSpeed,
    brake: def.brake,
    grip: def.grip,
    seat: new THREE.Vector3(0.5, 0.5, 0.6), // inside the hull (crew is not visible)
    lampY: 0.6,
    bottom: GROUND_Y,
    top: box.max.y,
    kenney: false,
    tank: { ...def.tank, trackScrollAxis: uv.axis, trackTexLength: uv.metresPerRepeat },
  };
  // collision box: hull footprint, from the belly to the turret roof (Vehicle: BODY_BOTTOM -0.3 + 2*halfH)
  const halfH = (box.max.y - def.tank.collisionTopTrim + 0.3) / 2;
  spec.size[1] = spec.cabin[1] = halfH;
  spec.size[0] = Math.min(spec.size[0], 3.8);

  return {
    def,
    spec,
    tank: true,
    hull: lods(hull),
    turret: lods(turret),
    gun: [mergeByMaterial(gun), mergeByMaterial(gun), lods(gun)[2]],
    barrel: [[], [], []],
    tracks: ['L', 'R'].map((side) => ({ side, lods: lods(tracks[side]) })),
    wheels: wheels.map((w) => ({ side: w.side, radius: w.radius, centre: w.centre, lods: lods([w], true) })),
    turretPivot,
    gunPivot,
    muzzle,
    lods: null,
  };
}
