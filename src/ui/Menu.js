import { CHARACTERS } from '../characters/CharacterLibrary.js';
import { PUBLIC_REALTIME, formatCode } from '../net/realtime.js';
import { VEHICLE_CATALOG } from '../vehicles/VehicleLibrary.js';
import { VEHICLE_TYPES, CAR_COLORS } from '../vehicles/VehicleModel.js';
import { hasSave, readSave } from '../utils/SaveSystem.js';
import { MISSIONS } from '../missions/MissionManager.js';
import { SettingsPage } from './SettingsPage.js';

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

// Title + pause menu overlay.
export class Menu {
  constructor(game) {
    this.game = game;
    const el = document.createElement('div');
    el.id = 'menu';
    el.innerHTML = `
      <div class="menu-panel">
        <img class="menu-logo-img" src="/logo.png" alt="AFTERSHOCK" draggable="false">
        <div class="menu-sub"></div>
        <div class="menu-buttons"></div>
        <div class="menu-info"></div>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.sub = el.querySelector('.menu-sub');
    this.buttons = el.querySelector('.menu-buttons');
    this.info = el.querySelector('.menu-info');
    this.mode = null;
    this.visible = false;
    this.panel = el.querySelector('.menu-panel');
    window.addEventListener('keydown', (e) => this._onKey(e));
  }

  _button(label, fn, cls = '') {
    const b = document.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this._click();
      fn(b);
    });
    this.buttons.appendChild(b);
    return b;
  }

  // ---- main menu: Character / Hero cards, then the action buttons ------------------------------
  _click() {
    this.game.audio?.blip?.(1100);
  }

  // compact card: icon + name + small subtitle; fn() cycles the selection, info() -> [name, subtitle]
  _card(icon, kind, info, fn) {
    const b = document.createElement('button');
    b.className = 'card';
    b.dataset.role = kind;
    const paint = () => {
      const [name, subtitle] = info();
      b.innerHTML = `<span class="card-ico">${icon}</span><span class="card-txt"><small>${kind}</small><b>${name}</b><em>${subtitle}</em></span>`;
    };
    paint();
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this._click();
      fn();
      paint();
    });
    return b;
  }

  _buildMainMenu() {
    const game = this.game;
    const civLook = () => game.player.civilianLook;
    const row = document.createElement('div');
    row.className = 'menu-cards';
    row.append(
      this._card('\u{1F464}', 'Character', () => [CHARACTERS.find((c) => c.id === civLook())?.name || '', 'Tap to change'], () => {
        const ids = CHARACTERS.filter((c) => c.out !== 'hero').map((c) => c.id);
        game.player.setLook(ids[(ids.indexOf(civLook()) + 1) % ids.length]);
      }),
      this._card('\u{1F9B8}', 'Hero', () => [game.heroes.def?.name || 'Off', game.heroes.def?.title || 'Tap to choose'], () => game.heroes.cycle()),
    );
    this.buttons.appendChild(row);
    this._button('\u{1F697} Garage', () => this._toggleGarage(), 'wide');
    this._button(`\u{1F310} Multiplayer${game.multiplayer.online ? ` (${game.multiplayer.playerCount})` : ''}`, () => this._toggleLobby(), 'wide');
    this._button('\u{1F4F1} Phone Controller', () => this._togglePhone(), 'wide');
    this._button('\u2699 Settings', () => this._openSettings(), 'wide');
    this._button('Quit', () => this._quit(), 'wide quit');
  }

  _openSettings() {
    if (this.settingsPage?.root.isConnected) return;
    this.settingsPage ||= new SettingsPage(this.game, CONTROLS, { click: () => this._click(), onClose: () => this.panel.classList.remove('away') });
    this.panel.classList.add('away'); // main menu slides out
    this.settingsPage.open(this.el);
  }

  _quit() {
    // browsers only allow window.close() for script-opened tabs: otherwise fall back to the title screen
    if (this.mode === 'pause') {
      if (confirm('Quit to the title screen? Unsaved progress will be lost.')) location.reload();
    } else window.close();
  }

  // up / down / enter / esc on the main menu
  _onKey(e) {
    if (!this.visible || this.loading || this.el.querySelector('.settings') || e.target?.type === 'range') return;
    if (e.code !== 'ArrowUp' && e.code !== 'ArrowDown') return;
    const items = [...this.buttons.querySelectorAll('button:not(:disabled)')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const n = e.code === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
    items[n].focus();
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
