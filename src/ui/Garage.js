// Garage modal: pick a vehicle to spawn beside you, with paint, category tabs, search and sorting.
// Same behaviour as before: click (or Enter) a card -> close the menu and spawn that car; paint swatches set
// game._garageColor (and repaint the car you're in). Esc / backdrop click / ✕ close it.
import { VEHICLE_CATALOG } from '../vehicles/VehicleLibrary.js';
import { VEHICLE_TYPES, CAR_COLORS } from '../vehicles/VehicleModel.js';
import './garage.css';

// detailed classes -> tabs
const TABS = ['All', 'Supercar', 'Sports', 'Sedan', 'SUV', 'Truck', 'Emergency', 'Military'];
const TAB_OF = {
  Supercar: 'Supercar', 'Race car': 'Sports', 'Sports sedan': 'Sports', Hatchback: 'Sports', Sedan: 'Sedan', SUV: 'SUV',
  'Pickup truck': 'Truck', Van: 'Truck', Truck: 'Truck', Police: 'Emergency', Emergency: 'Emergency', 'Main battle tank': 'Military',
};
const TAB_TINT = { Supercar: '#ff5a5a', Sports: '#ffb020', Sedan: '#8fa3ff', SUV: '#5fd38a', Truck: '#c8a070', Emergency: '#ff6b9a', Military: '#9aa86a' };
// paint: no near-duplicates, each with a name
const PAINT_NAMES = {
  0xb3121b: 'Rosso Red', 0x1d3f8f: 'Royal Blue', 0xe9e9e6: 'Pearl White', 0x111214: 'Jet Black', 0x8c9096: 'Gunmetal', 0x2d5a3d: 'Racing Green',
  0xc9a227: 'Gold', 0x4a2a6e: 'Royal Purple', 0xd0661c: 'Sunset Orange', 0x14324f: 'Midnight Blue', 0x55585d: 'Graphite', 0x6b0f1a: 'Burgundy',
  0x9fb3c8: 'Ice Blue', 0x3b3f44: 'Charcoal', 0x7a5b3a: 'Bronze',
};
const PAINTS = CAR_COLORS.filter((c) => PAINT_NAMES[c]);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

// side-view silhouettes per tab (viewBox 0 0 120 50)
const SIL = {
  Supercar: 'M6 36c0-4 3-7 8-8l18-4c8-6 18-10 30-10 10 0 18 4 26 9l18 3c6 1 9 4 9 8v4H6z',
  Sports: 'M6 36c0-5 4-8 9-9l14-3c7-7 16-11 28-11 11 0 19 5 26 11l17 3c6 1 9 4 9 8v3H6z',
  Sedan: 'M5 36c0-5 4-8 9-8l14-2 10-11c3-2 6-3 10-3h24c4 0 7 1 10 4l9 10 15 2c5 1 9 4 9 8v2H5z',
  SUV: 'M5 37V27c0-3 2-5 5-5l8-1 8-10c2-2 4-3 7-3h44c3 0 5 1 7 3l8 10 13 2c4 1 6 3 6 7v7H5z',
  Truck: 'M4 37V14c0-2 2-4 4-4h56c2 0 3 1 3 3v10h18l10 4 12 3c3 1 4 3 4 6v1H4z',
  Emergency: 'M4 37V16c0-3 2-5 5-5h62l14 2 12 9 14 3c3 1 4 3 4 6v6H4zM30 8h12v3H30z',
  Military: 'M8 38c-3 0-5-2-5-5s2-5 5-5h8l10-8h40l6 5h40v3H74l-4 5h40c3 0 5 2 5 5s-2 5-5 5z',
};

const ICON = {
  speed: '<svg viewBox="0 0 24 24"><path d="M12 4a9 9 0 0 0-9 9 9 9 0 0 0 2 5.7l1.5-1.3A7 7 0 1 1 19 13a7 7 0 0 1-1.5 4.4l1.5 1.3A9 9 0 0 0 12 4zm4.2 4.4-5 4.6a1.5 1.5 0 1 0 2 2z"/></svg>',
  weight: '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-2.8 4H6.5L4 20h16L17.5 7h-2.7A3 3 0 0 0 12 3zm0 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><path d="M10 3a7 7 0 0 1 5.6 11.2l5 5-1.4 1.4-5-5A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"/></svg>',
};

