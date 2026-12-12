import { CHARACTERS } from '../characters/CharacterLibrary.js';
import { PUBLIC_REALTIME, formatCode } from '../net/realtime.js';
import { VEHICLE_CATALOG } from '../vehicles/VehicleLibrary.js';
import { VEHICLE_TYPES, CAR_COLORS } from '../vehicles/VehicleModel.js';
import { hasSave, readSave } from '../utils/SaveSystem.js';
import { MISSIONS } from '../missions/MissionManager.js';
import { SettingsPage } from './SettingsPage.js';
import { HERO_IDS } from '../heroes/heroDefs.js';
import './menu.css';

const CONTROLS = [
  ['W A S D', 'Move / drive'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump / handbrake'],
  ['F', 'Enter / exit vehicle'],
  ['1 / 2 / 3', 'Fists / pistol / SMG'],
  ['LMB / RMB', 'Fire / aim'],
  ['R', 'Reload (on foot) · flip car'],
  ['Mouse wheel', 'Camera zoom'],
  ['Esc / P', 'Pause menu'],
  ['G', 'Graphics quality'],
  ['T', 'Fast-forward time'],
];

// 20px line icons (stroke = currentColor)
const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  garage: svg('<path d="M3 21V9l9-6 9 6v12"/><path d="M7 21v-7h10v7"/><path d="M7 17h10"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'),
  phone: svg('<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  power: svg('<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>'),
  person: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>'),
  bolt: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  prev: svg('<path d="m15 6-6 6 6 6"/>'),
  next: svg('<path d="m9 6 6 6-6 6"/>'),
};

// Title + pause menu overlay.
export class Menu {
  constructor(game) {
    this.game = game;
    const el = document.createElement('div');
    el.id = 'menu';
    el.innerHTML = `
      <div class="menu-panel">
        <div class="menu-logo-wrap"><img class="menu-logo-img" src="/logo-text.png" alt="AFTERSHOCK" draggable="false"><div class="menu-tagline">An open-world crime sandbox</div></div>
        <div class="menu-sub"></div>
        <div class="menu-buttons"></div>
        <div class="menu-info"></div>
      </div>
      <div class="menu-version">v0.1 ALPHA</div>
      <div class="menu-hints"><span><b>W/S</b> Navigate</span><span><b>Enter</b> Select</span><span><b>Esc</b> Back</span></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.sub = el.querySelector('.menu-sub');
    this.buttons = el.querySelector('.menu-buttons');
    this.info = el.querySelector('.menu-info');
    this.mode = null;
    this.visible = false;
    this.panel = el.querySelector('.menu-panel');
    window.addEventListener('keydown', (e) => this._onKey(e));
    // subtle parallax of the background camera with the mouse (smoothed)
    this._m = { x: 0, y: 0 };
    this._p = { x: 0, y: 0, ax: 0 };
    this._t = 0;
    window.addEventListener('pointermove', (e) => {
      this._m.x = (e.clientX / innerWidth - 0.5) * 2;
      this._m.y = (e.clientY / innerHeight - 0.5) * 2;
    });
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // title-screen background camera: slow orbit + gentle sway + mouse parallax (called by Game each frame)
  sway(cc, dt) {
    cc.yaw += dt * 0.06;
    cc.pitch = 0.32;
    if (this.reduceMotion) return;
    this._t += dt;
    const p = this._p;
    const k = 1 - Math.exp(-3 * dt);
    p.x += (this._m.x - p.x) * k;
    p.y += (this._m.y - p.y) * k;
    const ax = p.x * 0.05 + Math.sin(this._t * 0.35) * 0.012; // yaw offset (applied as a delta: yaw accumulates)
    cc.yaw += ax - p.ax;
    p.ax = ax;
    cc.pitch = 0.32 + p.y * 0.035 + Math.sin(this._t * 0.27) * 0.01;
  }

  _button(label, fn, cls = '', icon = '') {
    const b = document.createElement('button');
    b.className = `menu-btn${cls.includes('primary') ? ' menu-btn--primary' : ''}${cls ? ` ${cls}` : ''}`;
    b.innerHTML = `${icon ? ICON[icon] : ''}<span>${label}</span>`;
    b.style.setProperty('--i', this.buttons.children.length);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this._click();
      fn(b);
    });
    this.buttons.appendChild(b);
    return b;
  }

  // ---- main menu ------------------------------------------------------------------------------------
  _click() {
    this.game.audio?.blip?.(1100);
  }

  // loadout card: portrait + label + name + subtitle, with < > arrows (dir -1 / +1)
  _loadoutCard(icon, kind, info, step) {
    const card = document.createElement('div');
    card.className = 'loadout-card';
    card.tabIndex = 0;
    card.dataset.role = kind;
    const paint = () => {
      const [name, subtitle] = info();
      card.querySelector('.lc-name').textContent = name;
      card.querySelector('.lc-sub').textContent = subtitle;
    };
    card.innerHTML = `<button type="button" class="lc-arrow" data-d="-1" aria-label="Previous ${kind}">${ICON.prev}</button>
      <div class="lc-portrait">${ICON[icon]}</div>
      <div class="lc-body"><small>${kind}</small><b class="lc-name"></b><em class="lc-sub"></em></div>
      <button type="button" class="lc-arrow" data-d="1" aria-label="Next ${kind}">${ICON.next}</button>`;
    paint();
    const go = (d) => {
      this._click();
      step(d);
      paint();
    };
    for (const arrow of card.querySelectorAll('.lc-arrow'))
      arrow.addEventListener('click', (e) => {
        e.stopPropagation();
        go(+arrow.dataset.d);
      });
    card._step = go;
    return card;
  }

  _buildMainMenu() {
    const game = this.game;
    const civLook = () => game.player.civilianLook;
    this._button('Garage', () => this._toggleGarage(), '', 'garage');
    this._button(`Multiplayer${game.multiplayer.online ? ` (${game.multiplayer.playerCount})` : ''}`, () => this._toggleLobby(), '', 'globe');
    this._button('Phone Controller', () => this._togglePhone(), '', 'phone');
    this._button('Settings', () => this._openSettings(), '', 'gear');
    this._button('Quit', () => this._quit(), 'quit', 'power');

    const strip = document.createElement('div');
    strip.className = 'menu-loadout';
    strip.style.setProperty('--i', this.buttons.children.length);
    strip.append(
      this._loadoutCard('person', 'Character', () => [CHARACTERS.find((c) => c.id === civLook())?.name || '', 'Civilian'], (d) => {
        const ids = CHARACTERS.filter((c) => c.out !== 'hero').map((c) => c.id);
        game.player.setLook(ids[(ids.indexOf(civLook()) + d + ids.length) % ids.length]);
      }),
      this._loadoutCard('bolt', 'Hero', () => [game.heroes.def?.name || 'Off', game.heroes.def?.title || 'No powers'], (d) => {
        const seq = [null, ...HERO_IDS];
        game.heroes.setHero(seq[(seq.indexOf(game.heroes.id) + d + seq.length) % seq.length]);
      }),
    );
    this.el.querySelector('.menu-loadout')?.remove();
    this.el.appendChild(strip); // outside the sliding column, so it stays put when Settings opens
  }

  // phone controller START GAME / RESUME: title -> continue a save (or start a new game), pause -> resume
  phoneStart() {
    if (!this.visible || this.loading) return;
    this.el.querySelector('.settings')?.remove();
    this.panel.classList.remove('away');
    this.el.classList.remove('st-open');
    if (this.mode === 'title') {
      if (hasSave()) this.game.loadGame();
      else this.game.newGame();
    } else this.game.resume();
  }

  _openSettings() {
    if (this.settingsPage?.root.isConnected) return;
    this.settingsPage ||= new SettingsPage(this.game, CONTROLS, { click: () => this._click(), onClose: () => { this.panel.classList.remove('away'); this.el.classList.remove('st-open'); } });
    this.panel.classList.add('away'); // main menu slides out
    this.el.classList.add('st-open');
    this.settingsPage.open(this.el);
  }

  _quit() {
    if (this.mode === 'pause' && !confirm('Quit the game? Unsaved progress will be lost.')) return;
    this.game.audio?.ctx?.suspend?.();
    window.close();
    // Browsers only let a page close its own tab when a script opened it. If the tab is still here a moment
    // later, show a goodbye screen and blank the page so nothing keeps running.
    setTimeout(() => {
      if (window.closed) return;
      document.body.innerHTML = '<div style="position:fixed;inset:0;display:grid;place-items:center;background:#0b0b10;color:#fff;font:600 18px system-ui,sans-serif;letter-spacing:.2em;text-align:center">AFTERSHOCK<br><small style="opacity:.6;letter-spacing:.1em">You can close this tab now (Ctrl+W)</small></div>';
      document.title = 'Aftershock';
      this.game.renderer?.setAnimationLoop?.(null);
    }, 250);
  }

  // W/S or up/down moves through the menu, left/right changes a focused loadout card
  _onKey(e) {
    if (!this.visible || this.loading || this.el.querySelector('.settings') || e.target?.type === 'range') return;
    const active = document.activeElement;
    if (active?.classList.contains('loadout-card') && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      active._step(e.code === 'ArrowRight' ? 1 : -1);
      e.preventDefault();
      return;
    }
    const up = e.code === 'ArrowUp' || e.code === 'KeyW';
    const down = e.code === 'ArrowDown' || e.code === 'KeyS';
    if (!up && !down) return;
    const items = [...[...this.buttons.querySelectorAll('.menu-btn:not(:disabled)'), ...this.el.querySelectorAll('.loadout-card')]];
    if (!items.length) return;
    const cur = items.findIndex((x) => x === active || x.contains(active));
    const n = down ? (cur + 1) % items.length : cur <= 0 ? items.length - 1 : cur - 1;
    items[n].focus({ preventScroll: true });
    this._click();
    e.preventDefault();
  }

  show(mode) {
    const game = this.game;
    this.mode = mode;
    this.visible = true;
    this.el.style.display = 'flex';
    this.el.classList.toggle('title', mode === 'title');
    document.getElementById('hud')?.classList.toggle('hidden', mode === 'title');
    this.buttons.innerHTML = '';
    this.info.innerHTML = '';
    if (mode === 'title') {
      this.sub.textContent = 'An open-world crime sandbox';
      const save = readSave();
      if (save) {
        const when = new Date(save.savedAt).toLocaleString();
        this._button(`Continue  ·  $${save.money.toLocaleString('en-US')}`, () => game.loadGame(), 'primary');
        this.info.textContent = `Last save: ${when} · missions ${save.missions?.length || 0}/${MISSIONS.length}`;
      }
      this._button('New Game', () => game.newGame(), save ? '' : 'primary');
    } else {
      this.sub.textContent = 'Paused';
      this._button('Resume', () => game.resume(), 'primary');
      this._button('Save Game', (b) => {
        const ok = game.save(false);
        b.textContent = ok ? 'Saved ✓' : 'Save failed';
        setTimeout(() => (b.textContent = 'Save Game'), 1500);
      });
      if (hasSave()) this._button('Load Game', () => game.loadGame());
      this._button('New Game', () => {
        if (confirm('Start a new game? Unsaved progress will be lost.')) game.newGame();
      });
      const done = MISSIONS.filter((M) => game.missions.completed.has(M.id)).map((M) => M.title);
      this.info.innerHTML =
        `<div>Money $${game.money.toLocaleString('en-US')} · Missions ${done.length}/${MISSIONS.length}</div>` +
        `<div class="menu-missions">${MISSIONS.map((M) => `<span class="${game.missions.completed.has(M.id) ? 'done' : ''}">${M.title}</span>`).join('')}</div>`;
    }
    this._buildMainMenu();
    requestAnimationFrame(() => this.buttons.querySelector('.menu-btn')?.focus({ preventScroll: true }));
  }

  _toggleLobby() {
    const existing = this.el.querySelector('.menu-lobby');
    const mp = this.game.multiplayer;
    if (existing) {
      existing.remove();
      mp.onChange = null;
      return;
    }
    const saved = JSON.parse(localStorage.getItem('streetline.mp') || '{}');
    const div = document.createElement('div');
    div.className = 'menu-phone menu-lobby';
    div.innerHTML = `
      <button class="phone-close" title="Close">✕</button>
      <div class="lobby-form">
        <b>MULTIPLAYER</b>
        <div class="lobby-tabs"><button data-mode="host">Host server</button><button data-mode="join">Join server</button></div>
        <label>Your name <input name="name" maxlength="16"></label>
        <label>Server name <input name="room" maxlength="24" placeholder="e.g. friends"></label>
        <label class="ip-row">Server IP <input name="ip" placeholder="e.g. 192.168.1.20"></label>
        <div class="lobby-hostip"></div>
        <div class="lobby-actions"><button class="join">Start server</button><button class="leave">Leave</button></div>
        <div class="lobby-status"></div>
        <ul class="lobby-players"></ul>
        <div class="phone-help lobby-help"></div>
      </div>`;
    this.el.querySelector('.menu-panel').appendChild(div);
    const $ = (s) => div.querySelector(s);
    $('[name=name]').value = saved.name || `Player${(Math.random() * 900 + 100) | 0}`;
    $('[name=room]').value = saved.room || 'lobby';
    $('[name=ip]').value = saved.ip || '';
    let mode = saved.mode === 'join' ? 'join' : 'host';
    let hostIP = '';
    const setMode = (m) => {
      mode = m;
      for (const b of div.querySelectorAll('.lobby-tabs button')) b.classList.toggle('on', b.dataset.mode === m);
      $('.ip-row').style.display = m === 'join' && !PUBLIC_REALTIME ? '' : 'none';
      $('.join').textContent = m === 'host' ? 'Start server' : 'Join';
      $('.lobby-hostip').innerHTML = m === 'host' && hostIP ? `Friends join with IP <b>${hostIP}</b>` : '';
      if (PUBLIC_REALTIME) {
        // internet play: one shared server, rooms by name — works from any network / IP
        $('.lobby-hostip').innerHTML = m === 'host' ? 'Friends anywhere choose <b>Join server</b> and type the same server name.' : '';
        $('.lobby-help').innerHTML =
          m === 'host' ? 'Pick a unique server name (e.g. <b>neon-42</b>) and press Start.' : 'Type the server name your friend is hosting (not case-sensitive).';
        return;
      }
      $('.lobby-help').innerHTML =
        m === 'host'
          ? 'Pick a server name and press Start. Other PCs on the same Wi-Fi choose <b>Join server</b> and enter this server name and IP.'
          : `Enter the server name and IP shown on the host's screen.${
              location.protocol === 'https:' ? ' If it fails, open <code>https://IP:port</code> once in this browser and accept the certificate warning.' : ''
            }`;
    };
    for (const b of div.querySelectorAll('.lobby-tabs button'))
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        setMode(b.dataset.mode);
      });
    setMode(mode);
    if (!PUBLIC_REALTIME) fetch('/ctrl-info')
      .then((r) => r.json())
      .then((info) => {
        hostIP = info.ips?.[0] ? `${info.ips[0]}${location.port ? `:${location.port}` : ''}` : '';
        setMode(mode);
      })
      .catch(() => {});
    for (const inp of div.querySelectorAll('input')) inp.addEventListener('keydown', (e) => e.stopPropagation());
    const refresh = () => {
      const st = { offline: 'Not connected', connecting: 'Connecting…', online: `${mp.isHost ? 'Hosting' : 'Connected to'} "${mp.room}"`, error: mp.error };
      $('.lobby-status').textContent = mp.status === 'offline' && mp.error ? mp.error : st[mp.status];
      $('.join').disabled = mp.status === 'connecting';
      $('.leave').disabled = !mp.online && mp.status !== 'connecting';
      const ul = $('.lobby-players');
      ul.innerHTML = '';
      if (mp.online) {
        const add = (n, host) => {
          const li = document.createElement('li');
          li.textContent = n + (host ? ' (host)' : '');
          ul.appendChild(li);
        };
        add(`${$('[name=name]').value} (you)`, mp.isHost);
        for (const r of mp.remotes.values()) add(r.name, r.id === mp.hostId);
      }
    };
    mp.onChange = refresh;
    refresh();
    $('.join').addEventListener('click', (e) => {
      e.stopPropagation();
      const cfg = { mode, name: $('[name=name]').value.trim(), room: $('[name=room]').value.trim(), ip: $('[name=ip]').value.trim() };
      if (!cfg.room) return ($('.lobby-status').textContent = 'Enter a server name.');
      if (mode === 'join' && !cfg.ip && !PUBLIC_REALTIME) return ($('.lobby-status').textContent = "Enter the host's IP address.");
      localStorage.setItem('streetline.mp', JSON.stringify(cfg));
      mp.connect({ ...cfg, ip: mode === 'host' ? '' : cfg.ip });
    });
    $('.leave').addEventListener('click', (e) => {
      e.stopPropagation();
      mp.disconnect();
    });
    $('.phone-close').addEventListener('click', (e) => {
      e.stopPropagation();
      div.remove();
      mp.onChange = null;
    });
  }

  async _togglePhone() {
    const existing = this.el.querySelector('.menu-phone');
    if (existing) {
      existing.remove();
      this._phoneUnsub?.();
      return;
    }
    const remote = this.game.remote;
    const div = document.createElement('div');
    div.className = 'menu-phone';
    div.innerHTML = `
      <button class="phone-close" title="Close">✕</button>
      <img alt="QR code" />
      <div class="phone-info">
        <div class="phone-status"></div>
        <div class="phone-url"></div>
        <div class="phone-code"></div>
        <a class="phone-apk" href="https://drive.google.com/file/d/1Ie08nP_y2JGiDsTMDZV686mWmqqjrZMP/view?usp=sharing" target="_blank" rel="noopener noreferrer">Android app: Download Aftershock Controller (APK)</a>
        <div class="phone-help">${
          PUBLIC_REALTIME
            ? 'Scan with your phone (any network, mobile data works too) — or open this site on the phone and enter the code. Tap START and allow motion access for tilt steering.'
            : location.protocol === 'https:'
            ? 'Accept the certificate warning, then tap START and allow motion access.'
            : 'Scan with your phone (same Wi-Fi). Tilt steering needs HTTPS — start the game with <b>npm run phone</b>. Touch steering works now.'
        }</div>
      </div>`;
    this.el.querySelector('.menu-panel').appendChild(div);
    const close = () => {
      div.remove();
      this._phoneUnsub?.();
      this._phoneUnsub = null;
    };
    div.querySelector('.phone-close').addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });
    let wasConnected = remote.pads > 0;
    const refresh = async () => {
      // a phone just connected: show it briefly, then get out of the way
      if (remote.pads > 0 && !wasConnected) setTimeout(() => div.isConnected && close(), 1500);
      wasConnected = remote.pads > 0;
      div.querySelector('.phone-status').textContent = remote.ws
        ? remote.pads
          ? `● ${remote.pads} controller${remote.pads > 1 ? 's' : ''} connected`
          : '○ Waiting for a phone…'
        : PUBLIC_REALTIME
          ? '… Connecting to the controller server'
          : '✕ Controller relay not available (run with npm run dev / npm run phone)';
      div.querySelector('.phone-status').className = `phone-status ${remote.pads ? 'ok' : ''}`;
      if (!remote.code) return;
      div.querySelector('.phone-code').innerHTML = `Code <b>${formatCode(remote.code)}</b>`;
      const url = await remote.controllerURL();
      div.querySelector('.phone-url').textContent = url;
      const { default: QRCode } = await import('qrcode');
      div.querySelector('img').src = await QRCode.toDataURL(url, { margin: 1, width: 360 });
    };
    this._phoneUnsub = remote.onChange(refresh);
    refresh();
  }

  // Vehicle selection: every imported model with its handling numbers; pick one to drive.
  _toggleGarage() {
    const existing = this.el.querySelector('.menu-garage');
    if (existing) {
      existing.remove();
      return;
    }
    const game = this.game;
    const div = document.createElement('div');
    div.className = 'menu-phone menu-garage';
    const cars = VEHICLE_CATALOG.filter((d) => d.select && VEHICLE_TYPES[d.id]);
    const maxV = Math.max(...cars.map((d) => d.maxSpeed));
    const maxA = Math.max(...cars.map((d) => d.engine / d.mass));
    const bar = (v) => `<span class="g-bar"><i style="width:${Math.round(v * 100)}%"></i></span>`;
    div.innerHTML = `
      <button class="phone-close" title="Close">✕</button>
      <div class="garage">
        <b>GARAGE</b>
        <div class="g-colors">${CAR_COLORS.slice(0, 12).map((c) => `<span data-c="${c}" style="background:#${c.toString(16).padStart(6, '0')}"></span>`).join('')}</div>
        <div class="g-list">${cars
          .map(
            (d) => `<button data-id="${d.id}"><b>${d.name}</b><small>${d.cls} · ${Math.round(d.maxSpeed * 3.6)} km/h · ${d.mass} kg</small>
              <span class="g-stats">Speed ${bar(d.maxSpeed / maxV)} Accel ${bar(d.engine / d.mass / maxA)} Grip ${bar((d.grip - 2) / 1.3)}</span></button>`,
          )
          .join('')}</div>
        <div class="phone-help">Pick a car to spawn it beside you and drive. Paint colour applies to models with paint.</div>
      </div>`;
    this.el.querySelector('.menu-panel').appendChild(div);
    div.querySelector('.phone-close').addEventListener('click', (e) => {
      e.stopPropagation();
      div.remove();
    });
    for (const s of div.querySelectorAll('.g-colors span'))
      s.addEventListener('click', (e) => {
        e.stopPropagation();
        game._garageColor = +s.dataset.c;
        for (const o of div.querySelectorAll('.g-colors span')) o.classList.toggle('on', o === s);
        game.player.vehicle?.model.setColor(+s.dataset.c);
      });
    for (const b of div.querySelectorAll('.g-list button'))
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        div.remove();
        game.resume();
        game.spawnPlayerVehicle(b.dataset.id);
      });
  }

  // while shaders compile: disable buttons and show a status line
  setLoading(on) {
    this.loading = on;
    this.el.classList.toggle('loading', on);
    if (!on) requestAnimationFrame(() => this.buttons.querySelector('.menu-btn')?.focus({ preventScroll: true }));
    for (const b of this.buttons.querySelectorAll('button')) b.disabled = on;
    if (on) this.sub.dataset.prev = this.sub.textContent;
    this.sub.textContent = on ? 'Preparing the city…' : this.sub.dataset.prev || this.sub.textContent;
  }

  hide() {
    this.visible = false;
    this.el.style.display = 'none';
    document.getElementById('hud')?.classList.remove('hidden');
    this.el.querySelector('.menu-controls')?.remove();
    this.el.querySelector('.menu-phone')?.remove();
    this._phoneUnsub?.();
  }
}
