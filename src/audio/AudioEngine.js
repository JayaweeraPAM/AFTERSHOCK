import { SampleBank } from './SampleBank.js';
import { generateProcedural } from './Procedural.js';
import { VehicleAudio } from './VehicleAudio.js';

// Web Audio engine.
//   master ── limiter ── destination
//     ├─ music   (soundtrack <audio> element)
//     └─ sfx     (vehicles, weapons, world)
// Sounds come from a SampleBank: real recordings in public/audio/** when present, otherwise
// procedural placeholders (no raw oscillator buzz). The AudioContext is only created inside a user
// gesture (unlock), so browsers never warn about autoplay.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.volumes = { master: 0.9, music: 0.55, sfx: 0.8, muted: false, ...JSON.parse(localStorage.getItem('streetline.audio') || '{}') };
    this.voices = {}; // category -> active one-shot count (voice limiting)
  }

  // Must be called from a user gesture (browsers block audio until then).
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    this.master = ctx.createGain();
    this.music = ctx.createGain();
    this.sfx = ctx.createGain();
    // brick-wall-ish limiter: fast attack, high ratio -> no clipping even when everything fires at once
    const lim = (this.limiter = ctx.createDynamicsCompressor());
    lim.threshold.value = -8;
    lim.knee.value = 4;
    lim.ratio.value = 16;
    lim.attack.value = 0.002;
    lim.release.value = 0.18;
    this.music.connect(this.master);
    this.sfx.connect(this.master);
    this.master.connect(lim).connect(ctx.destination);
    this.noise = this._noiseBuffer(2);

    // placeholders first (instant), then try to load real recordings
    const proc = generateProcedural(ctx);
    this.bank = new SampleBank(ctx, proc);
    this.vehicle = new VehicleAudio(this);
    this._buildWorldLoops();
    this.ready = true;
    this.applyVolumes();
    console.info(`[audio] procedural placeholders generated in ${proc.__ms} ms`);
    this.bank.loadAll().then(() => {
      this.vehicle.rebuild();
      this.sirenLoop.setBuffer(this.bank.get('siren'));
      // real ambience recordings replace the filtered-noise beds
      this._swapLoop(this.rainLoop, 'ambient_rain');
      this._swapLoop(this.ambience, 'ambient_city');
      if (this.bank.isReal('ambient_night')) this.nightLoop = this._sampleLoop('ambient_night');
      if (this.bank.isReal('ambient_crowd')) this.crowdLoop = this._sampleLoop('ambient_crowd');
    });
    this.onReady?.();
  }

  setVolume(bus, v) {
    this.volumes[bus] = clamp(v, 0, 1);
    this._save();
    this.applyVolumes();
  }

  setMuted(m) {
    this.volumes.muted = !!m;
    this._save();
    this.applyVolumes();
  }

  toggleMute() {
    this.setMuted(!this.volumes.muted);
    return this.volumes.muted;
  }

  _save() {
    localStorage.setItem('streetline.audio', JSON.stringify(this.volumes));
  }

  applyVolumes() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volumes.muted ? 0 : this.volumes.master, t, 0.05);
    this.music.gain.setTargetAtTime(this.volumes.music, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.volumes.sfx, t, 0.05);
  }

  _noiseBuffer(seconds) {
    const len = this.ctx.sampleRate * seconds;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _noiseSource(loop = true) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  // ---- one-shot sample playback with per-category voice limits ---------------------------------
  // opts: { gain, rate, dist (m, for attenuation), category, max (simultaneous voices) }
  play(slot, { gain = 1, rate = 1, dist = 0, category = slot, max = 4, ref = 8, maxDist = 160 } = {}) {
    if (!this.ready) return null;
    const buf = this.bank.get(slot);
    if (!buf) return null;
    const a = this._att(dist, ref, maxDist);
    if (a < 0.01) return null;
    if ((this.voices[category] || 0) >= max) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain * a;
    src.connect(g).connect(this.sfx);
    this.voices[category] = (this.voices[category] || 0) + 1;
    src.onended = () => {
      this.voices[category]--;
      g.disconnect();
    };
    src.start();
    return src;
  }

  // ---- continuous world loops (siren, rain, ambience) ---------------------------------------------
  _buildWorldLoops() {
    const ctx = this.ctx;
    const g = (v = 0) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    // siren: sample loop (real or procedural wail) through a gain
    this.sirenGain = g(0);
    this.sirenGain.connect(this.sfx);
    this.sirenLoop = {
      src: null,
      setBuffer: (buf) => {
        const old = this.sirenLoop.src;
        const s = ctx.createBufferSource();
        s.buffer = buf;
        s.loop = true;
        s.connect(this.sirenGain);
        s.start();
        this.sirenLoop.src = s;
        if (old) old.stop(ctx.currentTime + 0.05);
      },
    };
    this.sirenLoop.setBuffer(this.bank.get('siren'));

    // rain: filtered noise
    const rn = (this.rainLoop = { out: g(0) });
    rn.src = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    rn.src.connect(hp).connect(lp).connect(rn.out).connect(this.sfx);
    rn.src.start();

    // distant city rumble
    const amb = (this.ambience = { out: g(0) });
    amb.src = this._noiseSource();
    const alp = ctx.createBiquadFilter();
    alp.type = 'lowpass';
    alp.frequency.value = 220;
    amb.src.connect(alp).connect(amb.out).connect(this.sfx);
    amb.src.start();
  }

  _sampleLoop(slot) {
    const out = this.ctx.createGain();
    out.gain.value = 0;
    out.connect(this.sfx);
    const src = this.ctx.createBufferSource();
    src.buffer = this.bank.get(slot);
    src.loop = true;
    src.connect(out);
    src.start(0, Math.random() * src.buffer.duration);
    return { out, src };
  }

  _swapLoop(loop, slot) {
    if (!this.bank.isReal(slot)) return;
    const fresh = this._sampleLoop(slot);
    loop.src.stop();
    loop.src.disconnect();
    loop.src = fresh.src;
    fresh.src.disconnect();
    fresh.src.connect(loop.out);
    fresh.out.disconnect();
    loop.real = true;
  }

  // Per-frame update.
  // { car, sirenDist, rain, wet, paused, listener (THREE.Camera), traffic (Vehicle[]), playerCar }
  update(dt, { car, sirenDist, rain, wet = 0, paused, listener, traffic, playerCar, night = 0, crowd = 0 }) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;

    // listener follows the camera (positional traffic voices)
    if (listener) {
      const L = this.ctx.listener;
      const p = listener.position;
      listener.getWorldDirection(this._fwd || (this._fwd = p.clone()));
      if (L.positionX) {
        L.positionX.setTargetAtTime(p.x, t, 0.02);
        L.positionY.setTargetAtTime(p.y, t, 0.02);
        L.positionZ.setTargetAtTime(p.z, t, 0.02);
        L.forwardX.setTargetAtTime(this._fwd.x, t, 0.02);
        L.forwardY.setTargetAtTime(this._fwd.y, t, 0.02);
        L.forwardZ.setTargetAtTime(this._fwd.z, t, 0.02);
      } else {
        L.setPosition(p.x, p.y, p.z);
        L.setOrientation(this._fwd.x, this._fwd.y, this._fwd.z, 0, 1, 0);
      }
      if (traffic) this.vehicle.updateTraffic(traffic, p, playerCar, paused);
    }

    this.vehicle.update(dt, car, wet, paused);

    // siren: louder as police close in (rate wobble keeps multiple cars from sounding identical)
    const sg = sirenDist < 150 && !paused ? 0.32 * clamp(1 - sirenDist / 150, 0, 1) ** 1.4 : 0;
    this.sirenGain.gain.setTargetAtTime(sg, t, 0.12);

    this.rainLoop.out.gain.setTargetAtTime(paused ? 0 : rain * (this.rainLoop.real ? 0.5 : 0.12), t, 0.4);
    const day = this.nightLoop ? 1 - night : 1;
    this.ambience.out.gain.setTargetAtTime(paused ? 0 : (this.ambience.real ? 0.3 : 0.05) * day, t, 0.5);
    if (this.nightLoop) this.nightLoop.out.gain.setTargetAtTime(paused ? 0 : 0.3 * night, t, 0.5);
    if (this.crowdLoop) this.crowdLoop.out.gain.setTargetAtTime(paused ? 0 : 0.25 * crowd * (1 - rain * 0.6), t, 0.6);
  }

  // ---- vehicle events -------------------------------------------------------------------------------
  crash(strength = 1) {
    if (this.ready) this.vehicle.impact(strength);
  }

  carEnter() {
    this.play('door', { gain: 0.5, category: 'door', max: 2 });
    setTimeout(() => this.play('start', { gain: 0.55, category: 'start', max: 1 }), 280);
  }

  carExit() {
    this.play('door', { gain: 0.5, rate: 0.95, category: 'door', max: 2 });
  }

  // ---- weapons / world one-shots ------------------------------------------------------------------
  _env(node, peak, attack, decay, t0) {
    node.gain.setValueAtTime(0.0001, t0);
    node.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  _att(dist, ref = 8, max = 160) {
    if (!dist) return 1;
    return clamp(ref / Math.max(ref, dist), 0, 1) * clamp(1 - dist / max, 0, 1);
  }

  gunshot(kind = 'pistol', dist = 0) {
    if (!this.ready) return;
    const slot = kind === 'smg' ? 'gun_smg' : 'gun_pistol';
    if (this.bank.isReal(slot)) {
      this.play(slot, { gain: 0.8, rate: 0.96 + Math.random() * 0.08, dist, category: 'gun', max: 8 });
      return;
    }
    const a = this._att(dist);
    if (a < 0.01 || (this.voices.gun || 0) >= 8) return;
    // procedural shot: band-passed noise crack + low noise thump (no oscillators)
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const crack = this._noiseSource(false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = kind === 'smg' ? 2200 : 1500;
    bp.Q.value = 0.8;
    const cg = ctx.createGain();
    this._env(cg, (kind === 'smg' ? 0.5 : 0.75) * a, 0.002, kind === 'smg' ? 0.09 : 0.16, t);
    crack.connect(bp).connect(cg).connect(this.sfx);
    const thump = this._noiseSource(false);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    const tg = ctx.createGain();
    this._env(tg, 1.4 * a, 0.002, 0.14, t);
    thump.connect(lp).connect(tg).connect(this.sfx);
    this.voices.gun = (this.voices.gun || 0) + 1;
    crack.onended = () => this.voices.gun--;
    crack.start(t, Math.random());
    crack.stop(t + 0.25);
    thump.start(t, Math.random());
    thump.stop(t + 0.2);
  }

  explosion(dist = 0) {
    if (!this.ready) return;
    if (this.bank.isReal('explosion')) {
      this.play('explosion', { gain: 1, dist, ref: 15, maxDist: 400, category: 'explosion', max: 3 });
      // real burning-car burst + crash debris on top of the blast
      this.play('explosion_car', { gain: 0.9, rate: 0.9 + Math.random() * 0.2, dist, ref: 12, maxDist: 300, category: 'explosion_car', max: 3 });
      this.play('impact_heavy', { gain: 0.45, rate: 0.75, dist, ref: 10, maxDist: 200, category: 'impact', max: 3 });
      return;
    }
    const a = this._att(dist, 15, 400);
    if ((this.voices.explosion || 0) >= 3) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this._noiseSource(false);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 1.8);
    const ng = ctx.createGain();
    this._env(ng, 1.0 * a, 0.01, 2.0, t);
    n.connect(lp).connect(ng).connect(this.sfx);
    // sub rumble: low-passed noise rather than a sine
    const r = this._noiseSource(false);
    const rlp = ctx.createBiquadFilter();
    rlp.type = 'lowpass';
    rlp.frequency.value = 90;
    const rg = ctx.createGain();
    this._env(rg, 2.2 * a, 0.01, 1.2, t);
    r.connect(rlp).connect(rg).connect(this.sfx);
    this.voices.explosion = (this.voices.explosion || 0) + 1;
    n.onended = () => this.voices.explosion--;
    n.start(t);
    n.stop(t + 2.2);
    r.start(t, 0.3);
    r.stop(t + 1.4);
    // debris / glass via the impact sample
    this.play('impact_heavy', { gain: 0.5 * a, rate: 0.7, category: 'impact', max: 3 });
  }

  // footstep: soft heel thud, plus a splash on wet ground. run 0..1
  footstep(run = 0, wet = 0, surface = 'concrete') {
    if (!this.ready || (this.voices.step || 0) >= 3) return;
    const slot = wet > 0.35 ? 'footstep_wet' : surface === 'asphalt' ? 'footstep_asphalt' : 'footstep_concrete';
    const real = this.bank.isReal(slot) ? slot : this.bank.isReal('footstep_concrete') ? 'footstep_concrete' : null;
    if (real) {
      this.play(real, { gain: 0.35 + run * 0.25, rate: 0.93 + Math.random() * 0.14, category: 'step', max: 3 });
      return;
    }
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this._noiseSource(false);
    n.playbackRate.value = 0.8 + Math.random() * 0.4;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500 + run * 500;
    const g = ctx.createGain();
    this._env(g, 0.12 + run * 0.12, 0.003, 0.07, t);
    n.connect(lp).connect(g).connect(this.sfx);
    this.voices.step = (this.voices.step || 0) + 1;
    n.onended = () => this.voices.step--;
    n.start(t, Math.random());
    n.stop(t + 0.12);
    if (wet > 0.2) {
      const s = this._noiseSource(false);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2800 + Math.random() * 1200;
      bp.Q.value = 1.2;
      const sg = ctx.createGain();
      this._env(sg, 0.07 * wet * (0.6 + run), 0.004, 0.12, t + 0.01);
      s.connect(bp).connect(sg).connect(this.sfx);
      s.start(t + 0.01, Math.random());
      s.stop(t + 0.2);
    }
  }

  // pickup / mission chime: soft filtered-noise "tick" with a resonant ring (no beep)
  blip(freq = 880) {
    if (!this.ready || (this.voices.blip || 0) >= 2) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this._noiseSource(false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq * 1.5;
    bp.Q.value = 30;
    const g = ctx.createGain();
    this._env(g, 0.9, 0.004, 0.25, t);
    n.connect(bp).connect(g).connect(this.sfx);
    this.voices.blip = (this.voices.blip || 0) + 1;
    n.onended = () => this.voices.blip--;
    n.start(t, Math.random());
    n.stop(t + 0.32);
  }
}
