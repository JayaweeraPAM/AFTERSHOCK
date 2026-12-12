import * as THREE from 'three';
import { HeroSounds } from './HeroSounds.js';

// Superhero visual effects, shared by the local hero and remote heroes (multiplayer replays):
// jagged lightning bolts, heat-vision beams, web lines, expanding shockwave rings, energy flashes
// and pooled projectiles (web balls). Fixed pools; one extra point light created up front
// (no shader recompiles at runtime).

const MAX_BOLT_SEGS = 1200;
const MAX_WEBS = 12;
const MAX_RINGS = 8;
const MAX_SHOTS = 24;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();

export class HeroFx {
  constructor(game) {
    this.game = game;
    this.sound = new HeroSounds(game);
    const scene = game.scene;

    // lightning: pooled line segments, rebuilt every frame (flicker)
    this.bolts = [];
    const bg = new THREE.BufferGeometry();
    this.boltPos = new Float32Array(MAX_BOLT_SEGS * 6);
    this.boltCol = new Float32Array(MAX_BOLT_SEGS * 6);
    bg.setAttribute('position', new THREE.BufferAttribute(this.boltPos, 3).setUsage(THREE.DynamicDrawUsage));
    bg.setAttribute('color', new THREE.BufferAttribute(this.boltCol, 3).setUsage(THREE.DynamicDrawUsage));
    bg.setDrawRange(0, 0);
    this.boltLines = new THREE.LineSegments(
      bg,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    this.boltLines.frustumCulled = false;
    this.boltLines.renderOrder = 7;
    scene.add(this.boltLines);

    // web lines (one per swinging hero / web shot)
    const wg = new THREE.BufferGeometry();
    this.webPos = new Float32Array(MAX_WEBS * 6);
    wg.setAttribute('position', new THREE.BufferAttribute(this.webPos, 3).setUsage(THREE.DynamicDrawUsage));
    wg.setDrawRange(0, 0);
    this.webLines = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0xe8fffb, transparent: true, opacity: 0.85 }));
    this.webLines.frustumCulled = false;
    scene.add(this.webLines);
    this.webs = new Map(); // key -> { a, b, life }

    // heat-vision beams: two thin additive cylinders
    // bright core + wide soft glow per beam (tapered: thin at the eyes, wider at the target)
    const coreGeo = new THREE.CylinderGeometry(0.09, 0.03, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const glowGeo = new THREE.CylinderGeometry(0.32, 0.08, 1, 10, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 2.2, 1.2), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.18, 0.05), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    this.beams = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(coreGeo, coreMat);
      m.add(new THREE.Mesh(glowGeo, glowMat));
      m.visible = false;
      m.frustumCulled = false;
      m.children[0].frustumCulled = false;
      scene.add(m);
      this.beams.push(m);
    }
    this.beamReq = [];

    // shockwave rings
    const ringGeo = new THREE.RingGeometry(0.85, 1, 48, 1).rotateX(-Math.PI / 2);
    this.rings = [];
    for (let i = 0; i < MAX_RINGS; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.rings.push({ m, t: 1, dur: 1, r: 1 });
    }

    // energy flash light (lightning / heat / shockwaves)
    this.light = new THREE.PointLight(0x9ad8ff, 0, 45, 1.6);
    scene.add(this.light);
    this.lightT = 0;

    // projectiles (web balls)
    const shotGeo = new THREE.SphereGeometry(0.12, 8, 6);
    this.shots = [];
    for (let i = 0; i < MAX_SHOTS; i++) {
      const m = new THREE.Mesh(shotGeo, new THREE.MeshBasicMaterial({ color: 0xeafffa }));
      m.visible = false;
      scene.add(m);
      this.shots.push({ m, alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, onHit: null, ignore: null });
    }
  }

  // ---- lightning ---------------------------------------------------------------------------------
  bolt(from, to, { color = 0x9ad8ff, life = 0.16, width = 1, branches = 2, sound = true } = {}) {
    // big strikes from the sky crack like thunder; hand bolts zap; tiny crackles are silent
    if (sound) {
      if (life >= 0.2) this.sound.play('thunder', { pos: to });
      else if (life >= 0.14 && branches > 0) this.sound.play(Math.random() < 0.5 ? 'zap1' : 'zap2', { pos: to });
    }
    if (this.bolts.length > 40) this.bolts.shift();
    this.bolts.push({ a: from.clone(), b: to.clone(), life, max: life, color: new THREE.Color(color).multiplyScalar(2.2), width, branches });
    this.flash(to, color, 1.2);
  }

  flash(pos, color = 0x9ad8ff, strength = 1) {
    this.light.color.set(color);
    // keep the light off the struck surface: right at a surface the inverse-square falloff blows the
    // half-float HDR buffer up to infinity and bloom smears that over the whole screen (black frame)
    this.light.position.copy(pos);
    this.light.position.y += 1.5;
    this.light.intensity = Math.min(70, Math.max(this.light.intensity, 45 * strength));
    this.lightT = 0.12;
  }

  _boltSegments(a, b, col, out, idx, jitter, depth) {
    const len = a.distanceTo(b);
    if (len < 1e-3) return idx;
    const n = Math.max(3, Math.min(24, Math.round(len / 1.6)));
    const dd = new THREE.Vector3().subVectors(b, a);
    // perpendicular basis for the zigzag (locals: branches recurse)
    const n1 = new THREE.Vector3().crossVectors(dd, Math.abs(dd.y) < len * 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize();
    const n2 = new THREE.Vector3().crossVectors(dd, n1).normalize();
    let px = a.x, py = a.y, pz = a.z;
    for (let i = 1; i <= n && idx < MAX_BOLT_SEGS; i++) {
      const t = i / n;
      const amp = i === n ? 0 : jitter * len * 0.06 * Math.sin(t * Math.PI);
      const ox = (Math.random() - 0.5) * 2 * amp, oy = (Math.random() - 0.5) * 2 * amp;
      const x = a.x + dd.x * t + n1.x * ox + n2.x * oy;
      const y = a.y + dd.y * t + n1.y * ox + n2.y * oy;
      const z = a.z + dd.z * t + n1.z * ox + n2.z * oy;
      const o = idx * 6;
      out[o] = px; out[o + 1] = py; out[o + 2] = pz;
      out[o + 3] = x; out[o + 4] = y; out[o + 5] = z;
      const c = this.boltCol;
      c[o] = c[o + 3] = col.r; c[o + 1] = c[o + 4] = col.g; c[o + 2] = c[o + 5] = col.b;
      idx++;
      // side branches
      if (depth > 0 && Math.random() < 0.18 && idx < MAX_BOLT_SEGS - 8) {
        const bl = len * (0.08 + Math.random() * 0.12);
        const end = new THREE.Vector3(x + (Math.random() - 0.5) * bl, y - Math.random() * bl, z + (Math.random() - 0.5) * bl);
        idx = this._boltSegments(new THREE.Vector3(x, y, z), end, col.clone().multiplyScalar(0.5), out, idx, jitter * 1.4, depth - 1);
      }
      px = x; py = y; pz = z;
    }
    return idx;
  }

  // ---- heat vision -------------------------------------------------------------------------------
  beam(from, to) {
    this.beamReq.push([from.clone(), to.clone()]);
  }

  // ---- webs --------------------------------------------------------------------------------------
  web(key, from, to, life = 0.1) {
    let w = this.webs.get(key);
    if (!w) this.webs.set(key, (w = { a: new THREE.Vector3(), b: new THREE.Vector3(), life }));
    w.a.copy(from);
    w.b.copy(to);
    w.life = life;
  }

  // ---- shockwave ring ----------------------------------------------------------------------------
  ring(pos, radius, color = 0xffffff, dur = 0.55) {
    if (color === 0xdff4ff) this.sound.play('sonicBoom', { pos });
    else if (radius >= 6) {
      this.sound.play('slam', { pos, gain: Math.min(1, radius / 14) });
      this.sound.play('blast', { pos, gain: Math.min(1, radius / 18) });
    } else this.sound.play('whoosh', { pos, rate: 0.7 });
    const r = this.rings.find((x) => x.t >= x.dur) || this.rings[0];
    r.t = 0;
    r.dur = dur;
    r.r = radius;
    r.m.position.copy(pos);
    r.m.position.y += 0.15;
    r.m.material.color.set(color);
    r.m.visible = true;
  }

  // ---- projectiles -------------------------------------------------------------------------------
  // onHit(hit, shot) is called with the Game.hitscan result (null for visual-only replays)
  shoot(pos, vel, { life = 1.6, onHit = null, color = 0xeafffa, trailKey = null, trailFrom = null } = {}) {
    const s = this.shots.find((x) => !x.alive) || this.shots[0];
    s.alive = true;
    s.pos.copy(pos);
    s.vel.copy(vel);
    s.life = life;
    s.onHit = onHit;
    s.trailKey = trailKey;
    s.trailFrom = trailFrom ? trailFrom.clone() : null;
    s.m.material.color.set(color);
    s.m.position.copy(pos);
    s.m.visible = true;
    this.sound.play('whoosh', { pos, rate: 1.4, gain: 0.8 });
    return s;
  }

  update(dt) {
    const g = this.game;
    // bolts
    let idx = 0;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.bolts.splice(i, 1);
        continue;
      }
      const k = b.life / b.max;
      const col = _col.copy(b.color).multiplyScalar(0.4 + 0.6 * k * (0.6 + Math.random() * 0.4));
      const c2 = col.clone();
      idx = this._boltSegments(b.a, b.b, c2, this.boltPos, idx, 1, b.branches);
    }
    const bg = this.boltLines.geometry;
    bg.setDrawRange(0, idx * 2);
    bg.attributes.position.needsUpdate = true;
    bg.attributes.color.needsUpdate = true;

    // beams (with a sizzling loop while any is active)
    this.sound.loop('beam', this.beamReq.length > 0, this.beamReq[0]?.[0]);
    for (let i = 0; i < this.beams.length; i++) {
      const m = this.beams[i];
      const r = this.beamReq[i];
      if (!r) {
        m.visible = false;
        continue;
      }
      const [a, b] = r;
      const len = a.distanceTo(b);
      m.position.copy(a);
      m.quaternion.setFromUnitVectors(_a.set(0, 0, 1), _b.subVectors(b, a).normalize());
      const w = 0.85 + Math.random() * 0.35;
      m.scale.set(w, w, len);
      m.visible = true;
    }
    this.beamReq.length = 0;

    // webs
    let wi = 0;
    for (const [key, w] of this.webs) {
      w.life -= dt;
      if (w.life <= 0) {
        this.webs.delete(key);
        continue;
      }
      if (wi >= MAX_WEBS) continue;
      this.webPos.set([w.a.x, w.a.y, w.a.z, w.b.x, w.b.y, w.b.z], wi * 6);
      wi++;
    }
    const wg = this.webLines.geometry;
    wg.setDrawRange(0, wi * 2);
    wg.attributes.position.needsUpdate = true;

    // rings
    for (const r of this.rings) {
      if (r.t >= r.dur) continue;
      r.t += dt;
      const k = Math.min(1, r.t / r.dur);
      const s = r.r * (0.15 + 0.85 * (1 - (1 - k) ** 3));
      r.m.scale.set(s, 1, s);
      r.m.material.opacity = (1 - k) * 0.9;
      if (k >= 1) r.m.visible = false;
    }

    // light
    if (this.lightT > 0) {
      this.lightT -= dt;
      if (this.lightT <= 0) this.light.intensity = 0;
      else this.light.intensity *= Math.exp(-dt * 18);
    }

    // projectiles
    for (const s of this.shots) {
      if (!s.alive) continue;
      s.life -= dt;
      const step = s.vel.length() * dt;
      const dir = _a.copy(s.vel).normalize();
      const hit = g.hitscan(s.pos, dir, step + 0.05);
      if (hit || s.life <= 0) {
        s.alive = false;
        s.m.visible = false;
        if (hit) {
          g.effects.sparks(hit.point, hit.normal || dir.clone().negate(), 4);
          if (s.onHit) s.onHit(hit, s);
          if (s.trailKey) this.web(s.trailKey, s.trailFrom || s.pos, hit.point, 0.25);
        }
        continue;
      }
      s.vel.y -= 4 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.m.position.copy(s.pos);
      if (s.trailKey && s.trailFrom) this.web(s.trailKey, s.trailFrom, s.pos, 0.06);
    }
  }
}
