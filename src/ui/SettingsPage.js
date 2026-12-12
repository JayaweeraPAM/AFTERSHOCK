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
  return root;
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
