// Lightweight multiplayer room server (relay + presence). Used two ways:
//   * as a Vite plugin: ws(s)://<host>:5173/mp   (npm run dev / npm run phone — nothing extra to start)
//   * standalone:       node server/mp-server.js  (ws://<host>:7777/mp, for hosting it separately)
//
// Protocol (JSON, one object per message, field `t` = type):
//   client connects with  /mp?room=<name>&name=<player name>&look=<character id>[&mode=host|join]
//   server -> client  {t:'welcome', id, host, players:[{id,name,look}]}   on join
//                     {t:'join', id, name, look} / {t:'leave', id} / {t:'host', id}
//   client -> server  {t:'s', ...}  player state (~15 Hz)  -> relayed to the room with `id` added
//                     {t:'e', ...}  gameplay event (gunshot, explosion, hit, wanted)  -> relayed
//                     {t:'w', ...}  world clock / weather, only accepted from the room host -> relayed
//                     {t:'hit', to, dmg}  hit on another player -> forwarded to that player only
//                     {t:'chat', text}  chat line -> relayed as {t:'chat', id, name, text} (max 160 chars)
//                     {t:'timpact', x,y,z}  tank shell impact -> NOT relayed: validated + resolved here
//   server -> client  {t:'thit', id, dmg} / {t:'vdmg', id, dmg, hp}  server-resolved tank damage
// Authority model: each client owns its own player + vehicle (client-authoritative movement and hits,
// fine for friends on a LAN). Tank gunnery is server-authoritative: the server checks every main-gun
// shot (sender is in a tank, reload time, muzzle near its reported hull, sane direction), checks every
// impact against a pending shot (range, time of flight, ballistic path), owns tank hull HP and resolves
// splash damage to the other players from their last reported positions. The room host (first player in) owns the shared clock and weather.
// Traffic and pedestrians are simulated locally on every client (ambient, not synced); shared
// events (gunfire, explosions) make every client's local crowd react.
import { WebSocketServer } from 'ws';

const MAX_PER_ROOM = 8;
const MAX_MSG = 4096;
const MSG_RATE = 60; // messages / s per connection (state is 15 Hz + events)

// --- tank gunnery rules (keep in sync with src/vehicles/tank/TankGun.js) ---
const TANK_TYPES = new Set(['leopard2']);
const TANK_HP = 100;
const RELOAD_MIN = 3.6; // s (client reload is 4 s; slack for jitter)
const SHELL_SPEED = 340;
const SHELL_GRAVITY = 9.8;
const SHELL_MAX_TIME = 6.5;
const DIRECT_DMG = 45; // two direct hits + splash knock out a tank
const SPLASH_R = 9;
const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : null);
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// --- superhero rules (keep in sync with src/heroes) ---
const HERO_IDS = new Set(['aegis', 'tether', 'voltline']);
const HERO_MODES = new Set(['ground', 'fly', 'swing', 'wall']);
const HERO_RANGE = 130; // m: longest power reach (lightning / heat vision) + slack
const HERO_MAX_DMG = 150;
const HERO_HIT_GAP = 0.07; // s between power hits on the same target
const HERO_TAKEN = 0.1; // heroes take 10% damage (power fantasy), enforced here
const cleanLook = (s) => String(s || '').replace(/[^\w-]/g, '').slice(0, 16);

