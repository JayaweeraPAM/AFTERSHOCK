import * as THREE from 'three';
import { CharacterModel } from '../characters/CharacterModel.js';
import { validLook } from '../characters/CharacterLibrary.js';
import { VehicleModel, VEHICLE_TYPES } from '../vehicles/VehicleModel.js';
import { TankModel } from '../vehicles/tank/TankModel.js';
import { TankGun } from '../vehicles/tank/TankGun.js';
import { realtimeBase, PUBLIC_REALTIME } from './realtime.js';
import { Chat } from '../ui/Chat.js';
import { PLAYER_COLORS } from '../ui/Minimap.js';

// Multiplayer client: connects to the room server (server/multiplayer.js), streams our state at 15 Hz,
// renders remote players ~100 ms in the past with snapshot interpolation, shares gunfire / explosions /
// wanted level, and lets players shoot each other (the shooter reports hits; the victim applies damage).

const SEND_HZ = 15;
const INTERP_DELAY = 0.1; // seconds behind the newest snapshot

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _oc = new THREE.Vector3();

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

class RemotePlayer {
  constructor(game, id, name, look) {
    this.game = game;
    this.id = id;
    this.name = name;
    this.snaps = []; // { t, x,y,z, yaw, pitch, aim, w, spd, dead, v:{type,c,x,y,z,qx,qy,qz,qw} }
    // appearance chosen by that player (sent on join and with every state update)
    this.model = new CharacterModel(validLook(look));
    this.model.group.visible = false; // shown once the first state update places it
    game.scene.add(this.model.group);
    this.pos = new THREE.Vector3();
    this.car = null;
    this.carType = null;
    this.dead = false;
    this.inCar = false;
    this.stars = 0;
    this.tag = document.createElement('div');
    this.tag.className = 'mp-tag';
    this.tag.textContent = name;
    this.tag.style.color = PLAYER_COLORS[id % PLAYER_COLORS.length]; // same colour as the minimap blip
    game.multiplayer.tagRoot.appendChild(this.tag);
  }

  push(m, now) {
    const s = this.snaps;
    s.push({ ...m, t: now });
    if (s.length > 20) s.shift();
    this.stars = m.wl || 0;
    if (m.lk && m.lk !== this.model.look) this.model.setLook(m.lk);
  }

  _setCar(type, color) {
    if (this.carType === type && this.car) return;
    this._removeCar();
    if (!type || !VEHICLE_TYPES[type]) return;
    const spec = VEHICLE_TYPES[type];
    this.car = spec.tank ? new TankModel(spec, color ?? 0x4b5320) : new VehicleModel(spec, color ?? 0x888888);
    this.carType = type;
    this.game.scene.add(this.car.group);
    // seat the remote player's character at the wheel (plays the get-in animation)
    this.model.enterVehicle(this.car, true);
  }

  _removeCar() {
    if (!this.car) return;
    if (this.model.inVehicle) this.model.exitVehicle(!this.dead);
    this.game.scene.remove(this.car.group);
    this.car = null;
    this.carType = null;
  }

