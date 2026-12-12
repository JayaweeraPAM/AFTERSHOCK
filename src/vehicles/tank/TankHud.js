import * as THREE from 'three';

const _p = new THREE.Vector3();

// Tank HUD: centre sight (where the camera aims), a ring showing where the gun actually points
// (the turret lags behind the camera), reload bar, turret-direction indicator and hull integrity.
export class TankHud {
  constructor() {
    const el = (this.el = document.createElement('div'));
    el.id = 'tank-hud';
    el.innerHTML = `
      <div class="th-sight"><i></i><i></i><i></i><i></i></div>
      <div class="th-gun"></div>
      <div class="th-panel">
        <svg class="th-dir" viewBox="-30 -30 60 60">
          <rect x="-9" y="-14" width="18" height="28" rx="3" class="th-hull"/>
          <g class="th-turret"><circle r="7"/><rect x="-1.6" y="-26" width="3.2" height="20"/></g>
        </svg>
        <div class="th-stats">
          <div class="th-label">MAIN GUN <b class="th-state">READY</b></div>
          <div class="th-bar"><i class="th-reload"></i></div>
          <div class="th-label">ELEV <b class="th-elev">0.0°</b></div>
          <div class="th-label">HULL <b class="th-hp">100%</b></div>
        </div>
      </div>`;
    document.body.appendChild(el);
    const style = document.createElement('style');
    style.textContent = `
#tank-hud { position: fixed; inset: 0; pointer-events: none; display: none; z-index: 4; font-family: 'Segoe UI', system-ui, sans-serif; }
#tank-hud.on { display: block; }
#tank-hud .th-sight { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
#tank-hud .th-sight i { position: absolute; background: rgba(160, 255, 170, 0.85); box-shadow: 0 0 3px #000; }
#tank-hud .th-sight i:nth-child(1) { left: -26px; top: -1px; width: 16px; height: 2px; }
#tank-hud .th-sight i:nth-child(2) { left: 10px; top: -1px; width: 16px; height: 2px; }
#tank-hud .th-sight i:nth-child(3) { left: -1px; top: 10px; width: 2px; height: 16px; }
#tank-hud .th-sight i:nth-child(4) { left: -1px; top: -3px; width: 2px; height: 2px; }
#tank-hud .th-gun { position: absolute; width: 30px; height: 30px; margin: -15px 0 0 -15px; border-radius: 50%;
  border: 2px solid rgba(255, 210, 120, 0.9); box-shadow: 0 0 4px #000; transition: border-color 0.2s; }
#tank-hud .th-gun.loading { border-color: rgba(255, 90, 90, 0.7); border-style: dashed; }
#tank-hud .th-panel { position: absolute; right: 24px; bottom: 150px; display: flex; gap: 12px; align-items: center;
  background: rgba(10, 14, 10, 0.55); border: 1px solid rgba(160, 255, 170, 0.25); border-radius: 10px; padding: 10px 14px; color: #cfe8d0; }
#tank-hud .th-dir { width: 64px; height: 64px; }
#tank-hud .th-hull { fill: none; stroke: #8fbf93; stroke-width: 2; }
#tank-hud .th-turret { fill: #cfe8d0; }
#tank-hud .th-label { font-size: 11px; letter-spacing: 0.12em; opacity: 0.85; }
#tank-hud .th-label b { font-size: 13px; color: #fff; margin-left: 4px; }
#tank-hud .th-bar { width: 140px; height: 6px; background: rgba(255,255,255,0.12); border-radius: 3px; margin: 3px 0 7px; overflow: hidden; }
#tank-hud .th-bar i { display: block; height: 100%; width: 100%; background: #7dff8c; }
#tank-hud.reloading .th-bar i { background: #ffb030; }`;
    document.head.appendChild(style);
    this.q = (s) => el.querySelector(s);
    this.gun = this.q('.th-gun');
    this.turretEl = this.q('.th-turret');
    this.on = false;
  }

  update(on, camera, gunPoint, turret, tank, health) {
    if (on !== this.on) {
      this.on = on;
      this.el.classList.toggle('on', on);
    }
    if (!on) return;
    _p.copy(gunPoint).project(camera);
    const vis = _p.z < 1;
    this.gun.style.display = vis ? 'block' : 'none';
    if (vis) this.gun.style.transform = `translate(${((_p.x * 0.5 + 0.5) * innerWidth) | 0}px, ${((-_p.y * 0.5 + 0.5) * innerHeight) | 0}px)`;
    const loading = turret.reload > 0;
    this.gun.classList.toggle('loading', loading);
    this.el.classList.toggle('reloading', loading);
    this.q('.th-reload').style.width = `${Math.round((1 - turret.reload / 4) * 100)}%`;
    this.q('.th-state').textContent = loading ? `${turret.reload.toFixed(1)} s` : 'READY';
    this.q('.th-elev').textContent = `${((turret.pitch * 180) / Math.PI).toFixed(1)}°`;
    this.q('.th-hp').textContent = `${Math.max(0, Math.round(health))}%`;
    this.turretEl.setAttribute('transform', `rotate(${(-turret.yaw * 180) / Math.PI})`);
  }
}
