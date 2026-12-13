// Title-screen cinematics: a loop of slow, composed camera shots across the city (aerial skyline,
// palm avenue glide, park, skyline from the beach, along the elevated highway), joined by short fades.
// The menu panel sits on the left, so the shots keep their subject centre-right.
// Every shot is derived from the (deterministic) city layout, so it looks the same for everyone.
import * as THREE from 'three';
import { CITY } from '../utils/constants.js';

const FADE = 0.9; // s fade to / from black between shots
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _look = new THREE.Vector3();
const ease = (t) => t * t * (3 - 2 * t);

export class MenuCamera {
  constructor(game) {
    this.game = game;
    this.shots = this._plan(game.city);
    // only the park shot (palms, trees, lawn and the monorail), drifting slowly back and forth
    const park = this.shots.find((s) => s.park);
    if (park) this.shots = [park];
    this.i = 0;
    this.t = 0;
    this.focus = new THREE.Vector3();
    this.fade = document.createElement('div');
    this.fade.id = 'menu-fade';
    document.body.appendChild(this.fade);
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  _plan(city) {
    const rc = city.roadCenters;
    const H = CITY.size / 2;
    const mid = rc[Math.floor(rc.length / 2)]; // central avenue (lined with palms)
    const shots = [];
    // 1. high aerial drift over the downtown skyline
    shots.push({ dur: 13, from: [-H * 0.75, 120, H * 0.85], to: [-H * 0.5, 100, H * 0.7], lookFrom: [30, 25, -40], lookTo: [60, 30, -70], fov: 50 });
    // 2. low glide down the central palm avenue (traffic, palms, flyovers ahead)
    shots.push({ dur: 12, from: [mid - 2.5, 3.2, H * 0.45], to: [mid - 2.5, 3.6, H * 0.12], lookFrom: [mid - 6, 6, -H * 0.3], lookTo: [mid - 6, 7, -H * 0.6], fov: 55 });
    // 3. the nearest park: slow crane-up from the lawn
    const park = city.blocks
      .filter((b) => b.type === 'park')
      .sort((a, b) => Math.hypot((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2) - Math.hypot((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2))[0];
    if (park) {
      const cx = (park.x0 + park.x1) / 2;
      const cz = (park.z0 + park.z1) / 2;
      shots.push({ park: true, dur: 11, from: [park.x0 + 6, 2.2, park.z1 - 6], to: [park.x0 + 10, 9, park.z1 - 10], lookFrom: [cx + 14, 4, cz - 8], lookTo: [cx + 18, 8, cz - 20], fov: 55 });
    }
    // 4. skyline across the beach from outside the city (palm promenade in the foreground)
    shots.push({ dur: 13, from: [H + 45, 7, H * 0.55], to: [H + 45, 9, H * 0.15], lookFrom: [0, 45, -20], lookTo: [0, 45, -80], fov: 45 });
    // 5. along the elevated highway, above the deck traffic
    const fly = (city.flyRoutes || []).find((r) => r.straight);
    if (fly) {
      // straight down the middle of the deck (clear of the buildings either side)
      const p = (s) => (fly.axis === 'z' ? [fly.c, fly.top + 6, s] : [s, fly.top + 6, fly.c]);
      const q = (s) => (fly.axis === 'z' ? [fly.c, fly.top + 2, s] : [s, fly.top + 2, fly.c]);
      shots.push({ dur: 12, from: p(H * 0.55), to: p(H * 0.25), lookFrom: q(H * 0.1), lookTo: q(-H * 0.2), fov: 55 });
    }
    return shots;
  }

  reset() {
    this.t = 0;
  }

  // Positions the camera; returns the point the shot looks at (used to centre the sun shadows).
  update(dt, camera) {
    const shot = this.shots[this.i];
    this.t += dt;
    if (this.shots.length === 1) {
      // single shot: smooth ping-pong between its start and end (one way = shot.dur * 1.6), no fades
      const u = this.reduceMotion ? 0.5 : 0.5 - 0.5 * Math.cos((this.t / (shot.dur * 1.6)) * Math.PI);
      return this._pose(shot, u, camera);
    }
    if (this.t >= shot.dur) {
      this.t = 0;
      this.i = (this.i + 1) % this.shots.length;
      return this.update(0, camera);
    }
    const u = this.reduceMotion ? 0.5 : ease(this.t / shot.dur);
    // fade in at the start of each shot, out at the end
    const f = Math.max(1 - this.t / FADE, 1 - (shot.dur - this.t) / FADE, 0);
    this.fade.style.opacity = f.toFixed(3);
    return this._pose(shot, u, camera);
  }

  _pose(shot, u, camera) {
    if (this.shots.length === 1) this.fade.style.opacity = '0';
    camera.position.copy(_a.fromArray(shot.from).lerp(_b.fromArray(shot.to), u));
    _look.fromArray(shot.lookFrom).lerp(_b.fromArray(shot.lookTo), u);
    camera.up.set(0, 1, 0);
    camera.lookAt(_look);
    if (camera.fov !== shot.fov) {
      camera.fov = shot.fov;
      camera.updateProjectionMatrix();
    }
    // shadows / LOD centre: a point between the camera and what it looks at
    // high shots see far more city than the gameplay shadow box: widen it with the camera height,
    // centred further into the view (otherwise shadows end in a visible band)
    const y = camera.position.y;
    this.shadowRange = Math.round(Math.min(420, 60 + y * 2.8) / 10) * 10;
    return this.focus.copy(camera.position).lerp(_look, y > 30 ? 0.65 : 0.4).setY(0);
  }

  hide() {
    this.fade.style.opacity = '0';
  }
}