  update(dt, now, camera) {
    const s = this.snaps;
    if (!s.length) return;
    this.model.group.visible = true;
    const rt = now - INTERP_DELAY;
    let i = s.length - 1;
    while (i > 0 && s[i - 1].t > rt) i--;
    const b = s[i];
    const a = i > 0 ? s[i - 1] : b;
    const span = b.t - a.t;
    const k = span > 0 ? Math.min(1, Math.max(0, (rt - a.t) / span)) : 1;

    this.dead = !!b.d;
    this.inCar = !!b.v;
    _a.set(a.x, a.y, a.z);
    _b.set(b.x, b.y, b.z);
    this.pos.lerpVectors(_a, _b, k);

    const m = this.model;
    if (b.v) {
      this._setCar(b.v.type, b.v.c);
      const av = a.v || b.v;
      this.car.group.position.set(av.x + (b.v.x - av.x) * k, av.y + (b.v.y - av.y) * k, av.z + (b.v.z - av.z) * k);
      _q.set(av.qx, av.qy, av.qz, av.qw).slerp(_q2.set(b.v.qx, b.v.qy, b.v.qz, b.v.qw), k);
      this.car.group.quaternion.copy(_q);
      // roll the wheels by the distance covered, steer the fronts
      if (this._lastCarPos) {
        _b.copy(this.car.group.position).sub(this._lastCarPos);
        const fwd = _a.set(0, 0, 1).applyQuaternion(_q).dot(_b);
        this.car.spinWheels?.(fwd, b.sr || 0);
      }
      (this._lastCarPos ||= new THREE.Vector3()).copy(this.car.group.position);
      this.pos.copy(this.car.group.position);
      if (this.car.isTank) {
        // turret / gun from the snapshots, barrel recoil after a fire event, server-owned damage state
        const ay = av.ty ?? 0, by = b.v.ty ?? 0;
        this._recoil = Math.max(0, (this._recoil || 0) - dt * 1.6);
        this.car.setTurret(lerpAngle(ay, by, k), (av.ge ?? 0) + ((b.v.ge ?? 0) - (av.ge ?? 0)) * k, this._recoil);
        const hp = b.v.hp ?? 100;
        if (hp !== this._hp) {
          this._hp = hp;
          this.car.setDamageLook(Math.max(0, hp / 100), hp <= 0);
        }
        if (hp <= 0 && Math.random() < dt * 10) this.game.effects.damageSmoke(this.car.group.position, true);
      }
      m.setSteer(b.sr || 0);
      m.setWeapon(null);
    } else {
      this._removeCar();
      m.group.position.copy(this.pos);
      m.group.rotation.set(this.dead ? -Math.PI / 2 : 0, lerpAngle(a.yaw, b.yaw, k), 0);
      if (this.dead) {
        m.group.position.y += 0.12;
        m.deadPose();
      } else if (b.hm) {
        this._heroPose(dt, a, b, k);
      } else {
        m.noLand = false;
        m.animate(dt, b.spd || 0, b.g !== 0);
        m.setWeapon(b.w || null);
        if (b.aim) m.aimPose(b.pitch || 0, b.w === 'smg');
      }
    }
    m.applyPose();

    // name tag (DOM, projected)
    _oc.copy(this.pos);
    _oc.y += this.inCar ? 2.3 : 2.25;
    const dist = _oc.distanceTo(camera.position);
    _oc.project(camera);
    if (_oc.z > 1 || dist > 120) this.tag.style.display = 'none';
    else {
      this.tag.style.display = 'block';
      const x = (_oc.x * 0.5 + 0.5) * innerWidth;
      const y = (-_oc.y * 0.5 + 0.5) * innerHeight;
      this.tag.style.transform = `translate(${x | 0}px,${y | 0}px) translate(-50%,-100%)`;
      this.tag.textContent = this.stars ? `${this.name} ${'★'.repeat(this.stars)}` : this.name;
    }
  }

  // remote superhero: body tilt about the hips, flight / swing / crawl poses, web line, cape
  _heroPose(dt, a, b, k) {
    const m = this.model;
    const g = this.game;
    const air = b.hm !== 'ground';
    const span = Math.max(1e-3, b.t - a.t);
    const sp = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / span;
    m.noLand = air;
    m.animate(dt, air ? 0 : b.spd || 0, air || b.g !== 0);
    m.setWeapon(null);
    m.capeFlow = b.hm === 'fly' ? 0.08 + 0.12 * Math.min(1, sp / 60) : Math.min(1, air ? sp / 45 : (b.spd || 0) / 14);
    const pitch = (a.bp ?? 0) + ((b.bp ?? 0) - (a.bp ?? 0)) * k;
    const roll = (a.br ?? 0) + ((b.br ?? 0) - (a.br ?? 0)) * k;
    if (Math.abs(pitch) > 1e-3 || Math.abs(roll) > 1e-3) {
      const gp = m.group;
      gp.rotation.x = pitch;
      gp.rotation.z = roll;
      _a.set(0, 0.95, 0).applyEuler(gp.rotation);
      gp.position.x -= _a.x;
      gp.position.y += 0.95 - _a.y;
      gp.position.z -= _a.z;
    }
    if (b.hm === 'fly') m.heroPose(sp > 16 ? 'flyFast' : sp > 3.5 ? 'fly' : 'hover', { phase: performance.now() / 500 });
    else if (b.hm === 'wall') m.heroPose('crawl', { phase: performance.now() / 150 });
    else if (b.hm === 'swing' && Array.isArray(b.wa)) {
      (this._anchor ||= new THREE.Vector3()).set(b.wa[0], b.wa[1], b.wa[2]);
      m.heroPose('swing', { anchor: this._anchor });
      const hand = m.bones?.RightHand;
      if (hand && g.heroes) g.heroes.fx.web(`r${this.id}`, hand.getWorldPosition(_b), this._anchor, 0.1);
    }
  }

