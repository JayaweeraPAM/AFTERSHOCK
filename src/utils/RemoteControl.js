// Game side of the phone controller: connects to the relay as "host", receives controller state and
// injects it into Input (analog steering/pedals/stick, held keys, button presses, look deltas).
const MOUSE = { Mouse0: 0, Mouse2: 2 };

import { realtimeBase, PUBLIC_REALTIME } from '../net/realtime.js';

export class RemoteControl {
  constructor(game) {
    this.game = game;
    this.code = localStorage.getItem('streetline.ctrl.code') || '';
    this.pads = 0;
    this.state = null;
    this.lastState = 0;
    this.presses = [];
    this.look = [0, 0];
    this.prevHold = new Set();
    this.statusTimer = 0;
    this.listeners = new Set();
    this._connect();

    game.events.on('playerDamaged', ({ amount }) => this.buzz(Math.min(200, 30 + amount * 4)));
    game.events.on('vehicleDamaged', ({ vehicle, amount }) => {
      if (vehicle === game.player.vehicle && amount > 2) this.buzz(Math.min(250, 40 + amount * 6));
    });
    game.events.on('explosion', () => this.buzz(300));
  }

  _connect() {
    let ws;
    try {
      ws = new WebSocket(`${realtimeBase()}/ctrl?role=host${this.code ? `&code=${this.code}` : ''}`);
    } catch {
      return;
    }
    this.ws = ws;
    ws.onmessage = (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'room') {
        this.code = msg.code;
        this.pads = msg.pads || 0;
        localStorage.setItem('streetline.ctrl.code', msg.code);
        this._notify();
      } else if (msg.type === 'padJoin') {
        this.pads = msg.pads;
        this.game.hud.toast('📱 Phone controller connected', 2.5);
        this._notify();
      } else if (msg.type === 'padLeave') {
        this.pads = msg.pads;
        if (!this.pads) this.game.hud.toast('📱 Phone controller disconnected', 2.5);
        this._notify();
      } else if (msg.t === 's') {
        this.state = msg;
        this.lastState = performance.now();
        this.look[0] += msg.lx || 0;
        this.look[1] += msg.ly || 0;
      } else if (msg.t === 'p') {
        // phone START GAME / RESUME: acts on the PC's menu directly (not a game key)
        if (msg.code === 'MenuStart') this.game.menu.phoneStart();
        else this.presses.push(msg.code);
      }
    };
    ws.onclose = () => {
      this.ws = null;
      this.pads = 0;
      this._notify();
      setTimeout(() => this._connect(), 2500); // relay unavailable (e.g. static hosting) -> keep trying quietly
    };
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _notify() {
    for (const fn of this.listeners) fn(this);
  }

  get active() {
    return this.pads > 0 && this.state && performance.now() - this.lastState < 1000;
  }

  buzz(ms) {
    if (this.pads && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'buzz', ms: Math.round(ms) }));
  }

  // Phone URL for the QR code (uses the PC's LAN address so the phone can reach it).
  async controllerURL() {
    // internet deployment: the phone opens this same site (any network) and pairs by code
    if (PUBLIC_REALTIME) return `${location.origin}${import.meta.env.BASE_URL}controller.html?code=${this.code}`;
    let host = location.host;
    try {
      const info = await (await fetch('/ctrl-info')).json();
      if (info.ips?.length && /^(localhost|127\.)/.test(location.hostname)) host = `${info.ips[0]}:${location.port || info.port}`;
    } catch {
      /* no relay info: fall back to the current host */
    }
    return `${location.protocol}//${host}/controller.html?code=${this.code}`;
  }

  // Called once per frame before the player reads input.
  apply(input) {
    for (const code of this.presses) {
      if (MOUSE[code] !== undefined) input.mousePressed.add(MOUSE[code]);
      else input.pressed.add(code);
    }
    this.presses.length = 0;

    if (!this.active) {
      input.analog = null;
      input.remoteDown.clear();
      input.remoteMouse.clear();
      this.prevHold.clear();
      return;
    }
    const s = this.state;
    input.analog = {
      steer: s.steer || 0, gas: s.gas || 0, brake: s.brake || 0, mx: s.mx || 0, my: s.my || 0, lookBack: !!s.lookBack,
      // tank: absolute gun elevation from the phone slider (-1..1), null when the slider isn't used
      elev: typeof s.elev === 'number' ? Math.max(-1, Math.min(1, s.elev)) : null,
    };
    const hold = new Set(s.hold || []);
    input.remoteDown.clear();
    input.remoteMouse.clear();
    for (const h of hold) {
      if (MOUSE[h] !== undefined) {
        input.remoteMouse.add(MOUSE[h]);
        if (!this.prevHold.has(h)) input.mousePressed.add(MOUSE[h]);
      } else {
        input.remoteDown.add(h);
        if (!this.prevHold.has(h)) input.pressed.add(h);
      }
    }
    this.prevHold = hold;
    // Smooth the look: network packets arrive in bursts, so feed the camera a share of the
    // pending movement each frame instead of everything at once (no stutter, little lag).
    const share = 0.45;
    const dx = this.look[0] * share;
    const dy = this.look[1] * share;
    input.mouseDX += dx;
    input.mouseDY += dy;
    this.look[0] -= dx;
    this.look[1] -= dy;
    if (Math.abs(this.look[0]) < 0.05) this.look[0] = 0;
    if (Math.abs(this.look[1]) < 0.05) this.look[1] = 0;
  }

  // Send game status to the phone (switches its layout between car and on-foot).
  update(dt) {
    this.statusTimer -= dt;
    if (this.statusTimer > 0 || !this.pads || this.ws?.readyState !== 1) return;
    this.statusTimer = 0.2;
    const p = this.game.player;
    const tank = p.vehicle?.turret;
    const hero = this.game.heroes;
    this.ws.send(
      JSON.stringify({
        type: 'status',
        menu: this.game.menu.visible && !this.game.menu.loading ? this.game.menu.mode : null,
        mode: tank ? 'tank' : p.inVehicle ? 'car' : hero?.active ? 'hero' : 'foot',
        hero: hero?.id || null,
        heroMode: hero?.mode,
        energy: hero ? +hero.energy.toFixed(2) : 1,
        reload: tank ? +(tank.reload / 4).toFixed(2) : 0,
        hull: tank ? Math.round(p.vehicle.health) : 0,
        speed: p.vehicle ? Math.abs(p.vehicle.speed) * 3.6 : 0,
        health: p.health,
        wanted: this.game.wanted.level,
      }),
    );
  }
}
