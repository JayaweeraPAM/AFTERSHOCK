import { SAMPLE_MANIFEST } from './SampleBank.js';

// Sample-driven vehicle audio.
//  * Engine: 7 looping layers (idle + low/mid/high × on/off-throttle). Each layer is pitched by
//    rpm / layer.rpm and crossfaded (equal power) by rpm band and throttle load.
//  * Gearbox model drives RPM from speed; upshifts play a shift clunk with a short torque cut;
//    lifting off at high RPM can trigger exhaust pops.
//  * Tires: screech from lateral slip or locked-wheel braking, rolling noise (dry/wet hiss).
//  * Brake squeal, metal scrape while in contact, velocity-scaled impacts.
//  * Nearby traffic: a few positional engine voices (PannerNode) with distance attenuation.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ENGINE = ['engine_idle', 'engine_low_on', 'engine_low_off', 'engine_mid_on', 'engine_mid_off', 'engine_high_on', 'engine_high_off'];
const LOOPS = ['tire_screech', 'tire_roll', 'tire_roll_wet', 'brake_squeal', 'scrape', 'horn'];
const BANDS = [
  { rpm: 900, on: 'engine_idle', off: 'engine_idle' },
  { rpm: 2200, on: 'engine_low_on', off: 'engine_low_off' },
  { rpm: 4000, on: 'engine_mid_on', off: 'engine_mid_off' },
  { rpm: 6000, on: 'engine_high_on', off: 'engine_high_off' },
];
const GEAR_TOPS = [0, 42, 76, 112, 150, 999]; // km/h at the top of each gear
const IDLE = 900;
const REDLINE = 6800;
const TRAFFIC_VOICES = 3;

class LoopVoice {
  constructor(ctx, dest) {
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(dest);
    this.src = null;
    this.buffer = null;
  }

  setBuffer(buffer) {
    if (!buffer || buffer === this.buffer) return;
    const old = this.src;
    this.buffer = buffer;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(this.gain);
    // random start offset so layers never phase-lock
    src.start(this.ctx.currentTime, Math.random() * buffer.duration);
    this.src = src;
    if (old) {
      try {
        old.stop(this.ctx.currentTime + 0.05);
      } catch {
        /* already stopped */
      }
    }
  }

  set(gain, rate, t, tc = 0.05) {
    this.gain.gain.setTargetAtTime(gain, t, tc);
    if (this.src && rate) this.src.playbackRate.setTargetAtTime(rate, t, 0.03);
  }
}

export class VehicleAudio {
  constructor(engine) {
    this.a = engine;
    const ctx = (this.ctx = engine.ctx);
    // engine bus with a load-dependent low-pass: coasting sounds muffled, full throttle opens up
    this.engineTone = ctx.createBiquadFilter();
    this.engineTone.type = 'lowpass';
    this.engineTone.frequency.value = 3000;
    this.engineTone.Q.value = 0.5;
    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = 0;
    this.engineBus.connect(this.engineTone).connect(engine.sfx);
    this.layers = {};
    for (const slot of ENGINE) this.layers[slot] = new LoopVoice(ctx, this.engineBus);
    this.loops = {};
    for (const slot of LOOPS) this.loops[slot] = new LoopVoice(ctx, engine.sfx);
    this.traffic = [];
    for (let i = 0; i < TRAFFIC_VOICES; i++) {
      const pan = ctx.createPanner();
      pan.panningModel = 'equalpower';
      pan.distanceModel = 'inverse';
      pan.refDistance = 6;
      pan.maxDistance = 120;
      pan.rolloffFactor = 1.3;
      pan.connect(engine.sfx);
      this.traffic.push({ voice: new LoopVoice(ctx, pan), pan, car: null });
    }
    this.rpm = IDLE;
    this.gear = 1;
    this.load = 0;
    this.cut = 0;
    this.prevThrottle = 0;
    this.impactCooldown = 0;
    this.rebuild();
  }

