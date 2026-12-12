// Dev-only character viewer (npm run dev -> /character-viewer.html). Shows every player character
// side by side with the real game classes, so each animation state, the weapon IK and the LODs
// can be checked in isolation.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadCharacters, CHARACTERS } from './CharacterLibrary.js';
import { CharacterModel } from './CharacterModel.js';
import { VehicleModel, VEHICLE_TYPES, registerVehicleTypes } from '../vehicles/VehicleModel.js';
import { loadVehicles } from '../vehicles/VehicleLibrary.js';
import { CrowdRenderer } from './CrowdRenderer.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2f38);
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(3, 6, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x4a4f58, roughness: 0.9 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 400);
camera.position.set(0, 1.4, 6.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 0);
CharacterModel.camera = camera;

const params = new URLSearchParams(location.search);
let mode = params.get('state') || 'idle';
let speed = 0;
let t = 0;

await Promise.all([loadCharacters(), loadVehicles()]);
registerVehicleTypes();
const chars = CHARACTERS.map((c, i) => {
  const m = new CharacterModel(c.id);
  m.group.position.x = (i - 1) * 1.6;
  scene.add(m.group);
  return m;
});
const cars = [];

// NPC crowd (GPU-skinned instances) with one pedestrian per activity + a cop + an AI driver
const crowd = new CrowdRenderer(scene, 16, 4);
crowd.civilianSlots = 12;
const NPC_ACTS = [
  ['walk', null], ['idle', null], ['activity', 'phone'], ['activity', 'smoke'], ['chat', 'talk'], ['chat', 'listen'],
  ['activity', 'browse'], ['activity', 'loiter'],
];
const npcs = NPC_ACTS.map(([state, act], i) => {
  const ped = { pos: new THREE.Vector3((i % 4) * 1.5 - 2.25, 0, i < 4 ? 0 : -2.2), yaw: 0, fall: 0, state, act, flee: 0, role: 'civ', alive: true };
  crowd.setColors(i, null);
  crowd.slotType[i] = crowd.typeIndex[i % 2 ? 'rpm' : 'male_adult_01'];
  return ped;
});
const cop = { pos: new THREE.Vector3(3.6, 0, -1), yaw: -0.6, fall: 0, state: 'chase', aim: 1, flee: 0, role: 'cop', alive: true };
crowd.setColors(12, null);
npcs.push(cop);
const npcIdx = [0, 1, 2, 3, 4, 5, 6, 7, 12];
const npcCar = { id: 3, driver: 'ai', state: 'ok', homeRole: null, model: new VehicleModel(VEHICLE_TYPES.sedan, 0x2f7a46) };
npcCar.model.group.position.set(-5, 0.55, -1);
npcCar.model.group.rotation.y = 0.5;
scene.add(npcCar.model.group);
const setCrowdVisible = (on) => {
  for (const ty of crowd.types) for (const l of ty.meshes) l.mesh.visible = on;
  crowd.guns.visible = on;
  npcCar.model.group.visible = on;
};

const MODES = ['npc crowd', 'idle', 'walk', 'run', 'sprint', 'jump', 'aim pistol', 'aim smg', 'shoot smg', 'punch', 'enter car', 'drive', 'exit car', 'hands up', 'dead', 'lod far'];
const ui = document.getElementById('ui');
for (const name of MODES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => setMode(name);
  ui.appendChild(b);
}

function setMode(name) {
  mode = name;
  t = 0;
  for (const b of ui.children) b.classList.toggle('on', b.textContent === name);
  for (const c of cars) scene.remove(c.group);
  cars.length = 0;
  chars.forEach((m, i) => {
    if (m.inVehicle) m.exitVehicle(false);
    m.group.position.set((i - 1) * (name.includes('car') || name === 'drive' ? 3.2 : 1.6), 0, 0);
    m.group.rotation.set(0, 0, 0);
    m.setWeapon(name.includes('smg') ? 'smg' : name.includes('pistol') ? 'pistol' : null);
    if (name === 'enter car' || name === 'drive') {
      const car = new VehicleModel(VEHICLE_TYPES.sedan, [0xb02a2a, 0x2a5bb0, 0xe0e0e0][i]);
      car.group.position.copy(m.group.position).setY(0.55);
      scene.add(car.group);
      cars.push(car);
      m.enterVehicle(car, name === 'enter car');
    }
  });
  const npc = name === 'npc crowd';
  setCrowdVisible(npc);
  for (const m of chars) m.group.visible = !npc;
  const far = name === 'lod far';
  camera.position.set(0, far ? 3 : 1.4, far ? 60 : name.includes('car') || name === 'drive' ? 9 : 6.5);
  controls.target.set(0, 1, 0);
}
setMode(mode);

const info = document.getElementById('info');
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  t += dt;
  speed = { walk: 1.6, run: 4.5, sprint: 8.5 }[mode] ?? 0;
  chars.forEach((m) => {
    const airborne = mode === 'jump' && t % 1.6 < 0.8;
    m.animate(dt, speed, !airborne);
    if (mode.startsWith('aim') || mode === 'shoot smg') m.aimPose(Math.sin(t * 0.8) * 0.35, mode.includes('smg'));
    if (mode === 'shoot smg' && t % 0.12 < dt) m.shoot();
    if (mode === 'punch') m.punchPose((t * 2) % 1);
    if (mode === 'hands up') m.handsUp();
    if (mode === 'dead') m.deadPose();
    if (mode === 'drive') m.setSteer(Math.sin(t * 0.9));
    m.applyPose();
  });
  if (mode === 'npc crowd') {
    npcs.forEach((p, k) => crowd.set(npcIdx[k], p));
    crowd.drivers([npcCar]);
    crowd.commit();
  }
  controls.update();
  renderer.render(scene, camera);
  info.textContent = `${mode}  |  ${chars.map((m) => `${m.look}: ${m.state} LOD${m.lod}`).join('   ')}  |  ${renderer.info.render.triangles} tris`;
});

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
window.viewer = { chars, setMode, camera, controls, crowd, npcs };
