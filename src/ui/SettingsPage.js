// Settings page (full-screen overlay): vertical tabs on the left, content on the right.
// Graphics / World / Audio / Controls. Everything applies live and is persisted by the game
// (quality -> localStorage 'streetline.quality', weather + time -> game.saveSettings(), audio -> AudioEngine).

const QUALITIES = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['ultra', 'Ultra'],
];
// weather: only what the game supports
const WEATHER = [
  [false, 'Clear'],
  [true, 'Rain'],
];
// labels must match Game.timeModeLabel values
const TIMES = [
  ['Day/night cycle', 'Cycle'],
  ['Always morning', 'Morning'],
  ['Always noon', 'Noon'],
  ['Always sunset', 'Sunset'],
  ['Always night', 'Night'],
];
const DENSITY = [
  ['low', 'Low'],
  ['normal', 'Normal'],
  ['high', 'High'],
  ['max', 'Max'],
];
const AUDIO = [
  ['master', 'Master'],
  ['music', 'Music'],
  ['sfx', 'Effects'],
];

const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

// segmented control: options [[value,label]], get() -> current value, set(value)
function segmented(options, get, set) {
  const wrap = el('div', 'st-seg');
  wrap.setAttribute('role', 'radiogroup');
  const paint = () => {
    for (const b of wrap.children) {
      const on = b._v === get();
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    }
  };
  for (const [v, label] of options) {
    const b = el('button', '', label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b._v = v;
    b.addEventListener('click', () => {
      set(v);
      paint();
    });
    wrap.appendChild(b);
  }
  paint();
  return wrap;
}

function field(label, hint, control) {
  const f = el('div', 'st-field');
  f.append(el('div', 'st-label', `<b>${label}</b>${hint ? `<small>${hint}</small>` : ''}`), control);
  return f;
}

// ---- tabs --------------------------------------------------------------------------------------
function GraphicsTab(game) {
  const root = el('div');
  root.append(
    field(
      'Quality',
      'Higher quality needs a stronger GPU. Press G in game to cycle.',
      segmented(
        QUALITIES,
        () => game.quality,
        (q) => {
          game.autoQuality = false;
          localStorage.setItem('streetline.quality', q);
          game.setQuality(q, false);
        },
      ),
    ),
    field(
      'Full screen',
      'Go full screen when the game starts (after your first click or key press). F11 also toggles it.',
      segmented(
        [
          [true, 'On'],
          [false, 'Off'],
        ],
        () => game.settings.fullscreen !== false,
        (v) => {
          game.settings.fullscreen = v;
          game.saveSettings();
          if (v) game.goFullscreen();
          else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        },
      ),
    ),
  );
  return root;
}

function WorldTab(game) {
  const root = el('div');
  root.append(
    field(
      'Weather',
      '',
      segmented(
        WEATHER,
        () => !!game.settings.rain,
        (v) => {
          if (!!game.settings.rain !== v) game.toggleRain();
        },
      ),
    ),
    field(
      'Time of day',
      '',
      segmented(
        TIMES,
        () => game.timeModeLabel,
        (label) => {
          for (let i = 0; i < TIMES.length && game.timeModeLabel !== label; i++) game.cycleTimeMode();
        },
      ),
    ),
    field(
      'Traffic density',
      'More cars on the streets. High / Max add hundreds of lightweight cars in the distance; nearby cars are fully drivable.',
      segmented(DENSITY, () => game.settings.traffic || 'normal', (v) => game.setTrafficDensity(v)),
    ),
    field(
      'Crowd density',
      'How many pedestrians walk the city. Lower it if the game stutters.',
      segmented(DENSITY, () => game.settings.crowd || 'normal', (v) => game.setCrowdDensity(v)),
    ),
  );
  return root;
}

function AudioTab(game) {
  const root = el('div');
  for (const [bus, label] of AUDIO) {
    const row = el('div', 'st-slider');
    const out = el('output');
    const r = el('input');
    r.type = 'range';
    r.min = 0;
    r.max = 100;
    r.value = Math.round(game.audio.volumes[bus] * 100);
    r.setAttribute('aria-label', label);
    const paint = () => {
      r.style.setProperty('--v', `${r.value}%`);
      out.textContent = `${r.value}%`;
    };
    paint();
    r.addEventListener('input', () => {
      paint();
      game.audio.setVolume(bus, r.value / 100);
      game.musicWidget?.refresh();
    });
    row.append(el('span', '', label), r, out);
    root.appendChild(row);
  }
  // the player's own songs (any audio file they own); saved in this browser only, never uploaded
  const music = game.music;
  const pick = el('input');
  pick.type = 'file';
  pick.accept = 'audio/*';
  pick.multiple = true;
  pick.style.display = 'none';
  const status = el('small', 'st-music-status');
  const paintStatus = () => (status.textContent = `${music.myTrackCount} song${music.myTrackCount === 1 ? '' : 's'} of your own`);
  const add = el('button', 'st-btn', 'Add songs…');
  add.type = 'button';
  add.addEventListener('click', () => pick.click());
  pick.addEventListener('change', async () => {
    const n = await music.addFiles(pick.files);
    pick.value = '';
    paintStatus();
    game.hud?.toast?.(`${n} song${n === 1 ? '' : 's'} added to the radio`, 2);
  });
  const clear = el('button', 'st-btn', 'Remove added songs');
  clear.type = 'button';
  clear.addEventListener('click', async () => {
    await music.clearMyFiles();
    paintStatus();
  });
  const box = el('div', 'st-music-actions');
  box.append(add, clear, pick, status);
  paintStatus();
  root.append(
    field('Your music', 'Add songs you own (MP3, M4A, OGG, WAV). They stay in this browser and play in full on the radio.', box),
    field(
      'Radio plays',
      '',
      segmented(
        [
          [false, 'All music'],
          [true, 'Only my music'],
        ],
        () => !!music.onlyMine,
        (v) => music.setOnlyMine(v),
      ),
    ),
  );
  root.appendChild(radioPicker(game));
  root.appendChild(spotifySection(game));
  return root;
}

// choose the radio station (or Auto = follows the action) and play any song directly
function radioPicker(game) {
  const music = game.music;
  const wrap = el('div');
  const station = el('select', 'st-input');
  for (const s of music.stations) {
    const o = el('option', '', s.label);
    o.value = s.id || '';
    station.appendChild(o);
  }
  station.value = music.station || '';
  station.addEventListener('change', () => {
    game.audio.unlock?.();
    music.setStation(station.value || null);
    paintSongs();
  });
  const song = el('select', 'st-input');
  // every song, grouped by station (a locked station never hides the rest of the library)
  const paintSongs = () => {
    song.innerHTML = '';
    const seen = new Set();
    for (const st of music.stations.slice(1)) {
      const list = music.tracks.filter((t) => t.tags.includes(st.id) && !seen.has(t.id));
      if (!list.length) continue;
      const grp = document.createElement('optgroup');
      grp.label = st.label;
      for (const t of list) {
        seen.add(t.id);
        const o = el('option', '', '');
        o.textContent = `${t.title} — ${t.artist}`;
        o.value = t.id;
        grp.appendChild(o);
      }
      song.appendChild(grp);
    }
    const cur = music.decks[music.active].track;
    if (cur) song.value = cur.id;
  };
  paintSongs();
  const play = el('button', 'st-btn', 'Play song');
  play.type = 'button';
  play.addEventListener('click', () => {
    game.audio.unlock?.();
    music.playTrack(song.value);
    station.value = music.station || '';
  });
  for (const x of [station, song]) x.addEventListener('keydown', (e) => e.stopPropagation());
  const row = el('div', 'st-music-actions');
  row.append(song, play);
  wrap.append(
    field('Radio station', 'Auto picks music for what you\'re doing (driving, fights, chases). Or lock one station. In game: O changes station.', station),
    field('Play a song', '', row),
  );
  return wrap;
}

// Spotify: Client ID (the player's own developer app) + connect / disconnect + play a link
function spotifySection(game) {
  const sp = game.spotify;
  const wrap = el('div', 'st-spotify');
  const paint = () => {
    wrap.innerHTML = '';
    const localhost = location.hostname === 'localhost';
    const uri = localhost ? sp.redirectUri.replace('//localhost', '//127.0.0.1') : sp.redirectUri;
    const status =
      sp.status === 'ready' ? (sp.track ? `Connected · ${sp.track.title} — ${sp.track.artist}` : 'Connected · pick a song in Spotify, or paste a link below')
      : sp.status === 'connecting' ? 'Connecting…'
      : sp.status === 'error' ? sp.error
      : 'Not connected';
    const box = el('div', 'st-sp-box');
    box.appendChild(el('div', `st-sp-status ${sp.status}`, '').appendChild(document.createTextNode(status)).parentNode);
    if (sp.status === 'ready' || sp.status === 'connecting' || sp.loggedIn) {
      const link = el('input', 'st-input');
      link.placeholder = 'Spotify playlist / album / track link';
      link.addEventListener('keydown', (e) => e.stopPropagation());
      const play = el('button', 'st-btn', 'Play');
      play.type = 'button';
      play.addEventListener('click', async () => {
        try {
          await sp.playLink(link.value);
          link.value = '';
        } catch (e) {
          game.hud?.toast?.(String(e.message || e), 2.5);
        }
      });
      const off = el('button', 'st-btn', 'Disconnect');
      off.type = 'button';
      off.addEventListener('click', () => sp.disconnect());
      const row = el('div', 'st-music-actions');
      row.append(link, play, off);
      box.appendChild(row);
    } else {
      const id = el('input', 'st-input');
      id.placeholder = 'Spotify Client ID';
      id.value = sp.clientId;
      id.addEventListener('keydown', (e) => e.stopPropagation());
      id.addEventListener('change', () => sp.setClientId(id.value));
      const go = el('button', 'st-btn', 'Connect Spotify');
      go.type = 'button';
      go.addEventListener('click', async () => {
        sp.setClientId(id.value);
        if (localhost) {
          // Spotify rejects "localhost" redirect addresses: continue on the loopback IP (same game)
          location.assign(location.href.replace('//localhost', '//127.0.0.1'));
          return;
        }
        try {
          await sp.login();
        } catch (e) {
          game.hud?.toast?.(String(e.message || e), 2.5);
        }
      });
      const row = el('div', 'st-music-actions');
      row.append(id, go);
      box.appendChild(row);
      const help = el('small', 'st-sp-help');
      help.innerHTML =
        'Needs <b>Spotify Premium</b>. One-time setup: create an app at <b>developer.spotify.com/dashboard</b> ' +
        '(tick “Web Playback SDK”), add this Redirect URI: <code></code>, then paste the app’s Client ID here.' +
        (localhost ? ' (Spotify doesn’t accept “localhost”, so Connect reopens the game at 127.0.0.1 first.)' : '');
      help.querySelector('code').textContent = uri;
      box.appendChild(help);
    }
    wrap.appendChild(field('Spotify', 'Play your own Spotify (full songs, your playlists) through the game radio.', box));
  };
  sp.onChange(() => wrap.isConnected && paint());
  paint();
  return wrap;
}

function ControlsTab(game, controls) {
  const root = el('div', 'st-controls');
  root.innerHTML = controls.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('');
  return root;
}

// ---- page ---------------------------------------------------------------------------------------
export class SettingsPage {
  constructor(game, controls, { onClose, click } = {}) {
    this.game = game;
    this.onClose = onClose;
    this.click = click || (() => {});
    this.tabs = [
      ['graphics', 'Graphics', GraphicsTab],
      ['world', 'World', WorldTab],
      ['audio', 'Audio', AudioTab],
      ['controls', 'Controls', (g) => ControlsTab(g, controls)],
    ];
    const root = el('div', 'settings');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Settings');
    root.innerHTML = `
      <div class="st-card">
        <header><h2>Settings</h2><button type="button" class="st-back">&larr; Back</button></header>
        <div class="st-body"><nav class="st-tabs" role="tablist"></nav><section class="st-content"></section></div>
      </div>`;
    this.root = root;
    this.nav = root.querySelector('.st-tabs');
    this.content = root.querySelector('.st-content');
    for (const [id, label] of this.tabs) {
      const b = el('button', '', label);
      b.type = 'button';
      b.dataset.tab = id;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => {
        this.click();
        this.select(id);
      });
      this.nav.appendChild(b);
    }
    root.querySelector('.st-back').addEventListener('click', () => this.close());
    root.addEventListener('click', (e) => e.stopPropagation());
    // Esc closes only the settings (captured so the game's own Esc / pause handling doesn't also fire)
    this._key = (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        // up / down moves between tabs
        const i = this.tabs.findIndex((t) => t[0] === this.current);
        const n = (i + (e.code === 'ArrowDown' ? 1 : this.tabs.length - 1)) % this.tabs.length;
        if (document.activeElement?.type !== 'range') {
          e.preventDefault();
          this.select(this.tabs[n][0]);
          this.nav.children[n].focus();
        }
      }
    };
  }

  select(id) {
    this.current = id;
    for (const b of this.nav.children) {
      const on = b.dataset.tab === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    }
    const tab = this.tabs.find((t) => t[0] === id);
    this.content.replaceChildren(el('h3', '', tab[1]), tab[2](this.game));
    this.content.classList.remove('in');
    void this.content.offsetWidth; // restart the slide-in
    this.content.classList.add('in');
  }

  open(parent) {
    parent.appendChild(this.root);
    this.select(this.current || 'graphics');
    window.addEventListener('keydown', this._key, true);
    requestAnimationFrame(() => {
      this.root.classList.add('open');
      this.nav.querySelector('.on')?.focus();
    });
  }

  close() {
    window.removeEventListener('keydown', this._key, true);
    this.root.classList.remove('open');
    setTimeout(() => this.root.remove(), 220);
    this.click();
    this.onClose?.();
  }
}