  // (re)attach buffers — called again when real recordings finish loading
  rebuild() {
    const bank = this.a.bank;
    for (const slot of ENGINE) this.layers[slot].setBuffer(bank.get(slot));
    for (const slot of LOOPS) this.loops[slot].setBuffer(bank.get(slot));
    for (const tv of this.traffic) tv.voice.setBuffer(bank.get('engine_mid_off'));
  }

  // ---- player's car ---------------------------------------------------------------------------
  // car: { speed m/s (signed), throttle -1..1, brake 0..1, handbrake, slip m/s, decel m/s² (+ = slowing),
  //        contact (recent scrape contact), horn } or null when on foot
  update(dt, car, wet, paused) {
    const t = this.ctx.currentTime;
    this.impactCooldown = Math.max(0, this.impactCooldown - dt);
    if (!car || paused) {
      this.engineBus.gain.setTargetAtTime(0, t, 0.15);
      for (const l of Object.values(this.loops)) l.set(0, 0, t, 0.08);
      return;
    }
    const kmh = Math.abs(car.speed) * 3.6;
    const throttle = Math.max(0, car.throttle) + Math.max(0, -car.throttle) * 0.7; // reverse also loads
    const prevGear = this.gear;

    // --- gearbox -> rpm
    let gear = 1;
    while (gear < 5 && kmh > GEAR_TOPS[gear]) gear++;
    let rpmTarget;
    if (kmh < 4) {
      rpmTarget = IDLE + throttle * 3200; // revving in place / pulling away
    } else {
      const lo = GEAR_TOPS[gear - 1] * 0.55;
      const hi = Math.min(GEAR_TOPS[gear], 200);
      const x = clamp((kmh - lo) / Math.max(1, hi - lo), 0, 1);
      rpmTarget = 1700 + x * (REDLINE - 2000) + throttle * 250;
    }
    if (car.slip > 5 && throttle > 0.5) rpmTarget += 900; // wheelspin flare in drifts
    rpmTarget = clamp(rpmTarget, IDLE, REDLINE);
    if (gear > prevGear && kmh > 10) {
      this.cut = 0.16; // torque cut on upshift
      this.a.play('shift', { gain: 0.45, rate: 0.9 + Math.random() * 0.2, category: 'shift', max: 2 });
    }
    this.gear = gear;
    this.cut = Math.max(0, this.cut - dt);
    this.rpm += (rpmTarget - this.rpm) * Math.min(1, dt * (rpmTarget > this.rpm ? 7 : 4));

    // --- load (throttle), with the shift cut
    const loadTarget = this.cut > 0 ? 0 : throttle;
    this.load += (loadTarget - this.load) * Math.min(1, dt * 10);

    // lift-off pops at high rpm
    if (this.prevThrottle > 0.7 && throttle < 0.1 && this.rpm > 4300 && Math.random() < 0.6) {
      const pops = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < pops; i++) {
        setTimeout(() => this.a.play('backfire', { gain: 0.35 + Math.random() * 0.2, rate: 0.85 + Math.random() * 0.3, category: 'backfire', max: 3 }), 60 + i * (70 + Math.random() * 60));
      }
    }
    this.prevThrottle = throttle;

    // --- engine layer crossfade (equal power across rpm bands, then on/off by load)
    const rpm = this.rpm;
    let b = 0;
    while (b < BANDS.length - 2 && rpm > BANDS[b + 1].rpm) b++;
    const lo = BANDS[b];
    const hi = BANDS[b + 1];
    const x = clamp((rpm - lo.rpm) / (hi.rpm - lo.rpm), 0, 1);
    const wLo = Math.cos((x * Math.PI) / 2);
    const wHi = Math.sin((x * Math.PI) / 2);
    const on = Math.sqrt(this.load);
    const off = Math.sqrt(1 - this.load);
    const gains = {};
    for (const s of ENGINE) gains[s] = 0;
    const addBand = (band, w) => {
      if (band.on === band.off) gains[band.on] += w;
      else {
        gains[band.on] += w * on;
        gains[band.off] += w * off;
      }
    };
    addBand(lo, wLo);
    addBand(hi, wHi);
    for (const s of ENGINE) {
      const ref = SAMPLE_MANIFEST[s].rpm;
      this.layers[s].set(gains[s], clamp(rpm / ref, 0.5, 2.0), t, 0.04);
    }
    this.engineBus.gain.setTargetAtTime(0.5 + this.load * 0.22, t, 0.06);
    this.engineTone.frequency.setTargetAtTime(1600 + this.load * 7000 + rpm * 0.4, t, 0.05);

