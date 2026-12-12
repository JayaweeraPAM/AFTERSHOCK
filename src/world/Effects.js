import * as THREE from 'three';
import { ParticleSystem } from './Particles.js';

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const SMOKE = new THREE.Color(0x3a3a3a);
const LIGHT_SMOKE = new THREE.Color(0x8a8a8a);
const TIRE_SMOKE = new THREE.Color(0xc8c8cc);

// High level visual effects built on particle systems.
export class Effects {
  constructor(scene) {
    this.smoke = new ParticleSystem(scene, { max: 1500 });
    this.fire = new ParticleSystem(scene, { max: 1500, additive: true });
    this.flash = new THREE.PointLight(0xffa040, 0, 40, 1.5);
    scene.add(this.flash);
    this.flashTime = 0;

    this.muzzleLight = new THREE.PointLight(0xffc070, 0, 12, 2);
    scene.add(this.muzzleLight);
    this.muzzleTime = 0;

    // bullet tracers: pooled line segments
    this.maxTracers = 48;
    this.tracers = [];
    const geo = new THREE.BufferGeometry();
    this.tracerPos = new Float32Array(this.maxTracers * 6);
    geo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.tracerLines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.tracerLines.frustumCulled = false;
    scene.add(this.tracerLines);
  }

  blood(pos, dir, n = 10) {
    for (let i = 0; i < n; i++) {
      _v.set(
        (dir?.x || 0) * 2 + (Math.random() - 0.5) * 2.5,
        Math.random() * 2,
        (dir?.z || 0) * 2 + (Math.random() - 0.5) * 2.5,
      );
      this.smoke.emit(pos, _v, { life: 0.5 + Math.random() * 0.3, size: 0.18, endSize: 0.32, color: 0x8a0a0a, alpha: 0.95, gravity: 12 });
    }
  }

  muzzleFlash(pos, dir) {
    _v.copy(dir).multiplyScalar(3);
    this.fire.emit(pos, _v, { life: 0.05, size: 0.7, endSize: 0.3, color: 0xffd080 });
    this.muzzleLight.position.copy(pos);
    this.muzzleTime = 0.06;
  }

  tracer(from, to) {
    if (this.tracers.length >= this.maxTracers) this.tracers.shift();
    this.tracers.push({ from: from.clone(), to: to.clone(), life: 0.05 });
  }

  // generic surface impact
  impact(pos, normal, kind = 'static') {
    if (kind === 'static') {
      this.sparks(pos, normal, 4);
      this.dust(pos, 3);
    } else this.sparks(pos, normal, 7);
  }

  setViewportHeight(h) {
    this.smoke.setViewportHeight(h);
    this.fire.setViewportHeight(h);
  }

  // Continuous damage smoke (call each frame with probability control done by caller).
  damageSmoke(pos, heavy = false) {
    _v.set((Math.random() - 0.5) * 0.6, 1.5 + Math.random(), (Math.random() - 0.5) * 0.6);
    this.smoke.emit(pos, _v, {
      life: 1.6 + Math.random(),
      size: 0.6,
      endSize: heavy ? 3.5 : 2.2,
      color: heavy ? SMOKE : LIGHT_SMOKE,
      alpha: heavy ? 0.7 : 0.4,
      drag: 0.6,
    });
  }

  flame(pos) {
    _v.set((Math.random() - 0.5) * 0.8, 2 + Math.random() * 2, (Math.random() - 0.5) * 0.8);
    _p.copy(pos).add({ x: (Math.random() - 0.5) * 1.2, y: 0, z: (Math.random() - 0.5) * 1.6 });
    this.fire.emit(_p, _v, {
      life: 0.4 + Math.random() * 0.4,
      size: 1.2,
      endSize: 0.2,
      color: Math.random() < 0.5 ? 0xff7a1a : 0xffc040,
      alpha: 0.9,
      drag: 1,
    });
  }

  sparks(pos, normal, n = 6) {
    for (let i = 0; i < n; i++) {
      _v.set(normal.x + (Math.random() - 0.5) * 1.5, normal.y + Math.random(), normal.z + (Math.random() - 0.5) * 1.5)
        .normalize()
        .multiplyScalar(4 + Math.random() * 6);
      this.fire.emit(pos, _v, { life: 0.25 + Math.random() * 0.2, size: 0.15, endSize: 0.05, color: 0xffd080, gravity: 15 });
    }
  }

  // white tire smoke that lingers behind a drifting car
  tireSmoke(pos, vel) {
    _v.set(vel.x * 0.15 + (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 0.8, vel.z * 0.15 + (Math.random() - 0.5) * 1.2);
    this.smoke.emit(pos, _v, { life: 1.4 + Math.random() * 0.8, size: 0.7, endSize: 3.2, color: TIRE_SMOKE, alpha: 0.32, drag: 1.4, gravity: -0.3 });
  }

  dust(pos, n = 4, color = 0x9a9080) {
    for (let i = 0; i < n; i++) {
      _v.set((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2);
      this.smoke.emit(pos, _v, { life: 0.6 + Math.random() * 0.4, size: 0.3, endSize: 1.2, color, alpha: 0.5, drag: 2 });
    }
  }

  explosion(pos, scale = 1) {
    for (let i = 0; i < 90 * scale; i++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar((4 + Math.random() * 10) * scale);
      this.fire.emit(pos, _v, {
        life: 0.5 + Math.random() * 0.6,
        size: 2.5 * scale,
        endSize: 0.5,
        color: Math.random() < 0.4 ? 0xffe080 : 0xff6a10,
        drag: 2.5,
        gravity: -1,
      });
    }
    for (let i = 0; i < 50 * scale; i++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.7 + 0.3, Math.random() - 0.5).normalize().multiplyScalar(2 + Math.random() * 5);
      this.smoke.emit(pos, _v, { life: 2.5 + Math.random() * 2, size: 2, endSize: 7 * scale, color: SMOKE, alpha: 0.8, drag: 1.2, gravity: -0.6 });
    }
    for (let i = 0; i < 30; i++) {
      _v.set(Math.random() - 0.5, Math.random() + 0.3, Math.random() - 0.5).normalize().multiplyScalar(10 + Math.random() * 12);
      this.fire.emit(pos, _v, { life: 0.8 + Math.random() * 0.6, size: 0.25, endSize: 0.1, color: 0xffc060, gravity: 18 });
    }
    this.flash.position.copy(pos).y += 2;
    this.flashTime = 0.6;
  }

  update(dt) {
    this.smoke.update(dt);
    this.fire.update(dt);
    this.flashTime = Math.max(0, this.flashTime - dt);
    this.flash.intensity = this.flashTime > 0 ? (this.flashTime / 0.6) ** 2 * 400 : 0;
    this.muzzleTime = Math.max(0, this.muzzleTime - dt);
    this.muzzleLight.intensity = this.muzzleTime > 0 ? 25 : 0;

    let n = 0;
    this.tracers = this.tracers.filter((t) => (t.life -= dt) > 0);
    for (const t of this.tracers) {
      this.tracerPos.set([t.from.x, t.from.y, t.from.z, t.to.x, t.to.y, t.to.z], n * 6);
      n++;
    }
    this.tracerLines.geometry.setDrawRange(0, n * 2);
    this.tracerLines.geometry.attributes.position.needsUpdate = true;
  }
}
