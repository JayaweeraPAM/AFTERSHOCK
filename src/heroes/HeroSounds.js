// Real recorded sound effects for the superhero powers (CC0 recordings from freesound.org, see
// public/audio/heroes/CREDITS.md). Loaded lazily once the game's AudioContext exists; positional
// loudness by distance from the camera; long field recordings (thunder, sonic boom) start at their
// loudest moment so the crack is heard immediately.
const BASE = `${import.meta.env.BASE_URL}audio/heroes/`;

const SOUNDS = {
  explosion: { file: 'explosion.mp3', gain: 1.0, ref: 18, max: 500 },
  blast: { file: 'blast.mp3', gain: 0.8, ref: 14, max: 400 },
  thunder: { file: 'thunder.mp3', gain: 1.0, ref: 25, max: 600, fromPeak: true, dur: 4.5 },
  zap1: { file: 'zap1.mp3', gain: 0.75, ref: 10, max: 180 },
  zap2: { file: 'zap2.mp3', gain: 0.7, ref: 10, max: 180 },
  crackle: { file: 'crackle.mp3', gain: 0.45, ref: 6, max: 90, loop: true },
  whoosh: { file: 'whoosh.mp3', gain: 0.6, ref: 6, max: 90 },
  whooshLong: { file: 'whoosh_long.mp3', gain: 0.7, ref: 8, max: 120 },
  punch: { file: 'punch.mp3', gain: 0.9, ref: 8, max: 120 },
  sonicBoom: { file: 'sonic_boom.mp3', gain: 1.0, ref: 30, max: 700, fromPeak: true, dur: 3.5 },
  slam: { file: 'slam.mp3', gain: 1.0, ref: 14, max: 350 },
  beam: { file: 'beam.mp3', gain: 0.5, ref: 8, max: 150, loop: true },
};

export class HeroSounds {
  constructor(game) {
    this.game = game;
    this.buf = {};
    this.peak = {};
    this.loading = false;
    this.voices = 0;
    this.loops = {};
  }

  get ctx() {
    const a = this.game.audio;
    return a?.ready ? a.ctx : null;
  }

  _load() {
    if (this.loading || !this.ctx) return;
    this.loading = true;
    const ctx = this.ctx;
    for (const [name, s] of Object.entries(SOUNDS)) {
      fetch(BASE + s.file)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((ab) => ctx.decodeAudioData(ab))
        .then((b) => {
          this.buf[name] = b;
          if (s.fromPeak) this.peak[name] = findPeak(b);
        })
        .catch((e) => console.warn(`[hero audio] ${s.file} not loaded:`, e?.message || e));
    }
  }

  _att(pos, s) {
    if (!pos) return 1;
    const d = this.game.camera.position.distanceTo(pos);
    if (d > s.max) return 0;
    return Math.min(1, s.ref / Math.max(s.ref, d)) * (1 - d / s.max);
  }

  // one-shot; returns nothing. opts: { gain, rate, pos }
  play(name, { pos = null, gain = 1, rate = 1 } = {}) {
    this._load();
    const ctx = this.ctx;
    const b = this.buf[name];
    const s = SOUNDS[name];
    if (!ctx || !b || this.voices > 14) return;
    const a = this._att(pos, s) * gain * s.gain;
    if (a < 0.01) return;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.value = a;
    src.connect(g).connect(this.game.audio.sfx);
    const off = s.fromPeak ? Math.max(0, (this.peak[name] || 0) - 0.08) : 0;
    if (s.dur) {
      g.gain.setValueAtTime(a, t + s.dur * 0.6);
      g.gain.linearRampToValueAtTime(0, t + s.dur);
      src.start(t, off, s.dur);
    } else src.start(t, off);
    this.voices++;
    src.onended = () => {
      this.voices--;
      g.disconnect();
    };
  }

  // continuous sound while `on` is true (heat vision beam, charging crackle)
  loop(name, on, pos = null) {
    this._load();
    const ctx = this.ctx;
    let l = this.loops[name];
    if (on && !l && ctx && this.buf[name]) {
      const src = ctx.createBufferSource();
      src.buffer = this.buf[name];
      src.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g).connect(this.game.audio.sfx);
      src.start();
      this.loops[name] = l = { src, g };
    }
    if (!l) return;
    const s = SOUNDS[name];
    const target = on ? this._att(pos, s) * s.gain : 0;
    l.g.gain.setTargetAtTime(target, ctx.currentTime, on ? 0.03 : 0.08);
    l.idle = on ? 0 : (l.idle || 0) + 1;
    if (l.idle > 90) {
      l.src.stop();
      l.g.disconnect();
      delete this.loops[name];
    }
  }
}

// time (s) of the loudest moment in a recording
function findPeak(b) {
  const d = b.getChannelData(0);
  const win = Math.floor(b.sampleRate * 0.02);
  let best = 0;
  let bi = 0;
  for (let i = 0; i < d.length; i += win) {
    let e = 0;
    for (let j = i; j < Math.min(d.length, i + win); j++) e += d[j] * d[j];
    if (e > best) [best, bi] = [e, i];
  }
  return bi / b.sampleRate;
}
