import * as THREE from 'three';
import { CharacterModel } from './characters/CharacterModel.js';
import { VehicleModel, VEHICLE_TYPES, CAR_COLORS } from './vehicles/VehicleModel.js';
import * as CANNON from 'cannon-es';
import { Input } from './utils/Input.js';
import { Multiplayer } from './net/Multiplayer.js';
import { Events } from './utils/Events.js';
import { GROUPS } from './utils/constants.js';
import { Physics } from './world/Physics.js';
import { City } from './world/City.js';
import { Environment } from './world/Environment.js';
import { RoadNetwork } from './world/RoadNetwork.js';
import { TrafficLights } from './world/TrafficLights.js';
import { Effects } from './world/Effects.js';
import { Pickups } from './world/Pickups.js';
import { PostProcessing } from './world/PostProcessing.js';
import { Player } from './player/Player.js';
import { Weapons } from './player/Weapons.js';
import { CameraController } from './player/CameraController.js';
import { VehicleManager } from './vehicles/VehicleManager.js';
import { PedestrianManager } from './npc/PedestrianManager.js';
import { Hud } from './ui/Hud.js';
import { WantedSystem } from './police/WantedSystem.js';
import { PoliceManager } from './police/PoliceManager.js';
import { MissionManager } from './missions/MissionManager.js';
import { Minimap } from './ui/Minimap.js';
import { Menu } from './ui/Menu.js';
import { writeSave, readSave, applySave } from './utils/SaveSystem.js';
import { CITY } from './utils/constants.js';
import { PlanarReflection } from './world/WetSurface.js';
import { Rain } from './world/Rain.js';
import { SkidMarks } from './world/SkidMarks.js';
import { RemoteControl } from './utils/RemoteControl.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { MusicPlayer } from './audio/MusicPlayer.js';
import { MusicWidget } from './ui/MusicWidget.js';
import { TankGun } from './vehicles/tank/TankGun.js';
import { TankHud } from './vehicles/tank/TankHud.js';
import { HeroManager } from './heroes/HeroController.js';
import { Beach } from './world/Beach.js';

const _imp = new CANNON.Vec3();
const _v = new THREE.Vector3();
const RESPAWN_DELAY = 4;

// Low is tuned for integrated GPUs: 75% render scale, small shadow map, no reflections / post FX,
// fewer rain streaks, trees don't cast shadows.
const QUALITY = {
  low: { label: 'Low (iGPU)', pixelRatio: 0.75, shadowMap: 1024, shadowRange: 42, reflections: false, post: false, ao: false, planar: 0, rain: 0.3, treeShadows: false, lampLights: 2 },
  medium: { label: 'Medium', pixelRatio: 1, shadowMap: 2048, shadowRange: 60, reflections: true, post: true, ao: false, planar: 0.35, rain: 0.6, treeShadows: true, lampLights: 3 },
  high: { label: 'High', pixelRatio: 1.5, shadowMap: 4096, shadowRange: 75, reflections: true, post: true, ao: false, planar: 0.5, rain: 1, treeShadows: true, lampLights: 4 },
  ultra: { label: 'Ultra', pixelRatio: 2, shadowMap: 4096, shadowRange: 80, reflections: true, post: true, ao: false, planar: 0.7, rain: 1, treeShadows: true, lampLights: 5 },
};

// Integrated / mobile GPU detection (used to pick the default quality).
function detectIntegratedGPU() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER)) || '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return /intel|iris|uhd|hd graphics|radeon\(tm\) graphics|radeon graphics|vega \d|apple m\d|adreno|mali|powervr|swiftshader|llvmpipe/i.test(name);
  } catch {
    return false;
  }
}
const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

// Time-of-day modes (hour = locked time, null = running day/night cycle)
const TIME_MODES = {
  cycle: { label: 'Day/night cycle', hour: null },
  morning: { label: 'Always morning', hour: 8.3 },
  noon: { label: 'Always noon', hour: 12.5 },
  sunset: { label: 'Always sunset', hour: 18.15 },
  night: { label: 'Always night', hour: 22.4 },
};