  // ray vs. a vertical capsule approximated by a sphere stack (body + head)
  raycast(origin, dir, maxDist) {
    if (this.dead || this.inCar || !this.snaps.length) return null;
    let best = null;
    for (const [h, r, head] of [[0.55, 0.32, false], [1.1, 0.32, false], [1.65, 0.18, true]]) {
      _oc.set(this.pos.x, this.pos.y + h, this.pos.z).sub(origin);
      const tca = _oc.dot(dir);
      if (tca < 0) continue;
      const d2 = _oc.lengthSq() - tca * tca;
      if (d2 > r * r) continue;
      const t = tca - Math.sqrt(r * r - d2);
      if (t < maxDist && (!best || t < best.distance)) best = { distance: t, head, remote: this };
    }
    if (best) best.point = origin.clone().addScaledVector(dir, best.distance);
    return best;
  }

  // ray vs. this player's vehicle (oriented box from the model spec) -> { distance, point, normal, remote }
  raycastVehicle(origin, dir, maxDist) {
    const car = this.car;
    if (!car) return null;
    const s = car.spec;
    const g = car.group;
    _q.copy(g.quaternion).invert();
    const o = _a.copy(origin).sub(g.position).applyQuaternion(_q);
    const d = _b.copy(dir).applyQuaternion(_q);
    const half = [s.size[0] / 2, (s.top - s.bottom) / 2, s.size[2] / 2];
    const mid = [0, (s.top + s.bottom) / 2, 0];
    let t0 = 0, t1 = maxDist, axis = -1, sign = 1;
    const oc = [o.x - mid[0], o.y - mid[1], o.z - mid[2]];
    const dc = [d.x, d.y, d.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dc[i]) < 1e-8) {
        if (Math.abs(oc[i]) > half[i]) return null;
        continue;
      }
      let ta = (-half[i] - oc[i]) / dc[i], tb = (half[i] - oc[i]) / dc[i];
      let sg = -1;
      if (ta > tb) [ta, tb, sg] = [tb, ta, 1];
      if (ta > t0) [t0, axis, sign] = [ta, i, sg];
      t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
    if (axis < 0) return null; // origin inside
    const n = new THREE.Vector3(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0).applyQuaternion(g.quaternion);
    return { distance: t0, point: origin.clone().addScaledVector(dir, t0), normal: n, remote: this, remoteVehicle: true };
  }

  dispose() {
    this._removeCar();
    this.model.dispose();
    this.tag.remove();
  }
}

export class Multiplayer {
  constructor(game) {
    this.game = game;
    this.ws = null;
    this.id = null;
    this.hostId = null;
    this.room = null;
    this.status = 'offline'; // offline | connecting | online | error
    this.error = '';
    this.remotes = new Map();
    this.sendTimer = 0;
    this.worldTimer = 0;
    this.onChange = null; // UI refresh callback
    this.tagRoot = document.createElement('div');
    this.tagRoot.id = 'mp-tags';
    document.body.appendChild(this.tagRoot);
    this.chat = new Chat(game, this);

    // forward our own gameplay events to the room
    const ev = game.events;
    ev.on('gunshot', ({ pos, shooter }) => {
      if (shooter === 'player') this._send({ t: 'e', k: 'shot', x: pos.x, y: pos.y, z: pos.z, w: game.weapons.current });
    });
    ev.on('tankFire', ({ vehicle, pos, dir }) => {
      if (vehicle !== game.player.vehicle) return;
      const f = (n) => +n.toFixed(3);
      this._send({ t: 'e', k: 'tfire', x: f(pos.x), y: f(pos.y), z: f(pos.z), dx: f(dir.x), dy: f(dir.y), dz: f(dir.z) });
    });
    ev.on('explosion', ({ pos, remote }) => {
      if (!remote) this._send({ t: 'e', k: 'boom', x: pos.x, y: pos.y, z: pos.z });
    });
  }

