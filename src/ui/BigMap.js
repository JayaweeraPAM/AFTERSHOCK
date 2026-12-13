// Full-screen city map (M). North-up, wheel to zoom, drag to pan.
//   left click  -> set a GPS waypoint (route shown here, on the minimap and as a beam in the world)
//   right click -> clear the waypoint          M / Esc -> close
// The game keeps running behind it (it's multiplayer-safe); player controls are held while it's open.
import { CITY } from '../utils/constants.js';
import { PLAYER_COLORS, MAP_PPM } from './Minimap.js';

export class BigMap {
  constructor(game) {
    this.game = game;
    this.open = false;
    const el = (this.el = document.createElement('div'));
    el.id = 'bigmap';
    el.innerHTML =
      '<canvas></canvas><div class="bm-help"><b>Left click</b> set waypoint · <b>Right click</b> clear · <b>Wheel</b> zoom · <b>Drag</b> pan · <b>M</b> / <b>Esc</b> close</div><div class="bm-info"></div>';
    el.style.display = 'none';
    document.body.appendChild(el);
    this.canvas = el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.info = el.querySelector('.bm-info');
    this.scale = 1; // screen px per meter
    this.cx = 0; // world point at the centre of the screen
    this.cz = 0;

    window.addEventListener('keydown', (e) => this._onKey(e), true);
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [wx, wz] = this._toWorld(e.offsetX, e.offsetY);
      const k = Math.exp(-e.deltaY * 0.0015);
      this.scale = Math.max(this.minScale, Math.min(6, this.scale * k));
      // zoom about the cursor
      const [wx2, wz2] = this._toWorld(e.offsetX, e.offsetY);
      this.cx += wx - wx2;
      this.cz += wz - wz2;
      this._clampView();
    }, { passive: false });
    let drag = null;
    this.canvas.addEventListener('mousedown', (e) => {
      drag = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz, moved: false, button: e.button };
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag || !this.open) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved && drag.button === 0) {
        this.cx = drag.cx - dx / this.scale;
        this.cz = drag.cz - dy / this.scale;
        this._clampView();
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (!drag || !this.open) return (drag = null);
      const d = drag;
      drag = null;
      if (d.moved) return;
      const r = this.canvas.getBoundingClientRect();
      const [wx, wz] = this._toWorld(e.clientX - r.left, e.clientY - r.top);
      if (d.button === 0) this.game.nav.setTarget(wx, wz);
      else if (d.button === 2) this.game.nav.clear();
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get available() {
    const g = this.game;
    return !g.paused && !g.menu?.visible && !g.multiplayer?.chat?.open;
  }

  _onKey(e) {
    if (this.open) {
      if (e.code === 'KeyM' || e.code === 'Escape') {
        e.preventDefault();
        this.close();
      }
      e.stopImmediatePropagation(); // nothing else reacts while the map is up
      return;
    }
    if (e.code === 'KeyM' && !e.repeat && this.available) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.show();
    }
  }

  show() {
    this.open = true;
    this.el.style.display = '';
    const g = this.game;
    g.input.down.clear();
    g.input.mouseDown.clear();
    g.chatOpen = true; // reuse: releasing the pointer must not pause the game
    if (document.pointerLockElement) document.exitPointerLock?.();
    this._resize();
    // start centred on the player, fitting most of the city
    const p = g.player.position;
    this.minScale = Math.min(this.W, this.H) / (CITY.size * 1.05);
    this.scale = Math.max(this.minScale, this.minScale * 1.6);
    this.cx = p.x;
    this.cz = p.z;
    this._clampView();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.el.style.display = 'none';
    this.game.chatOpen = false;
    if (!this.game.paused) {
      const p = this.game.renderer.domElement.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    }
  }

  _resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = innerWidth;
    this.H = innerHeight;
    this.dpr = dpr;
    this.canvas.width = this.W * dpr;
    this.canvas.height = this.H * dpr;
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
  }

  _clampView() {
    const h = CITY.size / 2;
    this.cx = Math.max(-h, Math.min(h, this.cx));
    this.cz = Math.max(-h, Math.min(h, this.cz));
  }

  _toScreen(wx, wz) {
    return [this.W / 2 + (wx - this.cx) * this.scale, this.H / 2 + (wz - this.cz) * this.scale];
  }

  _toWorld(sx, sy) {
    return [this.cx + (sx - this.W / 2) / this.scale, this.cz + (sy - this.H / 2) / this.scale];
  }

  update() {
    if (!this.open) return;
    if (!this.available) return this.close();
    if (this.W !== innerWidth || this.H !== innerHeight) this._resize();
    const g = this.game;
    const ctx = this.ctx;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = 'rgba(4,6,14,0.94)';
    ctx.fillRect(0, 0, this.W, this.H);

    // city layer (the minimap's pre-rendered canvas, north-up)
    const st = g.minimap.static;
    const [ox, oy] = this._toScreen(CITY.origin, CITY.origin);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(st, ox, oy, (st.width / MAP_PPM) * this.scale, (st.height / MAP_PPM) * this.scale);

    // route
    const nav = g.nav;
    if (nav.route.length > 1) {
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const [w, c] of [[9, 'rgba(0,0,0,0.6)'], [5, '#ff3df0']]) {
        ctx.lineWidth = w;
        ctx.strokeStyle = c;
        ctx.beginPath();
        nav.route.forEach((p, i) => {
          const [x, y] = this._toScreen(p.x, p.z);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
    }
    if (nav.target) this._pin(nav.target.x, nav.target.z);

    // mission blips
    for (const b of g.missions.blips) this._dot(b.pos.x, b.pos.z, b.color, 7);

    // other players
    const mp = g.multiplayer;
    if (mp?.online) {
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      for (const r of mp.remotes.values()) {
        if (!r.model.group.visible) continue;
        const col = PLAYER_COLORS[r.id % PLAYER_COLORS.length];
        const [x, y] = this._dot(r.pos.x, r.pos.z, r.dead ? '#777' : col, 7);
        const tw = ctx.measureText(r.name).width;
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(x + 10, y - 9, tw + 8, 18);
        ctx.fillStyle = col;
        ctx.fillText(r.name, x + 14, y + 1);
      }
    }

    // player arrow
    const pl = g.player;
    const f = pl.vehicle ? pl.vehicle.forward : { x: Math.sin(pl.facing), z: Math.cos(pl.facing) };
    const [px, py] = this._toScreen(pl.position.x, pl.position.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(f.z, f.x) + Math.PI / 2);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 9);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this.info.textContent = nav.target ? `Waypoint: ${Math.round(nav.distance)} m` : 'Click a spot on the map to set a waypoint';
  }

  _dot(wx, wz, color, r) {
    const ctx = this.ctx;
    const [x, y] = this._toScreen(wx, wz);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    return [x, y];
  }

  _pin(wx, wz) {
    const ctx = this.ctx;
    const [x, y] = this._toScreen(wx, wz);
    ctx.fillStyle = '#ff3df0';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 12, y - 14, x - 10, y - 28, x, y - 28);
    ctx.bezierCurveTo(x + 10, y - 28, x + 12, y - 14, x, y);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x, y - 19, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}
