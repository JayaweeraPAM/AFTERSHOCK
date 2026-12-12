// Tiny offline DSP toolkit used to synthesize placeholder sound buffers (run once at startup).

// RBJ-cookbook biquad, processed sample by sample.
export class Biquad {
  constructor(type, freq, q, sr) {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.set(type, freq, q, sr);
  }

  set(type, freq, q, sr) {
    const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    let b0, b1, b2;
    const a0 = 1 + alpha;
    const a1 = -2 * cos;
    const a2 = 1 - alpha;
    if (type === 'lowpass') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (type === 'highpass') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      // bandpass (constant 0 dB peak gain)
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalize(data, peak = 0.7) {
  let m = 0;
  for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]));
  if (m > 0) {
    const k = peak / m;
    for (let i = 0; i < data.length; i++) data[i] *= k;
  }
  return data;
}

// Make a seamless loop: generate `len + xf` samples, then blend the tail into the head.
export function crossfadeLoop(src, len, xf) {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = src[i];
  for (let i = 0; i < xf; i++) {
    const t = i / xf;
    // equal-power blend
    out[i] = src[i] * Math.sin((t * Math.PI) / 2) + src[len + i] * Math.cos((t * Math.PI) / 2);
  }
  return out;
}

// Short fade in/out to avoid clicks on one-shots.
export function fadeEdges(data, sr, inMs = 2, outMs = 8) {
  const fi = Math.max(1, Math.floor((sr * inMs) / 1000));
  const fo = Math.max(1, Math.floor((sr * outMs) / 1000));
  for (let i = 0; i < fi && i < data.length; i++) data[i] *= i / fi;
  for (let i = 0; i < fo && i < data.length; i++) data[data.length - 1 - i] *= i / fo;
  return data;
}