export function createMultiplayerHub({ log = console.log, allowOrigin = null } = {}) {
  const rooms = new Map(); // name -> { players: Map<id, {ws,name}>, host }
  let nextId = 1;

  const send = (ws, obj) => {
    if (ws.readyState === 1) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  };
  const broadcast = (room, obj, except) => {
    const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
    for (const [id, p] of room.players) if (id !== except) send(p.ws, s);
  };

  function handle(ws, url) {
    const roomName = (url.searchParams.get('room') || 'lobby').replace(/[^\w-]/g, '').slice(0, 24).toLowerCase() || 'lobby'; // case-insensitive room names
    const name = (url.searchParams.get('name') || 'Player').replace(/[<>]/g, '').slice(0, 16) || 'Player';
    const mode = url.searchParams.get('mode'); // 'host' | 'join' | null (legacy: join-or-create)
    let room = rooms.get(roomName);
    if (mode === 'host' && room && room.players.size) {
      send(ws, { t: 'error', message: `A server named "${roomName}" is already running here. Pick another name.` });
      ws.close();
      return;
    }
    if (mode === 'join' && !room) {
      const names = [...rooms.keys()];
      send(ws, {
        t: 'error',
        message: `No server named "${roomName}" at this address.${names.length ? ` Running: ${names.join(', ')}` : ' Ask the host to start it first.'}`,
      });
      ws.close();
      return;
    }
    if (!room) rooms.set(roomName, (room = { players: new Map(), host: null }));
    if (room.players.size >= MAX_PER_ROOM) {
      send(ws, { t: 'error', message: `Room "${roomName}" is full (${MAX_PER_ROOM} players).` });
      ws.close();
      return;
    }
    const id = nextId++;
    const player = { ws, name, look: cleanLook(url.searchParams.get('look')), st: null, tankHp: 0, lastFire: -1e9, shots: [], hero: null, hhit: new Map() };
    room.players.set(id, player);
    if (room.host === null) room.host = id;
    send(ws, {
      t: 'welcome',
      id,
      room: roomName,
      host: room.host,
      players: [...room.players].filter(([pid]) => pid !== id).map(([pid, p]) => ({ id: pid, name: p.name, look: p.look })),
    });
    broadcast(room, { t: 'join', id, name, look: player.look }, id);
    log(`[mp] ${name} (#${id}) joined "${roomName}" (${room.players.size} online)`);

    let msgBudget = MSG_RATE; // token bucket: public server, cap spam per connection
    let msgT = Date.now();
    ws.on('message', (data) => {
      if (data.length > MAX_MSG) return;
      const tnow = Date.now();
      msgBudget = Math.min(MSG_RATE, msgBudget + ((tnow - msgT) / 1000) * MSG_RATE);
      msgT = tnow;
      if (msgBudget < 1) return;
      msgBudget -= 1;
      let m;
      try {
        m = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!m || typeof m.t !== 'string') return;
      m.id = id;
      if (m.t === 's' && typeof m.lk === 'string') player.look = cleanLook(m.lk); // remembered for late joiners
      if (m.t === 's') trackState(player, m);
      if (m.t === 'e' && m.k === 'tfire' && !validFire(player, m)) return;
      if (m.t === 'timpact') return resolveImpact(room, id, player, m);
      if (m.t === 'hhit') return heroHit(room, id, player, m);
      if (m.t === 'chat') {
        // text chat: plain text only, short, max ~2 lines per second per player
        const text = typeof m.text === 'string' ? m.text.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) : '';
        if (!text || tnow - (player.lastChat || 0) < 400) return;
        player.lastChat = tnow;
        return broadcast(room, { t: 'chat', id, name, text }, id);
      }
      if (m.t === 's' || m.t === 'e') broadcast(room, m, id);
      else if (m.t === 'w' && room.host === id) broadcast(room, m, id);
      else if (m.t === 'hit') {
        const target = room.players.get(m.to);
        if (!target) return;
        if (target.hero) {
          // ordinary weapons barely scratch a superhero
          m.dmg = Math.round(Math.max(0, Math.min(60, +m.dmg || 0)) * HERO_TAKEN * 10) / 10;
          m.hs = 1;
        }
        send(target.ws, m);
      }
    });

    ws.on('close', () => {
      room.players.delete(id);
      broadcast(room, { t: 'leave', id });
      log(`[mp] ${name} (#${id}) left "${roomName}"`);
      if (room.players.size === 0) rooms.delete(roomName);
      else if (room.host === id) {
        room.host = room.players.keys().next().value;
        broadcast(room, { t: 'host', id: room.host });
      }
    });
  }

  // Remember each player's latest pose; tanks get server-owned hull HP (fresh tank = full HP).
  function trackState(p, m) {
    const v = m.v && typeof m.v === 'object' ? m.v : null;
    const tank = v && TANK_TYPES.has(v.type);
    if (tank && !p.st?.tank) p.tankHp = TANK_HP; // entered a (drivable) tank
    if (tank) {
      v.ty = num(v.ty, -Math.PI, Math.PI) ?? 0;
      v.ge = num(v.ge, -0.3, 0.45) ?? 0;
      v.hp = p.tankHp; // authoritative damage state, relayed to everyone
    }
    const x = num(v ? v.x : m.x, -5000, 5000), y = num(v ? v.y : m.y, -100, 1000), z = num(v ? v.z : m.z, -5000, 5000);
    if (x === null || y === null || z === null) return;
    // superhero state: relayed only in sanitized form
    p.hero = HERO_IDS.has(m.hr) ? m.hr : null;
    if (!p.hero) delete m.hr;
    if (!p.hero || !HERO_MODES.has(m.hm)) delete m.hm;
    if (m.hm) {
      m.bp = num(m.bp, -1.6, 1.6) ?? 0;
      m.br = num(m.br, -1, 1) ?? 0;
    } else delete m.bp, delete m.br;
    if (m.hm === 'swing' && Array.isArray(m.wa) && m.wa.length === 3 && m.wa.every((n) => Number.isFinite(+n))) {
      m.wa = m.wa.map((n) => num(n, -5000, 5000));
      if (dist3({ x: m.wa[0], y: m.wa[1], z: m.wa[2] }, { x, y, z }) > 120) delete m.wa;
    } else delete m.wa;
    p.st = { x, y, z, tank, inCar: !!v, dead: !!m.d, t: Date.now() / 1000 };
  }

  function validFire(p, m) {
    const now = Date.now() / 1000;
    if (!p.st?.tank || p.st.dead || p.tankHp <= 0) return false;
    if (now - p.lastFire < RELOAD_MIN) return false;
    const o = { x: num(m.x, -5000, 5000), y: num(m.y, -100, 1000), z: num(m.z, -5000, 5000) };
    const d = { x: num(m.dx, -1, 1), y: num(m.dy, -1, 1), z: num(m.dz, -1, 1) };
    if ([o.x, o.y, o.z, d.x, d.y, d.z].some((v) => v === null)) return false;
    const len = Math.hypot(d.x, d.y, d.z);
    if (len < 0.95 || len > 1.05) return false;
    if (dist3(o, p.st) > 14) return false; // muzzle must be at the sender's own tank
    p.lastFire = now;
    p.shots.push({ o, d, t: now });
    if (p.shots.length > 4) p.shots.shift();
    Object.assign(m, o, { dx: d.x, dy: d.y, dz: d.z }); // relay sanitized values only
    return true;
  }

  // Impact must lie on the ballistic path of a pending shot of this player. Damage resolved here.
  function resolveImpact(room, id, p, m) {
    const now = Date.now() / 1000;
    const hit = { x: num(m.x, -5000, 5000), y: num(m.y, -100, 1000), z: num(m.z, -5000, 5000) };
    if (hit.x === null || hit.y === null || hit.z === null) return;
    const i = p.shots.findIndex((s) => {
      const age = now - s.t;
      if (age > SHELL_MAX_TIME + 1) return false;
      const dx = hit.x - s.o.x, dy = hit.y - s.o.y, dz = hit.z - s.o.z;
      const along = dx * s.d.x + dy * s.d.y + dz * s.d.z;
      if (along < -2 || along > SHELL_SPEED * SHELL_MAX_TIME) return false;
      const tof = along / SHELL_SPEED;
      if (tof > age + 0.75) return false; // shell can't have got there yet
      const drop = 0.5 * SHELL_GRAVITY * tof * tof;
      const off = Math.hypot(dx - along * s.d.x, dy + drop - along * s.d.y, dz - along * s.d.z);
      return off < 4 + drop * 0.25;
    });
    if (i < 0) return;
    p.shots.splice(i, 1);
    for (const [vid, v] of room.players) {
      if (vid === id || !v.st || v.st.dead) continue;
      const d = dist3(hit, v.st);
      if (v.st.tank) {
        const dmg = d < 3.8 ? DIRECT_DMG : d < SPLASH_R ? 30 * (1 - d / SPLASH_R) : 0;
        if (dmg <= 0 || v.tankHp <= 0) continue;
        v.tankHp = Math.max(0, Math.round(v.tankHp - dmg));
        send(v.ws, { t: 'vdmg', id, dmg: Math.round(dmg), hp: v.tankHp });
      } else if (d < SPLASH_R) {
        const dmg = Math.round((v.st.inCar ? 90 : 110) * (1 - d / SPLASH_R));
        if (dmg > 0) send(v.ws, v.st.inCar ? { t: 'vdmg', id, dmg } : { t: 'thit', id, dmg: Math.min(100, dmg) });
      }
    }
  }

  // Superhero power hit on another player: the attacker must be a hero, alive, within power range of
  // the target (last reported positions) and not faster than the per-target rate limit. Heroes take
  // only HERO_TAKEN of it; players in cars take it on their vehicle (tanks: server-owned hull HP).
  function heroHit(room, id, p, m) {
    const now = Date.now() / 1000;
    const target = room.players.get(m.to);
    if (!target || m.to === id || !p.hero || !p.st || p.st.dead || !target.st || target.st.dead) return;
    if (dist3(p.st, target.st) > HERO_RANGE) return;
    if (now - (p.hhit.get(m.to) || 0) < HERO_HIT_GAP) return;
    p.hhit.set(m.to, now);
    let dmg = num(m.dmg, 0, HERO_MAX_DMG);
    if (!dmg) return;
    if (target.hero) dmg *= HERO_TAKEN;
    if (target.st.tank) {
      target.tankHp = Math.max(0, Math.round(target.tankHp - dmg * 0.35));
      send(target.ws, { t: 'vdmg', id, dmg: Math.round(dmg * 0.35), hp: target.tankHp });
    } else if (target.st.inCar) send(target.ws, { t: 'vdmg', id, dmg: Math.round(dmg * 0.6) });
    else send(target.ws, { t: 'hit', id, dmg: Math.round(dmg * 10) / 10, hs: 1 });
  }

  // Attach to an existing http(s) server on path /mp.
  function attach(httpServer) {
    const wss = new WebSocketServer({ noServer: true });
    httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/mp') return;
      if (allowOrigin && !allowOrigin(req.headers.origin)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        try {
          handle(ws, url);
        } catch (err) {
          console.error('[mp]', err);
          ws.close();
        }
      });
    });
    return wss;
  }

  return { attach, rooms };
}

export function multiplayerServer() {
  const hub = createMultiplayerHub();
  return {
    name: 'multiplayer-server',
    configureServer(server) {
      if (server.httpServer) hub.attach(server.httpServer);
    },
    configurePreviewServer(server) {
      if (server.httpServer) hub.attach(server.httpServer);
    },
  };
}
