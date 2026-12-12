// Aftershock realtime server for internet play (e.g. the game on Vercel, this on Render / Railway / Fly):
//   wss://<this host>/mp     multiplayer rooms   (server/multiplayer.js — validation included)
//   wss://<this host>/ctrl   phone controller pairing by code (server/controllerRelay.js, public mode)
//   GET /health              status
//   node server/realtime-server.js        (PORT env, default 7777)
//   ALLOWED_ORIGINS=https://my-game.vercel.app,https://my-domain.com   (optional; empty = any origin)
import http from 'node:http';
import { createMultiplayerHub } from './multiplayer.js';
import { createControllerHub } from './controllerRelay.js';

const port = Number(process.env.PORT || process.argv[2] || 7777);
const origins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);
// localhost is always allowed (testing); otherwise only the listed game domains
const allowOrigin = origins.length ? (o) => !o || origins.includes(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) : null;

const mp = createMultiplayerHub({ allowOrigin });
const ctrl = createControllerHub({ publicMode: true, allowOrigin });

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    let players = 0;
    for (const r of mp.rooms.values()) players += r.players.size;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(JSON.stringify({ ok: true, rooms: mp.rooms.size, players, ...ctrl.stats() }));
    return;
  }
  res.writeHead(404).end('Aftershock realtime server: WebSockets at /mp and /ctrl');
});

const wssList = [mp.attach(server), ctrl.attach(server)];
// keep-alive: hosting proxies drop idle sockets after ~60 s; ping every 25 s, drop dead clients
setInterval(() => {
  for (const wss of wssList)
    for (const ws of wss.clients) {
      if (!ws._pongHooked) {
        // handleUpgrade() doesn't emit 'connection': hook the pong listener on first sight
        ws._pongHooked = true;
        ws._alive = true;
        ws.on('pong', () => (ws._alive = true));
      }
      if (ws._alive === false) {
        ws.terminate();
        continue;
      }
      ws._alive = false;
      ws.ping();
    }
}, 25000).unref();

server.listen(port, () => console.log(`[realtime] Aftershock realtime server on :${port}  (/mp, /ctrl, /health)${origins.length ? `  origins: ${origins.join(', ')}` : ''}`));
