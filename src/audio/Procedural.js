import { Biquad, rng, normalize, crossfadeLoop, fadeEdges } from './dsp.js';

// Procedural placeholder buffers for every car / world sound, used until real recordings are dropped
// into public/audio/. No raw oscillator waveforms: engines are built from combustion pulses (noise burst +
// damped body resonance) shaped by formant filters; tires/brakes/scrapes are resonant filtered noise;
// impacts are noise transients + inharmonic metal partials.

const TAU = Math.PI * 2;

// ---- engine layer -----------------------------------------------------------------------------
// rpm: reference rpm of the loop (playbackRate scales it). on: on-throttle (load) vs coasting.
function engineLayer(sr, rpm, on, seed) {
  const R = rng(seed);
  const fire = rpm / 30; // 4-cylinder 4-stroke firing frequency
  const P = Math.round(sr / fire); // integer period -> perfectly periodic grid
  const n = Math.max(6, Math.round(fire * 1.1));
  const len = P * n;
  const exc = new Float32Array(len);
  const bodyF = 2.1 * fire + 40;
  for (let k = 0; k < n; k++) {
    let amp = 1 + (R() - 0.5) * (on ? 0.22 : 0.5);
    if (!on && R() < 0.07) amp *= 0.35; // lazy, uneven firing when coasting
    const start = k * P + Math.floor((R() - 0.5) * P * 0.04);
    const lb = Math.floor(P * 0.75);
    for (let i = 0; i < lb; i++) {
      const noiseEnv = Math.exp(-i / (P * (on ? 0.1 : 0.07)));
      const bodyEnv = Math.exp(-i / (P * 0.28));
      const s = (R() * 2 - 1) * noiseEnv * (on ? 0.7 : 0.35) + Math.sin((TAU * i * bodyF) / sr) * bodyEnv;
      exc[(((start + i) % len) + len) % len] += s * amp;
    }
  }
  // formant / exhaust shaping
  const lp = new Biquad('lowpass', on ? 1400 + rpm * 0.28 : 500 + rpm * 0.08, 0.8, sr);
  const f1 = new Biquad('bandpass', on ? 520 : 330, 1.4, sr);
  const f2 = new Biquad('bandpass', on ? 1350 + rpm * 0.05 : 900, 2.2, sr);
  const rumbleLp = new Biquad('lowpass', 110, 0.7, sr);
  const out = new Float32Array(len);
  // two passes so the filter state at the loop seam matches (seamless loop)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < len; i++) {
      const x = exc[i];
      const rumble = rumbleLp.process(R() * 2 - 1) * (1 + 0.6 * Math.sin((TAU * i) / P));
      const y = lp.process(x) * 0.75 + f1.process(x) * (on ? 0.55 : 0.3) + f2.process(x) * (on ? 0.35 : 0.12) + rumble * (on ? 0.5 : 0.35);
      if (pass) out[i] = y;
    }
  }
  return normalize(out, 0.7);
}

// filtered-noise loop with a slowly wandering resonance
function resonantNoiseLoop(sr, seconds, { center, q, wander = 0, lp = 0, hp = 0, grit = 0, partial = 0 }, seed) {
  const R = rng(seed);
  const len = Math.floor(sr * seconds);
  const xf = Math.floor(sr * 0.12);
  const raw = new Float32Array(len + xf);
  const bp = new Biquad('bandpass', center, q, sr);
  const bp2 = partial ? new Biquad('bandpass', center * 2.01, q * 1.5, sr) : null;
  const lpf = lp ? new Biquad('lowpass', lp, 0.7, sr) : null;
  const hpf = hp ? new Biquad('highpass', hp, 0.7, sr) : null;
  let c = center;
  let target = center;
  for (let i = 0; i < raw.length; i++) {
    if (wander && i % 256 === 0) {
      if (R() < 0.05) target = center * (1 + (R() - 0.5) * wander);
      c += (target - c) * 0.15;
      bp.set('bandpass', c, q, sr);
      bp2?.set('bandpass', c * 2.01, q * 1.5, sr);
    }
    let x = R() * 2 - 1;
    if (grit && R() < grit) x *= 6; // gritty spikes (scrapes)
    let y = bp.process(x);
    if (bp2) y += bp2.process(x) * partial;
    if (lpf) y = lpf.process(y);
    if (hpf) y = hpf.process(y);
    raw[i] = y;
  }
  return normalize(crossfadeLoop(raw, len, xf), 0.6);
}

// one-shot: noise transient + damped (in)harmonic partials
function impact(sr, { seconds, noiseLp, noiseDecay, partials, thump = 0, thumpF = 60, gain = 1 }, seed) {
  const R = rng(seed);
  const len = Math.floor(sr * seconds);
  const out = new Float32Array(len);
  const lp = new Biquad('lowpass', noiseLp, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let s = lp.process(R() * 2 - 1) * Math.exp(-t / noiseDecay);
    for (const [f, a, d] of partials) s += Math.sin(TAU * f * t + a * 3) * a * Math.exp(-t / d);
    if (thump) s += Math.sin(TAU * thumpF * t * (1 - t * 0.6)) * thump * Math.exp(-t / 0.09);
    out[i] = s * gain;
  }
  return fadeEdges(normalize(out, 0.8), sr, 0.5, 20);
}

