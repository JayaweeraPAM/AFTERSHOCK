# Putting Aftershock online (Vercel + a small realtime server)

Vercel hosts the game (static files). It can't keep WebSocket connections open, so multiplayer and the
phone controller use **one small Node service** (`server/realtime-server.js`) on Render (free), Railway
or Fly.io. Everyone — any network, any IP, many players behind the same router — connects to that one
server:

- **Multiplayer:** rooms by name. Host "neon-42", friends anywhere press *Join* and type "neon-42".
- **Phone controller:** paired by a 6-character code (QR code or typed in). Pairing never uses IP
  addresses, so several PCs and phones on the same Wi-Fi each control their own game.

## 1. Realtime server (Render)
1. Push the repo to GitHub.
2. Render → **New → Blueprint** → pick the repo (uses `render.yaml`), or **New → Web Service** with
   - Build command: `npm ci --omit=dev`
   - Start command: `npm run realtime`
   - Health check path: `/health`
3. After the first deploy note the URL, e.g. `https://aftershock-realtime.onrender.com`.
4. (Recommended) set env `ALLOWED_ORIGINS` to your game's address(es), comma-separated:
   `https://your-game.vercel.app,https://your-domain.com`
5. Check `https://aftershock-realtime.onrender.com/health` → `{"ok":true,...}`.

> Render's free plan sleeps after ~15 min idle; the first connection then takes ~30–60 s to wake it.
> A paid instance (or Railway / Fly.io) stays awake.

## 2. Game (Vercel)
1. Vercel → **Add New → Project** → import the repo (framework: Vite, settings come from `vercel.json`).
2. **Environment variable** (Production + Preview):
   `VITE_REALTIME_URL = wss://aftershock-realtime.onrender.com`   (your Render URL, `wss://`)
3. Deploy. Changing the variable later needs a redeploy (it's baked in at build time).

## 3. Play
- **Multiplayer:** Menu → Multiplayer → *Host server* (pick a name) / *Join server* (same name). No IPs.
- **Phone:** Menu → Phone Controller → scan the QR code (mobile data works) or open
  `https://your-game.vercel.app/controller.html` on the phone and enter the code shown.
  Tilt steering works because the site is HTTPS.

## Local / LAN play (unchanged)
`npm run dev` or `npm run phone` still runs everything on your PC (built-in `/mp` and `/ctrl`, LAN QR code).
To test the internet setup locally:
```
npm run realtime                                   # realtime server on :7777
set VITE_REALTIME_URL=ws://localhost:7777 && npx vite build && npx vite preview
```
