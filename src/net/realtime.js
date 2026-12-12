// Where the realtime server lives (multiplayer /mp + phone controller /ctrl).
//   * Internet deployment (game on Vercel): set VITE_REALTIME_URL at build time, e.g.
//       VITE_REALTIME_URL=wss://aftershock-realtime.onrender.com
//     -> everyone, on any network, uses that one server; phones pair by code only.
//   * Not set (npm run dev / phone / preview on a LAN): the game's own host, as before.
export const REALTIME_URL = String(import.meta.env.VITE_REALTIME_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/^http/i, 'ws');

// true when playing over the internet through the shared public server
export const PUBLIC_REALTIME = !!REALTIME_URL;

export function realtimeBase() {
  if (REALTIME_URL) return REALTIME_URL;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}`;
}

// pairing codes look like "K7P2QX"; shown as "K7P-2QX"
export const formatCode = (c) => (c && c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : c || '');