export function openGarage(game, mountIn) {
  const cars = VEHICLE_CATALOG.filter((d) => d.select && VEHICLE_TYPES[d.id]).map((d) => ({
    ...d,
    tab: TAB_OF[d.cls] || 'Sedan',
    kmh: Math.round(d.maxSpeed * 3.6),
    accel: d.engine / d.mass,
    paintable: !d.fixedPaint && !d.tank,
  }));
  const maxV = Math.max(...cars.map((d) => d.maxSpeed));
  const maxA = Math.max(...cars.map((d) => d.accel));
  const maxG = Math.max(...cars.map((d) => d.grip));
  const minG = Math.min(...cars.map((d) => d.grip));
  for (const d of cars) {
    d.sSpeed = d.maxSpeed / maxV;
    d.sAccel = d.accel / maxA;
    d.sGrip = 0.35 + (0.65 * (d.grip - minG)) / Math.max(0.01, maxG - minG);
  }
  // top 3 per stat get a BEST marker
  const best = {};
  for (const k of ['sSpeed', 'sAccel', 'sGrip']) best[k] = new Set([...cars].sort((a, b) => b[k] - a[k]).slice(0, 3).map((d) => d.id));

  const state = { tab: 'All', q: '', sort: 'name', selected: game.player.vehicle?.type || game._garageLast || null };
  if (game._garageColor == null || !PAINT_NAMES[game._garageColor]) game._garageColor = game._garageColor ?? PAINTS[0];

  const root = document.createElement('div');
  root.className = 'menu-phone menu-garage gx'; // (.menu-phone: the pause menu's Esc / radio logic treats it as a sub-panel)
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Garage');
  root.innerHTML = `
    <div class="gx-panel">
      <header class="gx-head">
        <h2>GARAGE</h2>
        <label class="gx-search">${ICON.search}<input type="search" placeholder="Search vehicles" aria-label="Search vehicles" /></label>
        <select class="gx-sort" aria-label="Sort by">
          <option value="name">Name</option><option value="speed">Speed</option><option value="accel">Accel</option><option value="grip">Grip</option><option value="weight">Weight</option>
        </select>
        <button class="phone-close gx-close" aria-label="Close garage" title="Close (Esc)">← Back</button>
      </header>
      <nav class="gx-tabs" role="tablist">${TABS.map((t) => `<button role="tab" data-tab="${t}" aria-selected="${t === 'All'}">${t}</button>`).join('')}</nav>
      <div class="gx-paint" role="radiogroup" aria-label="Paint colour">
        <span class="gx-label">PAINT</span>
        ${PAINTS.map((c) => `<button role="radio" class="gx-sw" data-c="${c}" style="--sw:${hex(c)}" title="${PAINT_NAMES[c]}" aria-label="${PAINT_NAMES[c]}"></button>`).join('')}
        <span class="gx-paint-note"></span>
      </div>
      <div class="gx-scroll"><div class="gx-grid" role="listbox" aria-label="Vehicles"></div><p class="gx-empty" hidden>No vehicles match.</p></div>
      <footer class="gx-foot"><span>Pick a vehicle to spawn it beside you and drive. Paint applies to models that can be painted.</span>
        <span class="gx-keys"><kbd>←↑→↓</kbd> browse <kbd>Enter</kbd> spawn <kbd>Esc</kbd> close</span></footer>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const grid = $('.gx-grid');

  const close = () => {
    root.classList.add('closing');
    setTimeout(() => root.remove(), 140);
  };
  const spawn = (id) => {
    game._garageLast = id;
    root.remove();
    game.resume();
    game.spawnPlayerVehicle(id);
  };

  const statBar = (label, v, d, key, value) => `
    <div class="gx-stat">
      <span>${label}</span>
      <span class="gx-track"><i style="--w:${Math.round(v * 100)}%"></i>${best[key].has(d.id) ? '<em>BEST</em>' : ''}</span>
      <b>${value}</b>
    </div>`;

  const render = () => {
    const q = state.q.trim().toLowerCase();
    let list = cars.filter((d) => (state.tab === 'All' || d.tab === state.tab) && (!q || `${d.name} ${d.cls}`.toLowerCase().includes(q)));
    const by = { name: (a, b) => a.name.localeCompare(b.name), speed: (a, b) => b.maxSpeed - a.maxSpeed, accel: (a, b) => b.accel - a.accel, grip: (a, b) => b.grip - a.grip, weight: (a, b) => a.mass - b.mass };
    list = list.sort(by[state.sort]);
    const paint = hex(game._garageColor);
    grid.innerHTML = list
      .map(
        (d, i) => `
      <button class="gx-card${d.id === state.selected ? ' sel' : ''}" role="option" aria-selected="${d.id === state.selected}" data-id="${d.id}"
        aria-label="${d.name}, ${d.cls}, ${d.kmh} kilometres per hour, ${d.mass} kilograms" style="--i:${i};--tint:${TAB_TINT[d.tab]}">
        <span class="gx-prev"${d.paintable ? ` style="--paint:${paint}"` : ''}>
          <svg viewBox="0 0 120 50" aria-hidden="true"><path d="${SIL[d.tab]}"/><circle cx="30" cy="38" r="7"/><circle cx="92" cy="38" r="7"/></svg>
          <span class="gx-spawn">Spawn</span>
          ${d.id === state.selected ? `<span class="gx-check" title="Last spawned">${ICON.check}</span>` : ''}
        </span>
        <span class="gx-body">
          <span class="gx-name"><b>${d.name}</b><i class="gx-chip">${d.cls}</i></span>
          <span class="gx-specs"><span>${ICON.speed}${d.kmh} km/h</span><span>${ICON.weight}${d.mass.toLocaleString('en-US')} kg</span></span>
          ${statBar('Speed', d.sSpeed, d, 'sSpeed', Math.round(d.sSpeed * 100))}
          ${statBar('Accel', d.sAccel, d, 'sAccel', Math.round(d.sAccel * 100))}
          ${statBar('Grip', d.sGrip, d, 'sGrip', Math.round(d.sGrip * 100))}
        </span>
      </button>`,
      )
      .join('');
    $('.gx-empty').hidden = list.length > 0;
    // paint panel: disabled when the selected (last spawned) model can't be painted
    const sel = cars.find((d) => d.id === state.selected);
    const noPaint = sel && !sel.paintable;
    $('.gx-paint').classList.toggle('off', !!noPaint);
    $('.gx-paint-note').textContent = noPaint ? `${sel.name} has a fixed livery` : '';
    for (const s of root.querySelectorAll('.gx-sw')) {
      const on = +s.dataset.c === game._garageColor;
      s.classList.toggle('on', on);
      s.setAttribute('aria-checked', on);
      s.disabled = !!noPaint;
    }
    // stat bars animate from 0 on mount
    requestAnimationFrame(() => grid.classList.add('in'));
  };

  // ---- events ----
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === root) return close(); // backdrop
    const card = e.target.closest('.gx-card');
    if (card) return spawn(card.dataset.id);
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      state.tab = tab.dataset.tab;
      for (const t of root.querySelectorAll('[data-tab]')) t.setAttribute('aria-selected', t === tab);
      grid.classList.remove('in');
      render();
      return;
    }
    const sw = e.target.closest('.gx-sw');
    if (sw && !sw.disabled) {
      game._garageColor = +sw.dataset.c;
      game.player.vehicle?.model.setColor(+sw.dataset.c);
      render();
      grid.classList.add('in');
    }
    if (e.target.closest('.gx-close')) close();
  });
  $('.gx-search input').addEventListener('input', (e) => {
    state.q = e.target.value;
    render();
  });
  $('.gx-sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    render();
  });
  // keyboard: arrows move across cards (grid-aware), Enter spawns, Esc closes. Keys stay inside the garage.
  root.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') {
      e.preventDefault();
      return close();
    }
    const cards = [...grid.querySelectorAll('.gx-card')];
    const i = cards.indexOf(document.activeElement);
    if (i < 0) {
      if (e.code === 'ArrowDown' && e.target.closest('.gx-head, .gx-tabs, .gx-paint') && cards[0]) {
        e.preventDefault();
        cards[0].focus();
      }
      return;
    }
    const cols = Math.max(1, Math.round(grid.clientWidth / cards[0].offsetWidth));
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.code];
    if (step) {
      e.preventDefault();
      cards[Math.max(0, Math.min(cards.length - 1, i + step))].focus();
    } else if (e.code === 'Enter') {
      e.preventDefault();
      spawn(cards[i].dataset.id);
    }
  });
  // keyup / keypress from inside must not reach the game either
  root.addEventListener('keyup', (e) => e.stopPropagation());

  (mountIn || document.body).appendChild(root);
  render();
  requestAnimationFrame(() => {
    root.classList.add('open');
    (grid.querySelector('.gx-card.sel') || grid.querySelector('.gx-card'))?.focus({ preventScroll: false });
  });
  return root;
}
