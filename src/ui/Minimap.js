import { CITY } from '../utils/constants.js';

// Circular radar minimap (bottom-left): dark glass ring with a soft amber glow, muted city layer,
// distinct blip icons, amber player arrow with a view cone, edge arrows for off-range blips, optional
// amber GPS route, and a district pill underneath. Drawn on one canvas sized to the CSS box (DPR-aware).
//
// Hooks (all optional; without them it reads the game state itself):
//   minimap.setPlayer(x, z, heading)   heading = radians, 0 = facing +z (world)
//   minimap.setBlips([{ x, z, type: 'mission'|'shop'|'vehicle'|'objective'|'enemy', color? }])  extra blips
//   minimap.setDistrict(name)          pill under the map (fade-swap on change)
//   minimap.setRoute([{ x, z }, ...])  amber GPS line (null = use the game's navigation)
//   minimap.rotate = true | false      rotate with the camera heading (default) or north-up

const PPM = 1.5; // static map pixels per metre
export const MAP_PPM = PPM;
// distinct colours for other players (by player id); also used for their name tags above their heads
export const PLAYER_COLORS = ['#ff5fd2', '#ffb020', '#4dd0ff', '#9dff5a', '#c38bff', '#ff6b5a', '#5affc8', '#ffe45a'];

const ACCENT = '#f5a623';
const FONT = 'Rajdhani, Inter, "Segoe UI", system-ui, sans-serif';

export class Minimap {
  constructor(game) {
    this.game = game;
    this.rotate = true;
    this._player = null; // external override { x, z, heading }
    this._blips = []; // external extra blips
    this._route = null; // external route override
    const wrap = document.createElement('div');
    wrap.id = 'minimap';
    wrap.innerHTML = '<canvas></canvas>';
    const pill = document.createElement('div');
    pill.id = 'mm-district';
    pill.innerHTML = '<span></span>';
    const hud = document.getElementById('hud');
    hud.appendChild(wrap);
    hud.appendChild(pill);
    this.wrap = wrap;
    this.pill = pill;
    this.canvas = wrap.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.zoom = 0.9; // CSS px per metre at the reference size (200 px)
    this.static = this._renderCity();
    this._resize();
    new ResizeObserver(() => this._resize()).observe(wrap);
  }

  // ---- hooks ----
  setPlayer(x, z, heading) {
    this._player = { x, z, heading };
  }

  setBlips(list) {
    this._blips = Array.isArray(list) ? list : [];
  }

  setRoute(points) {
    this._route = points && points.length > 1 ? points : null;
  }

  setDistrict(name) {
    if (!name || name === this._district) return;
    this._district = name;
    for (const old of this.pill.querySelectorAll('span')) {
      old.classList.add('out');
      setTimeout(() => old.remove(), 320);
    }
    const next = document.createElement('span');
    next.textContent = name;
    next.className = 'in';
    this.pill.appendChild(next);
    requestAnimationFrame(() => requestAnimationFrame(() => next.classList.remove('in')));
  }

  // backing canvas: CSS size x DPR, capped at 384 px (the map is redrawn at 30 Hz, so keep it small)
  _resize() {
    const size = this.wrap.clientWidth || 200;
    const px = Math.min(384, Math.round(size * Math.min(2, window.devicePixelRatio || 1)));
    this.size = size;
    this.dpr = px / size;
    this.canvas.width = this.canvas.height = px;
  }

