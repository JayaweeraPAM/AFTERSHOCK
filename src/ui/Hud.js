import * as THREE from 'three';
import { Speedometer } from './Speedometer.js';

const _p = new THREE.Vector3();

// DOM HUD: status (money/health/armor/weapon), crosshair, prompts, speedometer, wasted screen.
export class Hud {
  constructor() {
    const root = document.createElement('div');
    root.id = 'hud';
    root.innerHTML = `
      <div id="hud-debug"></div>
      <div id="hud-help"></div>
      <div id="hud-capture">Click to capture mouse</div>
      <div id="hud-status">
        <div id="hud-money">$0</div>
        <div id="hud-stars"><span>★</span><span>★</span><span>★</span><span>★</span><span>★</span></div>
        <div class="hud-bars">
          <div class="hud-bar" id="hud-armor"><div></div></div>
          <div class="hud-bar" id="hud-health"><div></div></div>
        </div>
        <div id="hud-weapon"><span id="hud-wname"></span><span id="hud-ammo"><b id="hud-clip"></b><small id="hud-reserve"></small></span></div>
      </div>
      <div id="hud-crosshair"></div>
      <div id="hud-prompt"></div>
      <div id="hud-toast"></div>
      <div id="hud-timer"></div>
      <div id="hud-objective"></div>
      <div id="hud-banner"><div class="title"></div><div class="sub"></div></div>
      <div id="hud-vehicle"></div>
      <div id="hud-district"></div>
      <div id="hud-labels"></div>
      <div id="hud-hurt"></div>
      <div id="hud-wasted"><div>WASTED</div><small></small></div>
    `;
    document.body.appendChild(root);
    const $ = (s) => root.querySelector(s);
    this.debug = $('#hud-debug');
    this.help = $('#hud-help');
    this.capture = $('#hud-capture');
    this.prompt = $('#hud-prompt');
    this.vehicleBox = $('#hud-vehicle');
    this.speedo = new Speedometer(this.vehicleBox);
    this.districtEl = $('#hud-district');
    this.labelsEl = $('#hud-labels');
    this.labelPool = [];
    this._district = '';
    this.money = $('#hud-money');
    this.wname = $('#hud-wname');
    this.ammo = $('#hud-ammo');
    this.clip = $('#hud-clip');
    this.reserve = $('#hud-reserve');
    // diffed DOM writes: only touch the DOM when a value actually changes
    this._cache = new Map();
    this.set = (el, key, value, write) => {
      const id = el.id + key;
      if (this._cache.get(id) === value) return;
      this._cache.set(id, value);
      write(value);
    };
    // debug readout: hidden by default, F3 toggles it
    this.debugOn = false;
    root.classList.toggle('debug-on', false);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.debugOn = !this.debugOn;
        root.classList.toggle('debug-on', this.debugOn);
      } else if (e.code === 'KeyH') this.showHelp(); // re-show the controls hint
    });
    this.root = root;
    this._helpT = 10;
    // one scale factor for the whole HUD: 1 at 1920 px wide, 0.8..2 (1280 px .. 4K)
    const scale = () => document.documentElement.style.setProperty('--hud-s', Math.max(0.8, Math.min(2, innerWidth / 1920)).toFixed(3));
    scale();
    window.addEventListener('resize', scale);
    this.health = $('#hud-health > div');
    this.armorBar = $('#hud-armor');
    this.armor = $('#hud-armor > div');
    this.crosshair = $('#hud-crosshair');
    this.toastEl = $('#hud-toast');
    this.hurt = $('#hud-hurt');
    this.wasted = $('#hud-wasted');
    this.wastedTitle = $('#hud-wasted div');
    this.wastedSub = $('#hud-wasted small');
    this.stars = [...root.querySelectorAll('#hud-stars span')];
    this.objectiveEl = $('#hud-objective');
    this.timerEl = $('#hud-timer');
    this.bannerEl = $('#hud-banner');
    this.bannerTitle = $('#hud-banner .title');
    this.bannerSub = $('#hud-banner .sub');
    this._bannerTime = 0;
    this._objective = null;
    this._starKey = '';
    this.frames = 0;
    this.acc = 0;
    this.fps = 0;
    this._help = '';
    this._toastTime = 0;
    this._hurt = 0;
    this._shownMoney = null;
  }

  // controls hint: key-cap chips for the current context; fades out after 10 s, H brings it back
  setHelp(group) {
    if (group === this._help) return;
    this._help = group;
    const groups = {
      foot: ['On foot', [['W A S D', 'move'], ['Shift', 'sprint'], ['Space', 'jump'], ['F', 'enter car'], ['1 2 3', 'weapons'], ['LMB', 'fire'], ['RMB', 'aim'], ['R', 'reload'], ['M', 'map'], ['O', 'radio station'], ['G', 'graphics']]],
      car: ['In vehicle', [['W S', 'drive / brake'], ['A D', 'steer'], ['Space', 'handbrake'], ['F', 'exit'], ['R', 'flip'], ['H', 'horn'], ['M', 'map'], ['O', 'radio station']]],
    };
    const [title, keys] = groups[group] || groups.foot;
    this.help.innerHTML =
      `<span class="hh-ctx">${title}</span>` + keys.map(([k, v]) => `<span class="hh-chip">${k.split(' ').map((x) => `<kbd>${x}</kbd>`).join('')}<i>${v}</i></span>`).join('');
    this.showHelp();
  }

  showHelp() {
    this._helpT = 10;
    this.help.classList.add('show');
  }

  toast(text, seconds = 2.5) {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = 1;
    this._toastTime = seconds;
  }

  setDistrict(name) {
    if (name === this._district) return;
    this._district = name;
    this.districtEl.textContent = name;
    this.districtEl.classList.remove('flash');
    void this.districtEl.offsetWidth;
    this.districtEl.classList.add('flash');
  }

  // Floating world-space labels (mission targets): [{ pos, text, color }]
  updateLabels(camera, labels, from) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    while (this.labelPool.length < labels.length) {
      const el = document.createElement('div');
      el.className = 'world-label';
      el.innerHTML = '<span class="dia">◆</span><div><b></b><small></small></div>';
      this.labelsEl.appendChild(el);
      this.labelPool.push(el);
    }
    this.labelPool.forEach((el, i) => {
      const l = labels[i];
      if (!l) {
        el.style.display = 'none';
        return;
      }
      _p.set(l.pos.x, l.pos.y + 3.2, l.pos.z).project(camera);
      if (_p.z > 1 || _p.z < -1) {
        el.style.display = 'none';
        return;
      }
      const x = Math.max(60, Math.min(W - 60, (_p.x * 0.5 + 0.5) * W));
      const y = Math.max(60, Math.min(H - 80, (-_p.y * 0.5 + 0.5) * H));
      el.style.display = 'flex';
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      el.style.setProperty('--c', l.color);
      el.querySelector('b').textContent = l.text;
      el.querySelector('small').textContent = `${Math.round(from.distanceTo(l.pos))} M`;
    });
  }

  // big centered title card (mission start / passed / failed)
  banner(title, sub = '', color = '#f5c842', seconds = 3.5) {
    this.bannerTitle.textContent = title;
    this.bannerTitle.style.color = color;
    this.bannerSub.textContent = sub;
    this.bannerEl.classList.add('show');
    this._bannerTime = seconds;
  }

  setObjective(text, timer) {
    if (text !== this._objective) {
      this._objective = text;
      this.objectiveEl.textContent = text;
      this.objectiveEl.style.display = text ? 'block' : 'none';
    }
    this.timerEl.textContent = timer || '';
    this.timerEl.style.display = timer ? 'block' : 'none';
  }

  flashHurt(amount) {
    this._hurt = Math.min(1, this._hurt + amount / 40);
  }

  showWasted(show, sub = '', title = 'WASTED') {
    this.wasted.style.display = show ? 'flex' : 'none';
    this.wasted.classList.toggle('busted', title === 'BUSTED');
    this.wastedTitle.textContent = title;
    this.wastedSub.textContent = sub;
  }

  _updateStars(wanted) {
    const key = `${wanted.level}:${wanted.flash}`;
    if (key === this._starKey) return;
    this._starKey = key;
    this.stars.forEach((s, i) => {
      const on = i < wanted.level;
      s.className = on ? (wanted.flash ? 'on dim' : 'on') : '';
    });
  }

  update(dt, s) {
    const { locked, clock, position, timeScale, renderer, prompt, vehicle, player, weapons, money, wanted } = s;
    if (wanted) this._updateStars(wanted);
    this.frames++;
    this.acc += dt;
    if (this._helpT > 0) {
      this._helpT -= dt;
      if (this._helpT <= 0) this.help.classList.remove('show');
    }
    if (this.acc >= 0.5 && this.debugOn) {
      this.fps = Math.round(this.frames / this.acc);
      this.frames = 0;
      this.acc = 0;
      const info = renderer.info.render;
      this.debug.textContent =
        `${this.fps} FPS · ${info.calls} draws · ${clock}${timeScale > 1 ? ` (x${timeScale})` : ''} · ` +
        `${position.x.toFixed(0)}, ${position.z.toFixed(0)}`;
    }
    if (this.acc >= 0.5) {
      this.frames = 0;
      this.acc = 0;
    }
    this.set(this.capture, 'd', locked, (v) => (this.capture.style.display = v ? 'none' : 'block'));
    this.set(this.prompt, 't', prompt || '', (v) => {
      this.prompt.textContent = v;
      this.prompt.style.display = v ? 'block' : 'none';
    });

    if (this._shownMoney !== money) {
      this._shownMoney = money;
      this.money.textContent = `$${money.toLocaleString('en-US')}`;
    }
    // bars scale via transform (no layout); colour only when crossing the threshold
    const hp = Math.max(0, Math.min(1, player.health / player.maxHealth));
    this.set(this.health, 'w', hp.toFixed(3), (v) => (this.health.style.transform = `scaleX(${v})`));
    this.set(this.health, 'c', player.health > 30, (v) => this.health.classList.toggle('low', !v));
    this.set(this.armorBar, 'd', player.armor > 0, (v) => (this.armorBar.style.display = v ? 'block' : 'none'));
    this.set(this.armor, 'w', (player.armor / 100).toFixed(3), (v) => (this.armor.style.transform = `scaleX(${v})`));

    const def = weapons.def;
    this.set(this.wname, 't', def.name, (v) => (this.wname.textContent = v));
    const a = weapons.ammo[weapons.current];
    const clip = a ? (weapons.reloading ? '…' : String(a.mag)) : '';
    const res = a ? (weapons.reloading ? 'reloading' : `/ ${a.reserve}`) : '';
    this.set(this.clip, 't', clip, (v) => (this.clip.textContent = v));
    this.set(this.reserve, 't', res, (v) => (this.reserve.textContent = v));
    this.set(this.crosshair, 'd', !vehicle && !player.dead && weapons.armed && player.aiming, (v) => (this.crosshair.style.display = v ? 'block' : 'none'));

    this._toastTime -= dt;
    if (this._toastTime <= 0) this.toastEl.style.opacity = 0;
    if (this._bannerTime > 0) {
      this._bannerTime -= dt;
      if (this._bannerTime <= 0) this.bannerEl.classList.remove('show');
    }
    this._hurt = Math.max(0, this._hurt - dt * 1.5);
    this.set(this.hurt, 'o', this._hurt.toFixed(2), (v) => (this.hurt.style.opacity = v));
    this.set(this.root, 'veh', !!vehicle, (v) => this.root.classList.toggle('in-vehicle', v));

    if (vehicle) {
      this.set(this.vehicleBox, 'd', true, () => (this.vehicleBox.style.display = 'block'));
      // sideways slip -> drift indicator
      const v = vehicle.body.velocity;
      const f = vehicle.forward;
      const lateral = Math.abs(v.x * f.z - v.z * f.x);
      const speed = vehicle.speed;
      this.speedo.draw(Math.abs(speed) * 3.6, {
        drift: lateral > 4.5 && Math.abs(speed) > 8,
        health: vehicle.health,
        gearLabel: speed < -0.5 ? 'R' : Math.abs(speed) < 0.3 ? 'N' : 'D',
      });
      this.setHelp('car');
    } else {
      this.set(this.vehicleBox, 'd', false, () => (this.vehicleBox.style.display = 'none'));
      this.setHelp('foot');
    }
  }
}
