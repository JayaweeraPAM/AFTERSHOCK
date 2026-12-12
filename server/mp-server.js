// Standalone multiplayer room server:  node server/mp-server.js [port]   (default 7777)
// Players then join with the "Server" field set to  ws://<this-PC-IP>:7777
import http from 'node:http';
import { createMultiplayerHub } from './multiplayer.js';

const port = Number(process.argv[2] || process.env.PORT || 7777);
const hub = createMultiplayerHub();
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    let players = 0;
    for (const r of hub.rooms.values()) players += r.players.size;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, rooms: hub.rooms.size, players }));
    return;
  }
  res.writeHead(404).end('Aftershock multiplayer server: connect via WebSocket at /mp');
});
hub.attach(server);
server.listen(port, () => console.log(`[mp] Aftershock multiplayer server on ws://0.0.0.0:${port}/mp`));