    // --- tires / brakes / scrape / horn
    const slipF = clamp((car.slip - 3.2) / 6, 0, 1) * clamp(kmh / 20, 0, 1);
    const lockF = car.brake > 0.6 && kmh > 25 ? clamp((car.decel - 7) / 6, 0, 1) : 0;
    const hb = car.handbrake && kmh > 15 ? 0.6 : 0;
    const screech = Math.max(slipF, lockF, hb);
    this.loops.tire_screech.set(screech * 0.42, 0.88 + clamp(kmh / 160, 0, 0.25) + screech * 0.08, t, 0.04);
    this.loops.tire_roll.set(clamp(kmh / 110, 0, 1) * 0.3 * (1 - wet * 0.6), 0.7 + clamp(kmh / 140, 0, 0.8), t, 0.1);
    this.loops.tire_roll_wet.set(wet * clamp(kmh / 70, 0, 1) * 0.3, 0.8 + clamp(kmh / 150, 0, 0.5), t, 0.1);
    const squeal = car.brake > 0.5 && kmh > 6 && kmh < 70 ? 0.09 * clamp((70 - kmh) / 40, 0, 1) : 0;
    this.loops.brake_squeal.set(squeal, 1, t, 0.06);
    this.loops.scrape.set(car.contact && kmh > 4 ? clamp(kmh / 50, 0.15, 1) * 0.45 : 0, 0.8 + clamp(kmh / 100, 0, 0.6), t, 0.03);
    this.loops.horn.set(car.horn ? 0.42 : 0, 1, t, 0.015);
  }

  // collision: strength 0..1 (from impact speed)
  impact(strength) {
    if (this.impactCooldown > 0) return;
    this.impactCooldown = 0.09;
    const s = clamp(strength, 0.05, 1);
    if (s > 0.45) this.a.play('impact_heavy', { gain: 0.35 + s * 0.45, rate: 0.9 + Math.random() * 0.15, category: 'impact', max: 2 });
    this.a.play('impact_light', { gain: 0.2 + s * 0.4, rate: 0.85 + Math.random() * 0.3, category: 'impact', max: 3 });
  }

  // ---- nearby traffic (positional) -------------------------------------------------------------
  // cars: Vehicle[] sorted or not; listener position used to pick the nearest few
  updateTraffic(cars, listener, playerCar, paused) {
    const t = this.ctx.currentTime;
    const near = [];
    for (const c of cars) {
      if (!c.inWorld || c === playerCar || c.state === 'wrecked') continue;
      const d = c.position.distanceToSquared(listener);
      if (d > 3600) continue;
      near.push([d, c]);
    }
    near.sort((p, q) => p[0] - q[0]);
    this.traffic.forEach((tv, i) => {
      const c = near[i]?.[1];
      if (!c || paused) {
        tv.voice.set(0, 0, t, 0.2);
        return;
      }
      const kmh = Math.abs(c.speed) * 3.6;
      const p = c.position;
      if (tv.pan.positionX) {
        tv.pan.positionX.setTargetAtTime(p.x, t, 0.05);
        tv.pan.positionY.setTargetAtTime(p.y, t, 0.05);
        tv.pan.positionZ.setTargetAtTime(p.z, t, 0.05);
      } else tv.pan.setPosition(p.x, p.y, p.z);
      const throttle = Math.max(0, c.controls.throttle);
      tv.voice.set(0.2 + throttle * 0.15, clamp(0.4 + kmh / 90 + throttle * 0.15, 0.35, 1.4), t, 0.15);
    });
  }
}