// 3x3 named districts over the city grid
const DISTRICTS = [
  ['HARBOR', 'OLD TOWN', 'WESTGATE'],
  ['NEON ROW', 'DOWNTOWN', 'UPTOWN'],
  ['DOCKLANDS', 'MIDTOWN', 'HILLCREST'],
];
function districtName(p) {
  const i = Math.max(0, Math.min(2, Math.floor(((p.x - CITY.origin) / CITY.size) * 3)));
  const j = Math.max(0, Math.min(2, Math.floor(((p.z - CITY.origin) / CITY.size) * 3)));
  return DISTRICTS[i][j];
}

export class Game {
  constructor(container) {
    // integrated GPUs skip the (expensive) default-framebuffer MSAA
    const renderer = new THREE.WebGLRenderer({ antialias: !detectIntegratedGPU(), powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.info.autoReset = false; // count all passes of a frame (reset manually)
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.2, 1500);
    CharacterModel.camera = this.camera; // character LOD
    VehicleModel.camera = this.camera; // vehicle LOD

    this.events = new Events();
    this.input = new Input(renderer.domElement);
    this.physics = new Physics();
    this.camera.layers.enable(1); // ground surfaces (excluded from the reflection pass)
    this.environment = new Environment(this.scene, renderer);
    this.settings = { rain: true, ...JSON.parse(localStorage.getItem('streetline.settings') || '{}') };
    // migrate the old night on/off setting to a time mode
    if (!TIME_MODES[this.settings.time]) this.settings.time = this.settings.night === false ? 'cycle' : 'night';
    this.environment.setWeather(this.settings.rain);
    this._applyTimeMode(true);
    this.reflection = new PlanarReflection(renderer);
    this.city = new City(this.scene, this.physics, 1337, Math.min(8, renderer.capabilities.getMaxAnisotropy()), this.reflection);
    this.city.initLampLights(this.scene, 3);
    // beach + ocean around the city (the city itself is unchanged)
    this.beach = new Beach(this.scene);
    // window glass reflects the city: the city group is drawn into the environment's reflection cube
    this.environment.cityRoots.add(this.city.group);
    this.environment.cityMaterial = this.city.buildingMaterial;
    // night "character light": a soft, short-range fill on the camera side of the player so the character
    // reads against dark streets (lamps light the side facing them; the camera usually sees the other side)
    this.charFill = new THREE.PointLight(0xdfe6ff, 0, 7, 2);
    this.scene.add(this.charFill);
    this.rain = new Rain(this.scene);
    this.post = new PostProcessing(renderer, this.scene, this.camera);
    this.network = new RoadNetwork(this.city);
    this.lights = new TrafficLights(this.scene, this.network);
    this.effects = new Effects(this.scene);
    this.tankGun = new TankGun(this);
    this.skidMarks = new SkidMarks(this.scene);
    this.pickups = new Pickups(this);

    this.money = 500;
    const spawn = new THREE.Vector3(9, 0.5, 20); // sidewalk next to the central intersection
    this.player = new Player(this.scene, this.physics, this.input, spawn, this.events);
    this.weapons = new Weapons(this);
    // superheroes (optional layer; off = the normal game)
    this.heroes = new HeroManager(this);
    this.cameraController = new CameraController(this.camera, this.input, this.physics);
    this.vehicles = new VehicleManager(this, this.network, this.lights);
    this.npcs = new PedestrianManager(this);
    this.wanted = new WantedSystem(this);
    this.police = new PoliceManager(this);
    this.hud = new Hud();
    this.missions = new MissionManager(this);
    this.minimap = new Minimap(this);
    // audio: synthesized effects + soundtrack from the music/ folder
    this.audio = new AudioEngine();
    this.music = new MusicPlayer(this.audio);
    this.musicWidget = new MusicWidget(document.getElementById('hud'), this.music, this.audio);
    const unlock = () => {
      this.audio.unlock();
      this.music.start();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.menu = new Menu(this);
    this.remote = new RemoteControl(this);
    this.multiplayer = new Multiplayer(this);
    this.tankHud = new TankHud();
    this._spawnParkedTank();
    this.stats = { kills: 0, copsKilled: 0, missionsPassed: 0 };
    this.bustedTimer = 0;
    this.respawnTimer = 0;
    this._placeFixedPickups();

    this._wireEvents();
    const saved = localStorage.getItem('streetline.quality');
    this.integratedGPU = detectIntegratedGPU();
    this.autoQuality = !QUALITY[saved];
    this.setQuality(QUALITY[saved] ? saved : this.integratedGPU ? 'low' : 'high', false);
    this._perf = { time: 0, frames: 0, settle: 3 };
    this.clock = new THREE.Clock();
    window.addEventListener('resize', () => this.onResize());

    // pause when the mouse capture is released (Esc) during play
    this.input.onUnlock = () => {
      if (!this.paused) this.pause();
    };
    this.paused = true;
    this.menu.show('title');
  }

  // ---- menus / save -------------------------------------------------------
  get qualityLabel() {
    return QUALITY[this.quality].label;
  }

  cycleQuality() {
    const next = QUALITY_ORDER[(QUALITY_ORDER.indexOf(this.quality) + 1) % QUALITY_ORDER.length];
    this.autoQuality = false;
    localStorage.setItem('streetline.quality', next);
    this.setQuality(next);
  }

  pause() {
    this.paused = true;
    this.menu.show('pause');
    if (document.pointerLockElement) document.exitPointerLock?.();
  }

  // Garage: spawn the chosen model beside the player (replacing the previous garage car) and drive it.
  spawnPlayerVehicle(id) {
    const player = this.player;
    if (player.dead || player.arrested || !VEHICLE_TYPES[id]) return;
    const Vehicle = this.vehicles.vehicles[0]?.constructor;
    if (!Vehicle) return;
    let color = this._garageColor ?? CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    if (player.vehicle) {
      color = player.vehicle.model.baseColor.getHex();
      player.exitVehicle();
    }
    this._garageColor = color;
    const old = this._garageCar;
    if (old) {
      old.removeFromWorld();
      this.scene.remove(old.model.group);
      this.vehicles.vehicles.splice(this.vehicles.vehicles.indexOf(old), 1);
    }
    const v = new Vehicle(this, id, color);
    v.homeRole = 'garage';
    this.vehicles.vehicles.push(v);
    const yaw = player.facing;
    const pos = player.position.clone();
    pos.x += Math.sin(yaw) * 1.5;
    pos.z += Math.cos(yaw) * 1.5;
    v.place(pos, yaw, color);
    this._garageCar = v;
    player.enterVehicle(v);
    this.events.emit('enterVehicle', { vehicle: v, stolen: false });
    this.hud?.toast?.(`🚗 ${v.spec.name}`, 2);
  }

  resume() {
    this.menu.hide();
    this.paused = false;
    this.clock.getDelta();
    const p = this.renderer.domElement.requestPointerLock?.();
    if (p && p.catch) p.catch(() => {});
  }

  save(auto = false) {
    const ok = writeSave(this);
    if (auto && ok) this.hud.toast('Progress saved', 1.5);
    return ok;
  }

  loadGame() {
    applySave(this, readSave());
    this.resume();
  }

  newGame() {
    const p = this.player;
    this.missions.fail('');
    if (p.vehicle) p.exitVehicle();
    this.wanted.clear();
    this.money = 500;
    p.revive(new THREE.Vector3(9, 0.5, 20), 0);
    p.armor = 0;
    this.weapons.ammo = { pistol: { mag: 12, reserve: 72 }, smg: { mag: 30, reserve: 150 } };
    this.weapons.select('pistol');
    this.environment.hour = 16.5;
    this.environment.refreshEnvironment();
    this.missions.completed = new Set();
    this.stats = { kills: 0, copsKilled: 0, missionsPassed: 0 };
    this.cameraController.yaw = Math.PI;
    this.cameraController.smoothTarget = null;
    this.resume();
    this.hud.banner('AFTERSHOCK', 'Walk into a yellow marker to start a mission', '#f2c14e', 4);
  }

  _placeFixedPickups() {
    const pk = this.pickups;
    const h = this.city.hospital;
    if (h) pk.spawnFixed('health', h.spawn.clone().setX(h.spawn.x + 1.2).setZ(h.spawn.z + 4), 50, 30);
    // a few health/armor spots around town (on sidewalks)
    const spots = [
      [5, 5, 'armor', 50], [2, 2, 'health', 40], [7, 7, 'armor', 50], [8, 3, 'health', 40], [1, 7, 'armor', 50], [4, 8, 'health', 40],
    ];
    for (const [i, j, type, amt] of spots) {
      const b = this.city.blockAt(i, j);
      if (!b) continue;
      pk.spawnFixed(type, new THREE.Vector3(b.x0 + 2, CITY.curbHeight, b.z0 + 12), amt, 60);
    }
  }

  setQuality(level, announce = true) {
    const q = QUALITY[level];
    this.quality = level;
    const pr = Math.min(window.devicePixelRatio, q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.post.setPixelRatio(pr);
    this.post.setSize(window.innerWidth, window.innerHeight);
    this.post.setQuality(q);
    this.environment.setShadowMapSize(q.shadowMap);
    this._reflWarmup = 3;
    this.environment.setShadowRange(q.shadowRange);
    this.environment.reflections = q.reflections;
    this.environment.cityReflections = q.reflections;
    this.city.buildingMaterial.userData.setGlassInterior?.(level !== 'low');
    this.environment.refreshEnvironment();
    this.rain.setDensity(q.rain);
    this.city.trees?.setShadows(q.treeShadows);
    this.city.setLampLightCount(q.lampLights);
    this.reflection.enabled = q.planar > 0;
    if (q.planar) this.reflection.setScale(q.planar);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.reflection.setSize(size.x, size.y);
    if (announce) this.hud.toast(`Graphics: ${q.label}`, 2);
  }

  // Drop one quality level if the frame rate stays low (only before the player picks one manually).
  _adaptQuality(dt) {
    if (!this.autoQuality || document.visibilityState !== 'visible') return;
    const p = this._perf;
    if (p.settle > 0) {
      p.settle -= dt;
      return;
    }
    p.time += dt;
    p.frames++;
    if (p.time < 4) return;
    const fps = p.frames / p.time;
    p.time = 0;
    p.frames = 0;
    p.settle = 2;
    const idx = QUALITY_ORDER.indexOf(this.quality);
    if (fps < 42 && idx > 0) {
      this.setQuality(QUALITY_ORDER[idx - 1], false);
      this.hud.toast(`Graphics lowered to ${QUALITY[this.quality].label} for performance (G to change)`, 3.5);
    } else if (fps >= 42) this.autoQuality = false; // stable: stop adapting
  }

  _wireEvents() {
    const ev = this.events;
    ev.on('gunshot', ({ pos, shooter }) => {
      this.npcs.alarm(pos, 35);
      if (shooter === 'player' || this.camera.position.distanceTo(pos) < 40) this._combatPulse = true;
      const kind = shooter === 'player' ? this.weapons.current : Math.random() < 0.3 ? 'smg' : 'pistol';
      this.audio.gunshot(kind, shooter === 'player' ? 0 : this.camera.position.distanceTo(pos));
    });
    ev.on('explosion', ({ pos }) => this.audio.explosion(this.camera.position.distanceTo(pos)));
    ev.on('vehicleDamaged', ({ vehicle, amount }) => {
      if (vehicle === this.player.vehicle && amount > 1.5) this.audio.crash(amount / 30);
    });
    ev.on('vehicleBump', ({ vehicle, impact }) => {
      if (vehicle === this.player.vehicle) this.audio.crash(Math.min(1, impact / 25));
    });
    ev.on('enterVehicle', () => this.audio.carEnter());
    ev.on('tankFire', ({ vehicle, pos, dir }) => {
      TankGun.muzzleFX(this, pos, dir, vehicle.position);
      if (vehicle === this.player.vehicle) this.remote?.buzz?.(220);
    });
    ev.on('pickup', () => this.audio.blip(1040));
    ev.on('footstep', ({ speed }) => {
      const pp = this.player.position;
      this.audio.footstep(Math.min(1, speed / 9), this.environment.wetness, this.city.isOnRoad(pp.x, pp.z) ? 'asphalt' : 'concrete');
    });
    ev.on('missionPassed', () => this.audio.blip(660));
    ev.on('playerDamaged', ({ amount }) => {
      this.hud.flashHurt(amount);
      this._combatPulse = true;
    });
    ev.on('playerDied', () => {
      this.respawnTimer = RESPAWN_DELAY;
      this.hud.showWasted(true, '');
    });
    ev.on('pedKilled', ({ ped, source }) => {
      if (source !== 'player') return;
      this.stats.kills++;
      if (ped.isPolice) this.stats.copsKilled++;
    });
    ev.on('missionPassed', () => this.stats.missionsPassed++);
    ev.on('pickup', ({ type, amount }) => {
      if (type === 'health') this.hud.toast(`+${amount} health`);
      if (type === 'armor') this.hud.toast(`+${amount} armor`);
    });
  }

  addMoney(n) {
    this.money = Math.max(0, this.money + n);
    if (n > 0) this.hud.toast(`+$${n}`, 1.5);
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.post.setSize(window.innerWidth, window.innerHeight);
    this.effects.setViewportHeight(window.innerHeight);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.reflection.setSize(size.x, size.y);
  }

  // ---- settings: weather + time of day ------------------------------------
  saveSettings() {
    localStorage.setItem('streetline.settings', JSON.stringify(this.settings));
  }

  toggleRain() {
    this.settings.rain = !this.settings.rain;
    this.environment.setWeather(this.settings.rain);
    this.saveSettings();
  }

  get timeModeLabel() {
    return TIME_MODES[this.settings.time].label;
  }

  // cycle: Day/night cycle -> Morning -> Noon -> Sunset -> Night -> ...
  cycleTimeMode() {
    const keys = Object.keys(TIME_MODES);
    this.settings.time = keys[(keys.indexOf(this.settings.time) + 1) % keys.length];
    this._applyTimeMode(false);
    this.saveSettings();
  }

  _applyTimeMode(snap) {
    const m = TIME_MODES[this.settings.time];
    const env = this.environment;
    env.lockNight = false;
    env.lockHour = m.hour;
    if (snap && m.hour !== null) env.hour = m.hour;
    env.refreshEnvironment();
  }

  _updateAudio(dt) {
    const p = this.player;
    const v = p.vehicle;
    let car = null;
    if (v) {
      const vel = v.body.velocity;
      const f = v.forward;
      const c = v.controls;
      const ac = (this._audioCar ||= {});
      ac.speed = v.speed;
      ac.throttle = v.state === 'wrecked' ? 0 : c.throttle;
      ac.brake = c.brake;
      ac.handbrake = c.handbrake;
      ac.slip = Math.abs(vel.x * f.z - vel.z * f.x);
      ac.decel = -(v._az || 0); // + = slowing down (from the suspension accel estimate)
      ac.contact = performance.now() - (v.contactTime || 0) < 120;
      ac.horn = this.input.isDown('KeyH') && !this.paused;
      car = ac;
    }
    let sirenDist = Infinity;
    if (this.wanted.level > 0) for (const pc of this.police.cars) sirenDist = Math.min(sirenDist, pc.position.distanceTo(this.camera.position));
    this.audio.update(dt, {
      car,
      sirenDist,
      rain: this.environment.rain,
      wet: this.environment.wetness,
      paused: this.paused,
      listener: this.camera,
      traffic: this.vehicles.vehicles,
      playerCar: v,
      night: this.environment.night,
      crowd: Math.min(1, this.npcs.nearCount / 8),
    });
    this.music.duck(this.paused || p.dead);
    // gameplay-driven soundtrack mood (local only, never networked)
    this.music.update(dt, {
      menu: this.paused && this.menu?.mode === 'title',
      inCar: !!v,
      speed: v ? Math.abs(v.speed) : 0,
      wanted: this.wanted.level,
      combat: !!this._combatPulse,
    });
    this._combatPulse = false;
  }

  // shared per-frame visual updates (also used behind the title screen)
  _renderWorld(dt) {
    this._updateAudio(dt);
    const env = this.environment;
    this.city.setNight(env.night, env.rain);
    this.city.updateLampLights(dt, this.camera.position);
    {
      const f = this.charFill;
      const p = this.player.position;
      f.intensity = env.night * (this.player.vehicle ? 0 : 7);
      f.visible = env.night > 0.02; // (light count only changes at dusk/dawn: avoids shader recompiles)
      if (f.visible) {
        _v.subVectors(this.camera.position, p).setY(0);
        if (_v.lengthSq() < 1e-4) _v.set(0, 0, 1);
        _v.normalize();
        f.position.set(p.x + _v.x * 1.8, p.y + 2.2, p.z + _v.z * 1.8);
      }
    }
    this.city.update(dt);
    this.beach.update(dt, this.environment.night);
    const ru = this.reflection.uniforms;
    ru.uWet.value = env.wetness;
    ru.uTime.value += dt;
    this.rain.update(dt, this.camera, env.rain, env.night);
    this.renderer.info.reset();
    // the reflection pass reuses the main shadow map, so skip it until the main pass has (re)built it
    // (first frames and right after a shadow-map resize) — avoids WebGL sampler-mismatch warnings
    if (this._reflWarmup > 0) this._reflWarmup--;
    else this.reflection.render(this.scene, this.camera);
    this.post.rain = env.rain;
    this.post.update(env.night, env.sunDir);
    this.post.render();
  }

  start() {
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // Combined hitscan against world geometry, vehicles and pedestrians.
  // Returns { point, normal, distance, vehicle?, ped?, head? } or null.
  hitscan(origin, dir, range, mask = GROUPS.STATIC | GROUPS.VEHICLE) {
    _v.copy(origin).addScaledVector(dir, range);
    const r = this.physics.raycast(origin, _v, mask);
    let best = null;
    if (r) {
      best = {
        point: new THREE.Vector3(r.hitPointWorld.x, r.hitPointWorld.y, r.hitPointWorld.z),
        normal: new THREE.Vector3(r.hitNormalWorld.x, r.hitNormalWorld.y, r.hitNormalWorld.z),
        distance: r.distance,
        vehicle: r.body?.userData?.vehicle || null,
        target: r.body?.userData?.target || null,
      };
    }
    const p = this.npcs.raycast(origin, dir, best ? best.distance : range);
    if (p) best = { point: p.point, normal: dir.clone().negate(), distance: p.distance, ped: p.ped, head: p.head };
    const rp = this.multiplayer.raycast(origin, dir, best ? best.distance : range);
    if (rp) best = { point: rp.point, normal: dir.clone().negate(), distance: rp.distance, remote: rp.remote, head: rp.head };
    return best;
  }

  // Explosion: visuals, camera shake, physics impulse, damage to vehicles/peds/player.
  explosion(pos, source = null, scale = 1) {
    this.effects.explosion(pos, scale);
    const camDist = this.camera.position.distanceTo(pos);
    this.cameraController.shake(Math.max(0, 1.2 - camDist / 40));
    const radius = 10 * scale;
    for (const b of this.physics.world.bodies) {
      if (b.mass === 0) continue;
      const dx = b.position.x - pos.x;
      const dy = b.position.y - pos.y + 1;
      const dz = b.position.z - pos.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > radius || d < 0.01) continue;
      // tanks (tens of tonnes, low centre of mass) are only rocked by a shell burst
      const k = (1 - d / radius) * 12 * b.mass * (b.userData?.vehicle?.spec.tank ? 0.06 : 1);
      _imp.set((dx / d) * k, (Math.abs(dy / d) + 0.6) * k, (dz / d) * k);
      b.applyImpulse(_imp);
    }
    for (const v of this.vehicles.vehicles) {
      if (v === source || !v.inWorld) continue;
      const d = v.position.distanceTo(pos);
      if (d < 8 * scale) v.damage(90 * (1 - d / (8 * scale)), 'explosion');
    }
    for (const p of this.npcs.peds) {
      if (!p.active) continue;
      const d = p.pos.distanceTo(pos);
      if (d > radius) continue;
      const k = 1 - d / radius;
      if (p.alive) {
        p.health -= 120 * k;
        if (p.health <= 0) this.events.emit('pedKilled', { ped: p, source: 'explosion' });
      }
      _v.subVectors(p.pos, pos).setY(0).normalize().multiplyScalar(12 * k).setY(6 * k + 2);
      p.fling(_v);
    }
    this.npcs.alarm(pos, 50);
    const pl = this.player;
    const pd = pl.position.distanceTo(pos);
    const exploding = source && pl.vehicle === source;
    if (exploding) pl.damage(70, 'explosion');
    else if (pd < radius && !pl.vehicle?.spec.tank) pl.damage(110 * (1 - pd / radius), 'explosion'); // tank crews: the hull takes it
    this.events.emit('explosion', { pos, source, radius });
  }

  // A Leopard 2 parked at the central intersection (walk up and press F), kept out of traffic recycling.
  _spawnParkedTank() {
    if (!VEHICLE_TYPES.leopard2) return;
    const Vehicle = this.vehicles.vehicles[0]?.constructor;
    if (!Vehicle) return;
    const v = new Vehicle(this, 'leopard2', 0x4b5320);
    v.homeRole = 'mission';
    this.vehicles.vehicles.push(v);
    v.place(new THREE.Vector3(-5.1, 0.5, 30), 0, 0x4b5320); // kerbside lane: clear of traffic (inner lanes)
    v.driver = null;
    this.parkedTank = v;
  }

  // Tank gunnery: the gun follows the camera's aim point (mouse / phone look pad); phone elevation
  // slider overrides the gun elevation; LMB / phone FIRE fires; V or RMB = gunner's sight zoom.
  _updateTankAim(v) {
    const input = this.input;
    const cam = this.camera;
    const cc = this.cameraController;
    cam.getWorldDirection(_v);
    const skip = cam.position.distanceTo(v.position) + 7; // start past our own hull
    const from = cam.position.clone().addScaledVector(_v, skip);
    const hit = this.hitscan(from, _v, 900);
    const aim = hit ? hit.point : from.addScaledVector(_v, 900);
    v.aimAt(aim);
    const an = input.analog;
    const t = v.spec.tank;
    if (an && typeof an.elev === 'number') v.turret.targetPitch = t.minElev + (t.maxElev - t.minElev) * (an.elev + 1) / 2;
    if (input.wasPressed('KeyV')) cc.sightZoom = !cc.sightZoom;
    cc.sightHold = input.isMouseDown(2);
    if (input.wasMousePressed(0) || input.wasPressed('KeyE')) v.fireMainGun();
    // where the gun actually points (for the HUD marker)
    const [mp, md] = v.model.muzzleWorld(new THREE.Vector3(), new THREE.Vector3());
    const gh = this.hitscan(mp, md, 900);
    const gunPoint = gh ? gh.point : mp.addScaledVector(md, 900);
    this.tankHud.update(true, cam, gunPoint, v.turret, t, v.health);
  }

  _handleVehicleEntry() {
    const player = this.player;
    if (player.dead || player.arrested) return null;
    if (player.inVehicle) {
      if (this.input.wasPressed('KeyF') && Math.abs(player.vehicle.speed) < 8) {
        player.exitVehicle();
        this.audio.carExit();
      }
      return null;
    }
    const v = this.vehicles.nearestEnterable(player.position, 2.2);
    if (v && this.input.wasPressed('KeyF')) {
      const copCar = v.homeRole === 'police';
      const stolen = player.enterVehicle(v);
      // your ride always gets neon underglow
      if (!v.model.glow && !v.livery) v.model.setUnderglow(0xff2fa8);
      if (stolen) {
        this.events.emit('crime', { type: copCar ? 'stealCopCar' : 'carjack', vehicle: v, pos: v.position.clone() });
        this.npcs.alarm(v.position, 15, false);
      }
      this.events.emit('enterVehicle', { vehicle: v, stolen });
      return null;
    }
    return v ? 'Press F to enter vehicle' : null;
  }

  // Arrested by the police: fine, lose half the spare ammo, released at the police station.
  busted() {
    const player = this.player;
    if (player.dead || this.bustedTimer > 0) return;
    if (player.vehicle) player.exitVehicle();
    this.bustedTimer = 3.5;
    this.bustedFine = Math.min(this.money, Math.max(100, Math.round(this.money * 0.15)));
    player.arrested = true;
    this.hud.showWasted(true, '', 'BUSTED');
    this.events.emit('busted', {});
  }

  _updateBusted(dt) {
    if (this.bustedTimer <= 0) return;
    this.bustedTimer -= dt;
    const player = this.player;
    player.body.velocity.x = player.body.velocity.z = 0;
    if (this.bustedTimer < 2.5) this.hud.showWasted(true, `Fine: -$${this.bustedFine} · weapons ammo confiscated`, 'BUSTED');
    if (this.bustedTimer <= 0) {
      this.money -= this.bustedFine;
      for (const a of Object.values(this.weapons.ammo)) a.reserve = Math.floor(a.reserve / 2);
      const ps = this.city.policeStation;
      player.arrested = false;
      player.revive(ps.spawn, ps.yaw);
      this.cameraController.yaw = ps.yaw + Math.PI;
      this.cameraController.smoothTarget = null;
      this.hud.showWasted(false);
      this.events.emit('respawn', { penalty: this.bustedFine, busted: true });
    }
  }

  _updateDeath(dt) {
    if (!this.player.dead) return;
    this.respawnTimer -= dt;
    const penalty = Math.min(this.money, Math.max(100, Math.round(this.money * 0.1)));
    this.hud.showWasted(true, this.respawnTimer < RESPAWN_DELAY - 1 ? `Hospital bill: -$${penalty}` : '');
    if (this.respawnTimer <= 0) {
      this.money -= penalty;
      const h = this.city.hospital;
      this.player.revive(h.spawn, h.yaw);
      this.cameraController.yaw = h.yaw + Math.PI;
      this.cameraController.smoothTarget = null;
      this.hud.showWasted(false);
      this.events.emit('respawn', { penalty });
    }
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const input = this.input;
    const player = this.player;

    if (this.paused) {
      this.heroes.hud.el.style.display = 'none';
      this.remote.update(dt); // keep telling the phone the game is on its menu (START GAME / RESUME button)
      // keep the world drawn behind the menu, but don't simulate
      if (input.wasPressed('Escape') || input.wasPressed('KeyP')) {
        const panel = document.querySelector('.menu-phone');
        if (panel) panel.querySelector('.phone-close').click(); // close the phone panel first
        else if (this.menu.mode === 'pause') this.resume();
      }
      if (this.menu.mode === 'title') {
        // slow cinematic orbit behind the title screen
        input.mouseDX = input.mouseDY = input.wheel = 0;
        const cc = this.cameraController;
        this.menu.sway(cc, dt); // slow orbit + sway + mouse parallax
        const playDist = cc.distance;
        cc.distance = 11;
        cc.update(dt, player.position, null, false);
        cc.distance = playDist; // keep the player's zoom for gameplay
        this.environment.update(dt * 0.2, player.position, this.camera);
        this._renderWorld(dt);
      } else {
        this._renderWorld(0);
      }
      input.endFrame();
      return;
    }
    if (input.wasPressed('Escape') || input.wasPressed('KeyP')) {
      this.pause();
      input.endFrame();
      return;
    }

    this.remote.apply(input);
    this.remote.update(dt);
    this.musicWidget.handleKeys(input);
    if (input.wasPressed('KeyK')) this.hud.toast(this.audio.toggleMute() ? '🔇 Sound muted (K)' : '🔊 Sound on', 1.5);
    if (input.wasPressed('KeyT')) this.environment.timeScale = this.environment.timeScale > 1 ? 1 : 40;
    if (input.wasPressed('KeyG')) this.cycleQuality();
    this._adaptQuality(dt);

    let prompt = this._handleVehicleEntry();
    if (player.inVehicle) player.updateDriving(dt);
    else player.update(dt, this.cameraController.yaw);
    if (player.vehicle?.spec.tank && !player.dead) this._updateTankAim(player.vehicle);
    else {
      this.tankHud.update(false);
      this.cameraController.sightZoom = this.cameraController.sightHold = false;
    }
    this.weapons.update(dt);
    this.lights.update(dt);
    this.vehicles.update(dt);
    this.heroes.lateUpdate(dt);

    this.physics.step(dt);
    this.tankGun.update(dt);

    this.vehicles.sync(this.environment.night, this.environment.rain, dt);
    this.skidMarks.update(dt);
    player.sync();
    // the player's car might have exploded under them
    if (player.inVehicle && player.vehicle.state === 'wrecked') player.exitVehicle();
    this.multiplayer.update(dt);
    this.npcs.setFrameTime(dt * 1000);
    this.npcs.update(dt);
    this.police.update(dt);
    this.wanted.update(dt);
    this.pickups.update(dt);
    prompt = this.missions.update(dt) || prompt;
    this._updateDeath(dt);
    this._updateBusted(dt);

    this.cameraController.update(dt, player.position, player.vehicle, player.aiming);
    this.environment.update(dt, player.position, this.camera);
    this.effects.update(dt);
    this._renderWorld(dt);

    this.hud.update(dt, {
      locked: input.locked,
      clock: this.environment.clockString,
      position: player.position,
      timeScale: this.environment.timeScale,
      renderer: this.renderer,
      prompt,
      vehicle: player.vehicle,
      player,
      weapons: this.weapons,
      money: this.money,
      wanted: this.wanted,
    });
    this.hud.setObjective(this.missions.objective, this.missions.timerText);
    this.minimap.update(dt, this.missions.blips);
    this.hud.updateLabels(this.camera, this.missions.labels(player.position), player.position);
    this.hud.setDistrict(districtName(player.position));
    input.endFrame();
  }
}