// brassy horn: few harmonics with decaying weights through a soft formant (not a raw square)
function horn(sr) {
  const len = Math.floor(sr * 1.0);
  const xf = Math.floor(sr * 0.05);
  const raw = new Float32Array(len + xf);
  const f = new Biquad('bandpass', 900, 0.9, sr);
  const lp = new Biquad('lowpass', 2600, 0.7, sr);
  for (let i = 0; i < raw.length; i++) {
    const t = i / sr;
    let s = 0;
    for (const base of [415, 494]) for (let h = 1; h <= 6; h++) s += Math.sin(TAU * base * h * t) / (h * 1.4);
    raw[i] = lp.process(f.process(s) * 0.8 + s * 0.15);
  }
  return normalize(crossfadeLoop(raw, len, xf), 0.55);
}

// police siren wail (smooth sine sweep with gentle harmonics)
function siren(sr) {
  const len = Math.floor(sr * 4);
  const out = new Float32Array(len);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const sweep = 0.5 - 0.5 * Math.cos((TAU * t) / 4); // one full wail per loop -> seamless
    const freq = 640 + 620 * sweep;
    ph += (TAU * freq) / sr;
    out[i] = Math.sin(ph) * 0.8 + Math.sin(ph * 2) * 0.15 + Math.sin(ph * 3) * 0.05;
  }
  return normalize(out, 0.5);
}

// starter motor cranking, then the engine catching
function starter(sr) {
  const R = rng(91);
  const len = Math.floor(sr * 1.1);
  const out = new Float32Array(len);
  const lp = new Biquad('lowpass', 900, 0.8, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const crank = t < 0.65 ? (0.5 + 0.5 * Math.sin(TAU * 11 * t)) ** 3 : 0;
    const caught = t >= 0.6 ? Math.exp(-(t - 0.6) / 0.25) * (0.5 + 0.5 * Math.sin(TAU * 38 * t)) : 0;
    out[i] = lp.process((R() * 2 - 1) * (crank * 0.6 + caught * 1.2) + Math.sin(TAU * 120 * t) * crank * 0.2);
  }
  return fadeEdges(normalize(out, 0.7), sr, 5, 60);
}

function makeBuffer(ctx, data) {
  const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
  b.copyToChannel(data, 0);
  return b;
}

// Returns { name: AudioBuffer } for every slot in the sample manifest.
export function generateProcedural(ctx) {
  const sr = ctx.sampleRate;
  const t0 = performance.now();
  const d = {
    engine_idle: engineLayer(sr, 900, false, 1),
    engine_low_on: engineLayer(sr, 2200, true, 2),
    engine_low_off: engineLayer(sr, 2200, false, 3),
    engine_mid_on: engineLayer(sr, 4000, true, 4),
    engine_mid_off: engineLayer(sr, 4000, false, 5),
    engine_high_on: engineLayer(sr, 6000, true, 6),
    engine_high_off: engineLayer(sr, 6000, false, 7),
    tire_screech: resonantNoiseLoop(sr, 1.6, { center: 1250, q: 7, wander: 0.35, partial: 0.35, hp: 400 }, 11),
    tire_roll: resonantNoiseLoop(sr, 2.0, { center: 160, q: 0.6, lp: 420 }, 12),
    tire_roll_wet: resonantNoiseLoop(sr, 2.0, { center: 2400, q: 0.5, lp: 6000, hp: 900 }, 13),
    brake_squeal: resonantNoiseLoop(sr, 1.2, { center: 3300, q: 28, wander: 0.04 }, 14),
    scrape: resonantNoiseLoop(sr, 1.4, { center: 950, q: 1.4, grit: 0.004, hp: 200 }, 15),
    shift: impact(sr, { seconds: 0.22, noiseLp: 2200, noiseDecay: 0.03, partials: [[140, 0.4, 0.05]], thump: 0.7, thumpF: 85 }, 16),
    backfire: impact(sr, { seconds: 0.35, noiseLp: 3000, noiseDecay: 0.035, partials: [], thump: 1.2, thumpF: 70 }, 17),
    impact_light: impact(sr, { seconds: 0.6, noiseLp: 2400, noiseDecay: 0.06, partials: [[430, 0.35, 0.18], [1187, 0.25, 0.12], [2322, 0.15, 0.09]], thump: 0.6, thumpF: 95 }, 18),
    impact_heavy: impact(sr, { seconds: 1.1, noiseLp: 1500, noiseDecay: 0.16, partials: [[180, 0.5, 0.3], [497, 0.35, 0.25], [972, 0.25, 0.2], [1611, 0.18, 0.15], [3180, 0.1, 0.1]], thump: 1.2, thumpF: 55 }, 19),
    door: impact(sr, { seconds: 0.35, noiseLp: 1800, noiseDecay: 0.04, partials: [[210, 0.4, 0.06], [2600, 0.12, 0.02]], thump: 0.9, thumpF: 75 }, 20),
    start: starter(sr),
    horn: horn(sr),
    siren: siren(sr),
  };
  const out = {};
  for (const [k, v] of Object.entries(d)) out[k] = makeBuffer(ctx, v);
  out.__ms = Math.round(performance.now() - t0);
  return out;
}
