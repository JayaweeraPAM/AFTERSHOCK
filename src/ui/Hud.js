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
        <div id="hud-weapon"><span id="hud-wname"></span> <span id="hud-ammo"></span></div>
        <div class="hud-bar" id="hud-armor"><div></div></div>
        <div class="hud-bar" id="hud-health"><div></div></div>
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

  setHelp(html) {
    if (html !== this._help) {
      this._help = html;
      this.help.innerHTML = html;
    }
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
    if (this.acc >= 0.5) {
      this.fps = Math.round(this.frames / this.acc);
      this.frames = 0;
      this.acc = 0;
      const info = renderer.info.render;
      this.debug.textContent =
        `${this.fps} FPS · ${info.calls} draws · ${clock}${timeScale > 1 ? ` (x${timeScale})` : ''} · ` +
        `${position.x.toFixed(0)}, ${position.z.toFixed(0)}`;
    }
    this.capture.style.display = locked ? 'none' : 'block';
    this.prompt.textContent = prompt || '';
    this.prompt.style.display = prompt ? 'block' : 'none';

    if (this._shownMoney !== money) {
      this._shownMoney = money;
      this.money.textContent = `$${money.toLocaleString('en-US')}`;
    }
    this.health.style.width = `${(player.health / player.maxHealth) * 100}%`;
    this.health.style.background = player.health > 30 ? '#5fd36a' : '#e04030';
    this.armorBar.style.display = player.armor > 0 ? 'block' : 'none';
    this.armor.style.width = `${player.armor}%`;

    const def = weapons.def;
    this.wname.textContent = def.name;
    const a = weapons.ammo[weapons.current];
    this.ammo.textContent = a ? (weapons.reloading ? 'reloading…' : `${a.mag} / ${a.reserve}`) : '';
    this.crosshair.style.display = !vehicle && !player.dead && weapons.armed ? 'block' : 'none';

    this._toastTime -= dt;
    if (this._toastTime <= 0) this.toastEl.style.opacity = 0;
    if (this._bannerTime > 0) {
      this._bannerTime -= dt;
      if (this._bannerTime <= 0) this.bannerEl.classList.remove('show');
    }
    this._hurt = Math.max(0, this._hurt - dt * 1.5);
    this.hurt.style.opacity = this._hurt;

    if (vehicle) {
      this.vehicleBox.style.display = 'block';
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
      this.setHelp('<b>W/S</b> drive/brake · <b>A/D</b> steer · <b>Space</b> handbrake · <b>F</b> exit · <b>R</b> flip · <b>Mouse</b> look');
    } else {
      this.vehicleBox.style.display = 'none';
      this.setHelp(
        '<b>WASD</b> move · <b>Shift</b> sprint · <b>Space</b> jump · <b>F</b> enter car · <b>1/2/3</b> fists/pistol/SMG · ' +
          '<b>LMB</b> fire · <b>RMB</b> aim · <b>R</b> reload · <b>T</b> fast time · <b>G</b> graphics',
      );
    }
  }
}
