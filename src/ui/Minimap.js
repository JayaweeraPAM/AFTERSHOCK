import { CITY } from '../utils/constants.js';

const PPM = 1.5; // static map pixels per meter
const SIZE = 200; // CSS px

// Rotating radar-style minimap drawn on a canvas: pre-rendered city layer + live blips.
export class Minimap {
  constructor(game) {
    this.game = game;
    const wrap = document.createElement('div');
    wrap.id = 'minimap';
    const canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = SIZE * dpr;
    canvas.style.width = canvas.style.height = `${SIZE}px`;
    wrap.appendChild(canvas);
    document.getElementById('hud').appendChild(wrap);
    this.wrap = wrap;
    this.ctx = canvas.getContext('2d');
    this.dpr = dpr;
    this.zoom = 0.9; // canvas px per meter
    this.static = this._renderCity();
  }

  _renderCity() {
    const city = this.game.city;
    const size = Math.ceil(CITY.size * PPM);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const X = (x) => (x - CITY.origin) * PPM;
    g.fillStyle = '#10142a'; // roads
    g.fillRect(0, 0, size, size);
    for (const b of city.blocks) {
      g.fillStyle = '#262c4a'; // sidewalk
      g.fillRect(X(b.x0), X(b.z0), CITY.blockSize * PPM, CITY.blockSize * PPM);
      const inset = CITY.sidewalk * PPM;
      g.fillStyle = b.type === 'park' ? '#1f4a3a' : '#1b2038';
      g.fillRect(X(b.x0) + inset, X(b.z0) + inset, (CITY.blockSize - CITY.sidewalk * 2) * PPM, (CITY.blockSize - CITY.sidewalk * 2) * PPM);
    }
    for (const bd of city.buildings) {
      g.fillStyle = '#3a2f5e';
      g.fillRect(X(bd.x - bd.w / 2), X(bd.z - bd.d / 2), bd.w * PPM, bd.d * PPM);
      g.strokeStyle = 'rgba(255,47,168,0.35)';
      g.lineWidth = 1;
      g.strokeRect(X(bd.x - bd.w / 2) + 0.5, X(bd.z - bd.d / 2) + 0.5, bd.w * PPM - 1, bd.d * PPM - 1);
    }
    // center line hints on roads
    g.strokeStyle = 'rgba(34,230,255,0.35)';
    g.lineWidth = 1;
    for (const rc of city.roadCenters) {
      g.beginPath();
      g.moveTo(X(rc), 0);
      g.lineTo(X(rc), size);
      g.moveTo(0, X(rc));
      g.lineTo(size, X(rc));
      g.stroke();
    }
    const icon = (p, bg, draw) => {
      if (!p) return;
      const x = X(p.x);
      const y = X(p.z);
      g.fillStyle = bg;
      g.beginPath();
      g.arc(x, y, 14, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff';
      draw(x, y);
    };
    icon(city.hospital, '#c02828', (x, y) => {
      g.fillRect(x - 3, y - 9, 6, 18);
      g.fillRect(x - 9, y - 3, 18, 6);
    });
    icon(city.policeStation, '#2a55c8', (x, y) => {
      g.font = 'bold 16px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('P', x, y + 1);
    });
    return c;
  }

  update(dt, blips) {
    const game = this.game;
    const ctx = this.ctx;
    const d = this.dpr;
    const W = SIZE * d;
    const cx = W / 2;
    const cy = W / 2;
    const player = game.player;
    const pp = player.position;

    // zoom out with speed
    const speed = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
    const want = player.vehicle ? Math.max(0.45, 0.9 - speed * 0.014) : 0.9;
    this.zoom += (want - this.zoom) * Math.min(1, dt * 2);
    const s = this.zoom * d;

    // map orientation follows the camera: forward = up
    const yaw = game.cameraController.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const toMap = (wx, wz) => {
      const dx = wx - pp.x;
      const dz = wz - pp.z;
      return [cx + s * (dx * rx + dz * rz), cy - s * (dx * fx + dz * fz)];
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, W / 2 - 2 * d, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#0a0c18';
    ctx.fillRect(0, 0, W, W);

    // static layer: pixel (u,v) -> world (origin + u/PPM, origin + v/PPM)
    const o = CITY.origin;
    const k = s / PPM;
    ctx.setTransform(
      k * rx,
      -k * fx,
      k * rz,
      -k * fz,
      cx + s * (rx * (o - pp.x) + rz * (o - pp.z)),
      cy - s * (fx * (o - pp.x) + fz * (o - pp.z)),
    );
    ctx.drawImage(this.static, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const R = W / 2 - 8 * d;
    const dot = (wx, wz, color, r = 3.5, clampEdge = false, shape = 'circle') => {
      let [x, y] = toMap(wx, wz);
      const ddx = x - cx;
      const ddy = y - cy;
      const len = Math.hypot(ddx, ddy);
      if (len > R) {
        if (!clampEdge) return;
        x = cx + (ddx / len) * R;
        y = cy + (ddy / len) * R;
      }
      ctx.fillStyle = color;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 1.5 * d;
      ctx.beginPath();
      if (shape === 'square') ctx.rect(x - r * d, y - r * d, r * 2 * d, r * 2 * d);
      else ctx.arc(x, y, r * d, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };

    // pickups
    for (const it of game.pickups.items) {
      const col = { health: '#ff5050', armor: '#4a90f0', cash: '#5fd36a', ammo: '#d0a030' }[it.type];
      dot(it.mesh.position.x, it.mesh.position.z, col, 2.2);
    }
    // police: flashing red/blue
    const flash = Math.floor(performance.now() / 250) % 2 === 0;
    for (const v of game.police.cars) dot(v.position.x, v.position.z, flash ? '#ff3030' : '#3060ff', 4, false, 'square');
    for (const o2 of game.npcs.officers) if (o2.alive) dot(o2.pos.x, o2.pos.z, '#5a8cff', 2.4);
    // mission blips (clamped to the edge so you can always find them)
    for (const b of blips) {
      dot(b.pos.x, b.pos.z, b.color, b.kind === 'mission' ? 5 : 5.5, true, b.kind === 'target' ? 'square' : 'circle');
    }

    // player arrow
    const f = player.vehicle ? player.vehicle.forward : { x: Math.sin(player.facing), z: Math.cos(player.facing) };
    const ax = f.x * rx + f.z * rz;
    const ay = -(f.x * fx + f.z * fz);
    const ang = Math.atan2(ay, ax);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5 * d;
    ctx.beginPath();
    ctx.moveTo(0, -8 * d);
    ctx.lineTo(6 * d, 7 * d);
    ctx.lineTo(0, 3 * d);
    ctx.lineTo(-6 * d, 7 * d);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // north indicator
    const [nx, ny] = toMap(pp.x, pp.z - 1000);
    const nl = Math.hypot(nx - cx, ny - cy);
    const npx = cx + ((nx - cx) / nl) * (W / 2 - 12 * d);
    const npy = cy + ((ny - cy) / nl) * (W / 2 - 12 * d);
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${11 * d}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', npx, npy);
    ctx.restore();

    // wanted: flashing border
    const wanted = game.wanted;
    ctx.lineWidth = 4 * d;
    ctx.strokeStyle = wanted.level > 0 ? (flash ? '#ff3030' : '#3060ff') : 'rgba(34,230,255,0.85)';
    ctx.beginPath();
    ctx.arc(cx, cy, W / 2 - 2 * d, 0, Math.PI * 2);
    ctx.stroke();
  }
}
