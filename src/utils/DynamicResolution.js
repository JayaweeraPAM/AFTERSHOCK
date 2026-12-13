// Dynamic resolution: nudges the scene render scale (fraction of the canvas resolution) to hold ~60 FPS.
// With vsync the frame time never drops below ~16.7 ms, so there is no direct "headroom" signal: while
// frames hit the refresh rate it probes one step up now and then; a scale that turned out too slow becomes
// a temporary ceiling (so it doesn't oscillate between a good and a bad scale).
const BAD_AVG = 18.5; // ms: below ~54 FPS on average
const BAD_P90 = 24; // ms: regular hitches
const GOOD_AVG = 17.4; // ms: locked to a 60 Hz refresh (or faster)
const WINDOW = 1.5; // s per evaluation

export class DynamicResolution {
  constructor() {
    this.enabled = true;
    this.min = 0.6;
    this.max = 1;
    this.scale = 1;
    this._times = [];
    this._acc = 0;
    this._upWait = 3;
    this._ceil = 1;
    this._ceilTimer = 0;
  }

  configure(min, max) {
    this.min = min;
    this.max = max;
    this.scale = Math.min(max, Math.max(min, (min + max) / 2 + (max - min) * 0.25));
    this._ceil = max;
    this._ceilTimer = 0;
    this._times.length = 0;
    this._acc = 0;
    this._upWait = 2.5;
  }

  get atMin() {
    return this.scale <= this.min + 1e-3;
  }

  // dt: seconds since the previous frame. Returns the new scale when it changed, else null.
  update(dt) {
    if (!this.enabled || this.max - this.min < 1e-3) return null;
    if (dt > 0.25) return null; // tab switch / load hitch: not a performance signal
    this._times.push(dt * 1000);
    this._acc += dt;
    if (this._ceilTimer > 0 && (this._ceilTimer -= dt) <= 0) this._ceil = this.max;
    this._upWait -= dt;
    if (this._acc < WINDOW) return null;
    const t = this._times.sort((a, b) => a - b);
    const avg = t.reduce((s, v) => s + v, 0) / t.length;
    const p90 = t[Math.floor(t.length * 0.9)];
    this._times.length = 0;
    this._acc = 0;
    const prev = this.scale;
    if (avg > BAD_AVG || p90 > BAD_P90) {
      // too slow: step down (bigger step when far off), and don't come back above this scale for a while
      this._ceil = Math.max(this.min, prev - 0.025);
      this._ceilTimer = 25;
      this.scale = Math.max(this.min, prev - (avg > 24 ? 0.1 : 0.05));
      this._upWait = 4;
    } else if (avg < GOOD_AVG && p90 < 19 && this._upWait <= 0 && prev < Math.min(this.max, this._ceil) - 1e-3) {
      this.scale = Math.min(this.max, this._ceil, prev + 0.05);
      this._upWait = 4;
    }
    return Math.abs(this.scale - prev) > 1e-4 ? this.scale : null;
  }
}