  // muted, desaturated city layer (charcoal roads, slightly lighter blocks) so blips stand out
  _renderCity() {
    const city = this.game.city;
    const size = Math.ceil(CITY.size * PPM);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const X = (x) => (x - CITY.origin) * PPM;
    g.fillStyle = '#4b5263'; // roads: clearly lighter than the blocks
    g.fillRect(0, 0, size, size);
    for (const b of city.blocks) {
      g.fillStyle = '#3a404d'; // sidewalk ring
      g.fillRect(X(b.x0), X(b.z0), CITY.blockSize * PPM, CITY.blockSize * PPM);
      const inset = CITY.sidewalk * PPM;
      g.fillStyle = b.type === 'park' ? '#34503f' : '#2a2f3a';
      g.fillRect(X(b.x0) + inset, X(b.z0) + inset, (CITY.blockSize - CITY.sidewalk * 2) * PPM, (CITY.blockSize - CITY.sidewalk * 2) * PPM);
    }
    for (const bd of city.buildings) {
      g.fillStyle = '#5a6274';
      g.fillRect(X(bd.x - bd.w / 2), X(bd.z - bd.d / 2), bd.w * PPM, bd.d * PPM);
      g.strokeStyle = 'rgba(255,255,255,0.12)';
      g.lineWidth = 1;
      g.strokeRect(X(bd.x - bd.w / 2) + 0.5, X(bd.z - bd.d / 2) + 0.5, bd.w * PPM - 1, bd.d * PPM - 1);
    }
    const mall = city.mall;
    if (mall) {
      g.fillStyle = '#6a7286';
      g.fillRect(X(mall.X0), X(mall.Z0), (mall.X1 - mall.X0) * PPM, (mall.Z1 - mall.Z0) * PPM);
    }
    for (const r of city.flyRoutes || []) {
      g.strokeStyle = 'rgba(220,226,240,0.28)';
      g.lineWidth = r.half * 2 * PPM;
      g.beginPath();
      r.pts.forEach((p, k) => (k ? g.lineTo(X(p.x), X(p.z)) : g.moveTo(X(p.x), X(p.z))));
      g.stroke();
    }
    // faint lane centre lines
    g.strokeStyle = 'rgba(255,255,255,0.14)';
    g.lineWidth = 1;
    for (const rc of city.roadCenters) {
      g.beginPath();
      g.moveTo(X(rc), 0);
      g.lineTo(X(rc), size);
      g.moveTo(0, X(rc));
      g.lineTo(size, X(rc));
      g.stroke();
    }
    // landmark icons (quiet)
    const icon = (p, bg, draw) => {
      if (!p) return;
      const x = X(p.x);
      const y = X(p.z);
      g.fillStyle = bg;
      g.beginPath();
      g.arc(x, y, 12, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e8ecf2';
      draw(x, y);
    };
    icon(city.hospital, '#7a2a2a', (x, y) => {
      g.fillRect(x - 2.5, y - 7.5, 5, 15);
      g.fillRect(x - 7.5, y - 2.5, 15, 5);
    });
    icon(city.policeStation, '#2a3f72', (x, y) => {
      g.font = 'bold 14px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('P', x, y + 1);
    });
    return c;
  }

  update(dt, missionBlips = []) {
    // redrawn every frame for smooth rotation (the city layer is pre-rendered once; this is one drawImage + blips)
    const game = this.game;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const cx = W / 2;
    const cy = W / 2;
    const unit = (this.size / 200) * this.dpr; // one "design px" at the 200 px reference size
    const player = game.player;
    const pp = this._player || player.position;
    const t = performance.now() / 1000;

    // zoom out with speed
    const speed = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
    const want = player.vehicle ? Math.max(0.45, 0.9 - speed * 0.014) : 0.9;
    this.zoom += (want - this.zoom) * Math.min(1, dt * 2);
    const s = this.zoom * unit;

    // orientation: camera heading up (rotate) or north up
    const camYaw = game.cameraController.yaw;
    const yaw = this.rotate ? camYaw : 0;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const toMap = (wx, wz) => {
      const dx = wx - pp.x;
      const dz = wz - pp.z;
      return [cx + s * (dx * rx + dz * rz), cy - s * (dx * fx + dz * fz)];
    };
    const dirAngle = (hx, hz) => Math.atan2(-(hx * fx + hz * fz), hx * rx + hz * rz); // screen angle of a world direction

    const rMap = W / 2 - 10 * this.dpr; // the map lens sits 10 px inside the disk frame (rim band outside it)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rMap, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#20242e';
    ctx.fillRect(0, 0, W, W);

    // static layer: pixel (u,v) -> world (origin + u/PPM, origin + v/PPM)
    const o = CITY.origin;
    const k = s / PPM;
    ctx.setTransform(k * rx, -k * fx, k * rz, -k * fz, cx + s * (rx * (o - pp.x) + rz * (o - pp.z)), cy - s * (fx * (o - pp.x) + fz * (o - pp.z)));
    ctx.drawImage(this.static, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const R = rMap - 7 * unit; // blip clamp radius
    // project; off-range -> clamped to the rim
    const place = (wx, wz, clamp) => {
      const [x, y] = toMap(wx, wz);
      const ddx = x - cx;
      const ddy = y - cy;
      const len = Math.hypot(ddx, ddy);
      if (len <= R) return [x, y, false, 0];
      if (!clamp) return null;
      return [cx + (ddx / len) * R, cy + (ddy / len) * R, true, Math.atan2(ddy, ddx)];
    };
    const outline = () => {
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 1.3 * unit;
      ctx.fill();
      ctx.stroke();
    };
    const edgeArrow = (x, y, ang, color) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(6 * unit, 0);
      ctx.lineTo(-4 * unit, -5 * unit);
      ctx.lineTo(-4 * unit, 5 * unit);
      ctx.closePath();
      outline();
      ctx.restore();
    };
    const dot = (x, y, r, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r * unit, 0, Math.PI * 2);
      outline();
    };
    const drawBlip = (b) => {
      const type = b.type;
      const p = place(b.x, b.z, type !== 'shop' && type !== 'pickup' && type !== 'cop');
      if (!p) return;
      const [x, y, clamped, ang] = p;
      const color = b.color || (type === 'mission' ? ACCENT : type === 'enemy' ? '#ff5a4e' : '#eef1f6');
      if (clamped) return edgeArrow(x, y, ang, color);
      if (type === 'mission') {
        ctx.shadowColor = 'rgba(245,166,35,0.8)';
        ctx.shadowBlur = 6 * unit;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y - 6 * unit);
        ctx.lineTo(x + 5 * unit, y);
        ctx.lineTo(x, y + 6 * unit);
        ctx.lineTo(x - 5 * unit, y);
        ctx.closePath();
        outline();
        ctx.shadowBlur = 0;
      } else if (type === 'objective') {
        const ph = (t * 1.1) % 1;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 1 - ph;
        ctx.lineWidth = 1.6 * unit;
        ctx.beginPath();
        ctx.arc(x, y, (4 + ph * 9) * unit, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        dot(x, y, 3.2, color);
      } else if (type === 'vehicle' || type === 'cop') {
        // small car glyph, pointing along the map's up axis
        ctx.save();
        ctx.translate(x, y);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(-3.5 * unit, -6 * unit, 7 * unit, 12 * unit, 2 * unit);
        outline();
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(-2.4 * unit, -3 * unit, 4.8 * unit, 3.6 * unit);
        ctx.restore();
      } else if (type === 'enemy') {
        dot(x, y, 4, color);
      } else {
        dot(x, y, type === 'pickup' ? 2.2 : 2.8, color); // shop / pickup: small white dot
      }
    };

    // GPS route (amber)
    const route = this._route || game.nav?.route;
    if (route && route.length > 1) {
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const [w, c] of [[5, 'rgba(0,0,0,0.5)'], [2.6, ACCENT]]) {
        ctx.lineWidth = w * unit;
        ctx.strokeStyle = c;
        ctx.beginPath();
        route.forEach((p, i) => {
          const [x, y] = toMap(p.x, p.z);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
    }

    // game blips -> typed list
    const flash = Math.floor(t * 4) % 2 === 0;
    const list = [];
    for (const it of game.pickups?.items || []) list.push({ x: it.mesh.position.x, z: it.mesh.position.z, type: 'pickup', color: 'rgba(238,241,246,0.85)' });
    for (const v of game.police?.cars || []) list.push({ x: v.position.x, z: v.position.z, type: 'cop', color: flash ? '#ff4a4a' : '#4a78ff' });
    for (const o2 of game.npcs?.officers || []) if (o2.alive) list.push({ x: o2.pos.x, z: o2.pos.z, type: 'pickup', color: '#7a9cff' });
    for (const b of missionBlips) {
      const type = { mission: 'mission', target: 'objective', vehicle: 'vehicle', enemy: 'enemy' }[b.kind] || 'objective';
      // missions: amber (dimmed when completed); others keep their mission colour
      const color = type === 'mission' ? (b.color === '#b08a30' ? '#8c7650' : ACCENT) : type === 'objective' ? '#ffffff' : b.color;
      list.push({ x: b.pos.x, z: b.pos.z, type, color });
    }
    const nav = game.nav;
    if (!this._route && nav?.target) list.push({ x: nav.target.x, z: nav.target.z, type: 'objective', color: ACCENT });
    for (const b of this._blips) list.push(b);
    for (const b of list) drawBlip(b);

    // other multiplayer players: coloured dot + name tag (edge arrow when out of range)
    const mp = game.multiplayer;
    if (mp?.online) {
      ctx.font = `600 ${Math.max(12 * this.dpr, 11 * unit)}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      for (const r of mp.remotes.values()) {
        if (!r.model.group.visible) continue;
        const col = r.dead ? '#777' : PLAYER_COLORS[r.id % PLAYER_COLORS.length];
        const [x, y, clamped, ang] = place(r.pos.x, r.pos.z, true);
        if (clamped) edgeArrow(x, y, ang, col);
        else dot(x, y, 4.2, col);
        const name = r.name.length > 12 ? r.name.slice(0, 11) + '…' : r.name;
        const tw = ctx.measureText(name).width;
        const lx = x > cx + W * 0.15 ? x - 9 * unit - tw : x + 9 * unit;
        ctx.fillStyle = 'rgba(8,9,13,0.72)';
        ctx.fillRect(lx - 3 * unit, y - 7 * unit, tw + 6 * unit, 14 * unit);
        ctx.fillStyle = col;
        ctx.fillText(name, lx, y + 0.5 * unit);
      }
    }

    // view cone (camera direction) + amber player arrow (character / vehicle heading)
    const camAng = dirAngle(-Math.sin(camYaw), -Math.cos(camYaw));
    const coneR = 46 * unit;
    const cone = ctx.createRadialGradient(cx, cy, 0, cx, cy, coneR);
    cone.addColorStop(0, 'rgba(245,166,35,0.26)');
    cone.addColorStop(1, 'rgba(245,166,35,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, coneR, camAng - 0.5, camAng + 0.5);
    ctx.closePath();
    ctx.fill();
    let hx;
    let hz;
    if (this._player && this._player.heading != null) {
      hx = Math.sin(this._player.heading);
      hz = Math.cos(this._player.heading);
    } else {
      const f = player.vehicle ? player.vehicle.forward : { x: Math.sin(player.facing), z: Math.cos(player.facing) };
      hx = f.x;
      hz = f.z;
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dirAngle(hx, hz) + Math.PI / 2);
    ctx.fillStyle = ACCENT;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 1.4 * unit;
    ctx.beginPath();
    if (player.vehicle) {
      // car glyph: body + windscreen + rear window
      ctx.roundRect(-5 * unit, -9 * unit, 10 * unit, 18 * unit, 3 * unit);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(20,16,8,0.8)';
      ctx.fillRect(-3.6 * unit, -5 * unit, 7.2 * unit, 3.6 * unit);
      ctx.fillRect(-3.6 * unit, 3.6 * unit, 7.2 * unit, 2.4 * unit);
    } else {
      ctx.moveTo(0, -8 * unit);
      ctx.lineTo(6 * unit, 7 * unit);
      ctx.lineTo(0, 3.5 * unit);
      ctx.lineTo(-6 * unit, 7 * unit);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // dim slightly + vignette toward the edge of the lens
    const sh = ctx.createRadialGradient(cx, cy, rMap * 0.45, cx, cy, rMap);
    sh.addColorStop(0, 'rgba(5,6,10,0.12)');
    sh.addColorStop(1, 'rgba(5,6,10,0.62)');
    ctx.fillStyle = sh;
    ctx.fillRect(0, 0, W, W);
    ctx.restore();

    // thin dark ring (flashes red / blue while wanted) + N marker riding the ring
    // lens edge (flashes red / blue while wanted)
    const wanted = game.wanted?.level > 0;
    ctx.lineWidth = (wanted ? 2.5 : 1.5) * this.dpr;
    ctx.strokeStyle = wanted ? (flash ? 'rgba(255,60,60,0.95)' : 'rgba(70,110,255,0.95)') : 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.arc(cx, cy, rMap, 0, Math.PI * 2);
    ctx.stroke();
    // rim: tick marks every 30 deg (turning with the map) + the N marker orbiting the edge
    const nAng = dirAngle(0, -1);
    const band = W / 2 - rMap; // rim width
    ctx.strokeStyle = 'rgba(245,166,35,0.4)';
    ctx.lineWidth = 1.2 * this.dpr;
    for (let k = 1; k < 12; k++) {
      const a = nAng + (k * Math.PI) / 6;
      const r0 = rMap + band * 0.3;
      const r1 = rMap + band * (k % 3 === 0 ? 0.85 : 0.65);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
    const nr = rMap + band * 0.15;
    const npx = cx + Math.cos(nAng) * nr;
    const npy = cy + Math.sin(nAng) * nr;
    ctx.fillStyle = 'rgba(11,13,20,0.95)';
    ctx.beginPath();
    ctx.arc(npx, npy, 7 * this.dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(245,166,35,0.55)';
    ctx.lineWidth = 1 * this.dpr;
    ctx.stroke();
    ctx.fillStyle = ACCENT;
    ctx.font = `700 ${11 * this.dpr}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', npx, npy + 0.5 * unit);
  }
}