  get online() {
    return this.status === 'online';
  }

  get isHost() {
    return this.online && this.hostId === this.id;
  }

  get playerCount() {
    return this.online ? this.remotes.size + 1 : 0;
  }

  defaultServer() {
    return realtimeBase(); // public realtime server (Vercel builds) or this page's host (LAN / dev)
  }

  // Turn "192.168.1.5", "192.168.1.5:5173", "https://..." or "ws://..." into a ws(s) base URL.
  serverURL(ip) {
    if (!ip || PUBLIC_REALTIME) return this.defaultServer();
    let s = ip.trim().replace(/\/+$/, '');
    if (/^https?:/i.test(s)) s = s.replace(/^http/i, 'ws');
    if (!/^wss?:\/\//i.test(s)) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      if (!/:\d+$/.test(s)) s += `:${location.port || (location.protocol === 'https:' ? 443 : 80)}`;
      s = `${proto}//${s}`;
    }
    return s;
  }

  connect({ server, ip, room, name, mode }) {
    this.disconnect();
    this.myName = name || 'Player';
    const base = this.serverURL(ip || server);
    const url = `${base}/mp?room=${encodeURIComponent(room || 'lobby')}&name=${encodeURIComponent(name || 'Player')}&look=${encodeURIComponent(this.game.player?.look || '')}${
      mode ? `&mode=${mode}` : ''
    }`;
    this.status = 'connecting';
    this.error = '';
    this._changed();
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.status = 'error';
      this.error = String(e.message || e);
      this._changed();
      return;
    }
    this.ws = ws;
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      this._onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.status !== 'error') {
        const page = base.replace(/^ws/, 'http');
        const remote = base !== this.defaultServer();
        this.error =
          this.status === 'connecting'
            ? `Could not reach ${page}. Check the IP, that the host's game is running and the host's firewall allows it.${
                remote && base.startsWith('wss') ? ` Open ${page} once in this browser and accept the certificate warning, then try again.` : ''
              }`
            : 'Disconnected.';
        this.status = this.status === 'connecting' ? 'error' : 'offline';
      }
      this._clearRemotes();
      this.ws = null;
      this._changed();
    };
    ws.onerror = () => {};
  }

  disconnect() {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.close();
    }
    this._clearRemotes();
    this.status = 'offline';
    this.id = null;
    this.chat?.clear();
    this._changed();
  }

  _clearRemotes() {
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
  }

  _changed() {
    this.chat?._refresh();
    this.onChange?.();
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === 1 && this.online) this.ws.send(JSON.stringify(obj));
  }

  _onMessage(m) {
    const g = this.game;
    const now = performance.now() / 1000;
    switch (m.t) {
      case 'welcome':
        this.status = 'online';
        this.id = m.id;
        this.hostId = m.host;
        this.room = m.room;
        for (const p of m.players) this.remotes.set(p.id, new RemotePlayer(g, p.id, p.name, p.look));
        g.hud?.toast?.(`Joined room "${m.room}"`);
        this._changed();
        break;
      case 'join':
        this.remotes.set(m.id, new RemotePlayer(g, m.id, m.name, m.look));
        g.hud?.toast?.(`${m.name} joined`);
        this.chat.system(`${m.name} joined`);
        this._changed();
        break;
      case 'leave': {
        const r = this.remotes.get(m.id);
        if (r) {
          g.hud?.toast?.(`${r.name} left`);
          this.chat.system(`${r.name} left`);
          r.dispose();
          this.remotes.delete(m.id);
        }
        this._changed();
        break;
      }
      case 'host':
        this.hostId = m.id;
        this._changed();
        break;
      case 'error':
        this.status = 'error';
        this.error = m.message;
        this._changed();
        break;
      case 'chat':
        if (typeof m.text === 'string') this.chat.add(this.remotes.get(m.id)?.name || String(m.name || 'Player'), m.text.slice(0, 160));
        break;
      case 's':
        this.remotes.get(m.id)?.push(m, now);
        break;
      case 'w':
        // host's clock + weather
        if (!this.isHost && g.environment) {
          const env = g.environment;
          if (Math.abs(env.hour - m.h) > 0.05) env.hour = m.h;
          if (this._remoteRain !== !!m.r) {
            this._remoteRain = !!m.r;
            env.setWeather(this._remoteRain);
          }
        }
        break;
      case 'e':
        this._onEvent(m);
        break;
      case 'thit': // server-resolved tank shell splash on our character
        if (!g.player.dead) {
          const r = this.remotes.get(m.id);
          g.player.damage(Math.min(100, Math.max(0, +m.dmg || 0)), 'remote');
          if (g.player.dead && r) g.hud?.toast?.(`Killed by ${r.name}'s tank`);
          g.remote?.vibrate?.(120);
        }
        break;
      case 'vdmg': {
        // server-resolved damage to our vehicle (tanks: authoritative hull HP)
        const v = g.player.vehicle;
        if (!v) break;
        if (v.spec.tank && Number.isFinite(+m.hp)) v.damage(Math.max(0, v.health - +m.hp), 'remote');
        else v.damage(Math.min(150, Math.max(0, +m.dmg || 0)), 'remote');
        g.cameraController.shake(0.8);
        g.hud?.toast?.(v.spec.tank ? `Hit! Hull ${Math.max(0, Math.round(v.health))}%` : 'Hit by tank fire!', 1.5);
        break;
      }
      case 'hit':
        if (!g.player.dead) {
          const r = this.remotes.get(m.id);
          // hs: damage already scaled by the server for heroes (superhero hits / hits on a hero)
          g.player.damage(Math.min(m.hs ? 150 : 60, Math.max(0, +m.dmg || 0)), 'remote', !!m.hs);
          if (g.player.dead && r) g.hud?.toast?.(`Killed by ${r.name}`);
          g.remote?.vibrate?.(60);
        }
        break;
    }
  }

  _onEvent(m) {
    const g = this.game;
    const pos = new THREE.Vector3(m.x, m.y, m.z);
    if (m.k === 'shot') {
      // remote gunfire: muzzle flash, sound, local crowd panic
      const r = this.remotes.get(m.id);
      g.npcs.alarm(pos, 35);
      g.audio.gunshot(m.w === 'smg' ? 'smg' : 'pistol', g.camera.position.distanceTo(pos));
      if (r) {
        r.model.shoot();
        r.model.muzzle.getWorldPosition(_a);
        _b.set(0, 0, 1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, r.model.group.rotation.y);
        g.effects.muzzleFlash(_a, _b);
      }
    } else if (m.k === 'tfire') {
      // validated by the server: replay the shot visually (no damage here — the shooter's client
      // resolves the impact and the server applies damage)
      const r = this.remotes.get(m.id);
      const dir = new THREE.Vector3(m.dx, m.dy, m.dz).normalize();
      if (r?.car?.isTank) r._recoil = 1;
      TankGun.muzzleFX(g, pos, dir, r?.car?.group.position);
      g.tankGun.spawn(pos, dir, null, true);
    } else if (m.k === 'hfx') {
      g.heroes?.replay(m);
    } else if (m.k === 'boom') {
      g.effects.explosion(pos, 1);
      g.cameraController.shake(Math.max(0, 1.2 - g.camera.position.distanceTo(pos) / 40));
      g.npcs.alarm(pos, 60);
      g.events.emit('explosion', { pos, remote: true });
    }
  }

  // Ray test against remote players (used by Game.hitscan).
  raycast(origin, dir, maxDist) {
    let best = null;
    for (const r of this.remotes.values()) {
      const h = r.raycast(origin, dir, best ? best.distance : maxDist);
      if (h) best = h;
    }
    return best;
  }

  // Ray test against remote players' vehicles (no local physics bodies for them).
  raycastVehicles(origin, dir, maxDist) {
    let best = null;
    for (const r of this.remotes.values()) {
      const h = r.raycastVehicle(origin, dir, best ? best.distance : maxDist);
      if (h) best = h;
    }
    return best;
  }

  sendTankImpact(p) {
    this._send({ t: 'timpact', x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2) });
  }

  sendHit(remote, dmg, head) {
    this._send({ t: 'hit', to: remote.id, dmg: Math.round(dmg * (head ? 2.5 : 1)) });
  }

  // superhero power hit on another player: validated (range / rate / hero) and scaled by the server
  sendHeroHit(remote, dmg, kind) {
    const now = performance.now();
    const last = (this._hhit ||= new Map()).get(remote.id) || 0;
    if (now - last < 90) return; // continuous powers: ~11 hits/s per target max
    this._hhit.set(remote.id, now);
    this._send({ t: 'hhit', to: remote.id, dmg: Math.round(Math.min(150, dmg)), k: kind });
  }

  update(dt) {
    this.chat.update();
    if (!this.online) return;
    const g = this.game;
    const now = performance.now() / 1000;
    for (const r of this.remotes.values()) r.update(dt, now, g.camera);
    g.heroes?.remoteFx();

    this.sendTimer -= dt;
    if (this.sendTimer <= 0) {
      this.sendTimer = 1 / SEND_HZ;
      const p = g.player;
      const s = {
        t: 's',
        x: +p.position.x.toFixed(2),
        y: +p.position.y.toFixed(2),
        z: +p.position.z.toFixed(2),
        yaw: +p.facing.toFixed(3),
        pitch: +(p.aimPitch || 0).toFixed(2),
        aim: p.aiming ? 1 : 0,
        w: p.weaponName || null,
        spd: +(p.hSpeed || 0).toFixed(1),
        d: p.dead ? 1 : 0,
        g: p.grounded || p.vehicle ? 1 : 0,
        lk: p.look,
        wl: g.wanted?.level || 0,
        v: null,
      };
      const hero = g.heroes;
      if (hero?.id) {
        s.hr = hero.id;
        if (hero.active) {
          s.hm = hero.mode;
          s.bp = +hero.pitch.toFixed(2);
          s.br = +hero.roll.toFixed(2);
          if (hero.mode !== 'ground') s.g = 1;
          if (hero.mode === 'swing' && hero.anchor) s.wa = [+hero.anchor.x.toFixed(1), +hero.anchor.y.toFixed(1), +hero.anchor.z.toFixed(1)];
        }
      }
      const v = p.vehicle;
      if (v) {
        s.sr = +(v.controls.steer || 0).toFixed(2);
        const gp = v.model.group;
        s.v = {
          type: v.type,
          c: v.model.bodyMat.color.getHex(),
          x: +gp.position.x.toFixed(2),
          y: +gp.position.y.toFixed(2),
          z: +gp.position.z.toFixed(2),
          qx: +gp.quaternion.x.toFixed(4),
          qy: +gp.quaternion.y.toFixed(4),
          qz: +gp.quaternion.z.toFixed(4),
          qw: +gp.quaternion.w.toFixed(4),
        };
        if (v.turret) {
          s.v.ty = +v.turret.yaw.toFixed(3);
          s.v.ge = +v.turret.pitch.toFixed(3);
        }
      }
      this._send(s);
    }

    // host shares the clock and weather every 2 s
    if (this.isHost) {
      this.worldTimer -= dt;
      if (this.worldTimer <= 0) {
        this.worldTimer = 2;
        const env = g.environment;
        this._send({ t: 'w', h: +env.hour.toFixed(3), r: g.settings.rain ? 1 : 0 });
      }
    }
  }
}
