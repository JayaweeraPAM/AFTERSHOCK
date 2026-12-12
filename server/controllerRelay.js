// Phone-controller relay (WebSocket /ctrl). Used two ways:
//   * Vite plugin (npm run dev / phone): same host as the game, LAN QR code via GET /ctrl-info
//   * standalone public server (server/realtime-server.js, e.g. on Render) for the Vercel deployment
//
//   game page  -> ws(s)://<relay>/ctrl?role=host[&code=K7P2QX]   (gets / keeps a pairing code)
//   phone page -> ws(s)://<relay>/ctrl?role=pad&code=K7P2QX
// Phone messages go to that game only; game messages are broadcast to its phones.
// Pairing is purely by code (never by IP), so any number of games and phones can share one relay,
// including many behind the same public IP. Public mode never guesses a room for a phone without a code.
import { WebSocketServer } from 'ws';
import os from 'node:os';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const CODE_LEN = 6;
const MAX_PADS = 4;
const ROOM_TTL = 10 * 60 * 1000; // a room without its game is kept 10 min (game reloads keep the code)
const MAX_MSG = 2048;

export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);

function newCode(rooms) {
  let c;
  do c = Array.from({ length: CODE_LEN }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  while (rooms.has(c));
  return c;
}

function lanAddresses() {
  // Rank adapters so the real Wi-Fi/LAN address wins over virtual ones (VirtualBox, VMware,
  // Hyper-V/WSL, Docker, VPNs) which phones on the same Wi-Fi can't reach.
  const virtual = /virtual|vbox|vmware|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|vpn|tap|tun|bluetooth/i;
  const wifi = /wi-?fi|wlan|wireless|^wl/i;
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      let score = 0;
      if (wifi.test(name)) score += 100;
      if (virtual.test(name)) score -= 100;
      if (a.address.startsWith('192.168.56.')) score -= 50; // VirtualBox host-only default
      out.push({ address: a.address, score });
    }
  }
  return out.sort((a, b) => b.score - a.score).map((a) => a.address);
}

// publicMode: internet relay (no "join the most recent game" fallback for phones without a code)
// allowOrigin(origin) -> bool: optional origin check for public deployments
export function createControllerHub({ publicMode = false, allowOrigin = null, log = console.log } = {}) {
  const rooms = new Map(); // code -> { host, pads: Set, empty: timestamp|0 }

  const send = (ws, obj) => {
    if (ws && ws.readyState === 1) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  };

  function onConnection(ws, url) {
    const role = url.searchParams.get('role');
    if (role === 'host') {
      let code = cleanCode(url.searchParams.get('code'));
      // keep the game's previous code (page reload) unless another live game owns it
      if (code.length !== CODE_LEN || rooms.get(code)?.host?.readyState === 1) code = newCode(rooms);
      const room = rooms.get(code) || { host: null, pads: new Set(), empty: 0 };
      room.host = ws;
      room.empty = 0;
      rooms.delete(code); // re-insert: newest game last (LAN fallback picks it)
      rooms.set(code, room);
      send(ws, { type: 'room', code, pads: room.pads.size });
      for (const p of room.pads) send(p, { type: 'hello' });
      ws.on('message', (data) => {
        if (data.length > MAX_MSG) return;
        const s = data.toString();
        for (const p of room.pads) send(p, s);
      });
      ws.on('close', () => {
        if (room.host !== ws) return;
        room.host = null;
        room.empty = Date.now();
        for (const p of room.pads) send(p, { type: 'hostGone' });
      });
      return;
    }

    // phone / pad
    let code = cleanCode(url.searchParams.get('code'));
    let room = rooms.get(code);
    if (!room && !publicMode) {
      // LAN convenience: no / unknown code -> the most recent live game on this PC
      const live = [...rooms.entries()].filter(([, r]) => r.host?.readyState === 1);
      if (live.length) [code, room] = live[live.length - 1];
    }
    if (!room) {
      send(ws, {
        type: 'error',
        needCode: true,
        message: code ? `No game with code ${code}. Check the code on the game's Phone Controller screen.` : 'Enter the code shown on the game screen.',
      });
      ws.close();
      return;
    }
    if (room.pads.size >= MAX_PADS) {
      send(ws, { type: 'error', message: `This game already has ${MAX_PADS} controllers connected.` });
      ws.close();
      return;
    }
    room.pads.add(ws);
    send(ws, { type: 'joined', code, host: !!room.host });
    send(room.host, { type: 'padJoin', pads: room.pads.size });
    ws.on('message', (data) => {
      if (data.length <= MAX_MSG) send(room.host, data.toString());
    });
    ws.on('close', () => {
      room.pads.delete(ws);
      send(room.host, { type: 'padLeave', pads: room.pads.size });
      if (!room.host && !room.empty) room.empty = Date.now();
    });
  }

  // forget rooms whose game left long ago and have no phones
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, r] of rooms) if (!r.host && r.pads.size === 0 && r.empty && now - r.empty > ROOM_TTL) rooms.delete(code);
  }, 60000);
  sweep.unref?.();

  function attach(httpServer) {
    const wss = new WebSocketServer({ noServer: true });
    httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/ctrl') return; // leave other sockets (Vite HMR, /mp) alone
      if (allowOrigin && !allowOrigin(req.headers.origin)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        try {
          onConnection(ws, url);
        } catch (err) {
          log('[ctrl]', err);
          ws.close();
        }
      });
    });
    return wss;
  }

  const stats = () => {
    let pads = 0;
    let games = 0;
    for (const r of rooms.values()) {
      pads += r.pads.size;
      if (r.host) games++;
    }
    return { games, pads };
  };

  return { attach, rooms, stats };
}

// Vite plugin (dev / preview on the LAN): relay on the game's own host + GET /ctrl-info (LAN IPs for the QR)
export function controllerRelay() {
  const hub = createControllerHub({ publicMode: false });
  const setup = (server) => {
    if (!server.httpServer) return;
    hub.attach(server.httpServer);
    server.middlewares.use('/ctrl-info', (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      const addr = server.httpServer.address();
      res.end(JSON.stringify({ ips: lanAddresses(), port: addr && typeof addr === 'object' ? addr.port : null }));
    });
  };
  return { name: 'controller-relay', configureServer: setup, configurePreviewServer: setup };
}
