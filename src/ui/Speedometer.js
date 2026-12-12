// Round neon speedometer drawn on a canvas (shown while driving).
const SIZE = 190;
const MAX = 240;
const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;

export class Speedometer {
  constructor(parent) {
    const c = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = SIZE * dpr;
    c.style.width = c.style.height = `${SIZE}px`;
    c.id = 'speedo';
    parent.appendChild(c);
    this.canvas = c;
    this.ctx = c.getContext('2d');
    this.dpr = dpr;
    this.shown = 0;
    this._last = '';
  }

  draw(kmh, { drift = false, health = 100, gearLabel = 'D' } = {}) {
    this.shown += (kmh - this.shown) * 0.25;
    const key = `${Math.round(this.shown)}|${drift}|${Math.round(health)}|${gearLabel}`;
    if (key === this._last) return;
    this._last = key;
    const g = this.ctx;
    const d = this.dpr;
    const cx = (SIZE / 2) * d;
    const cy = (SIZE / 2) * d;
    const R = 78 * d;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, SIZE * d, SIZE * d);

    // backdrop
    g.fillStyle = 'rgba(8, 10, 22, 0.55)';
    g.beginPath();
    g.arc(cx, cy, R + 10 * d, 0, Math.PI * 2);
    g.fill();

    // ticks + labels
    g.lineCap = 'round';
    for (let v = 0; v <= MAX; v += 10) {
      const a = START + (v / MAX) * SWEEP;
      const major = v % 40 === 0;
      const r1 = R - (major ? 13 : 7) * d;
      g.strokeStyle = major ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.35)';
      g.lineWidth = (major ? 2.2 : 1.2) * d;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      g.stroke();
      if (major) {
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.font = `600 ${9 * d}px "Segoe UI", sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const rl = R - 24 * d;
        g.fillText(String(v), cx + Math.cos(a) * rl, cy + Math.sin(a) * rl);
      }
    }

    // glowing progress arc (cyan -> magenta)
    const frac = Math.min(1, this.shown / MAX);
    const grad = g.createLinearGradient(cx - R, cy + R, cx + R, cy - R);
    grad.addColorStop(0, '#22e6ff');
    grad.addColorStop(1, '#ff2fa8');
    g.strokeStyle = grad;
    g.lineWidth = 5 * d;
    g.shadowColor = frac > 0.6 ? '#ff2fa8' : '#22e6ff';
    g.shadowBlur = 14 * d;
    g.beginPath();
    g.arc(cx, cy, R + 4 * d, START, START + SWEEP * Math.max(0.001, frac));
    g.stroke();
    g.shadowBlur = 0;

    // needle
    const na = START + frac * SWEEP;
    g.strokeStyle = '#ff4fb8';
    g.lineWidth = 2.5 * d;
    g.beginPath();
    g.moveTo(cx + Math.cos(na) * 18 * d, cy + Math.sin(na) * 18 * d);
    g.lineTo(cx + Math.cos(na) * (R - 4 * d), cy + Math.sin(na) * (R - 4 * d));
    g.stroke();

    // digital readout
    g.fillStyle = '#fff';
    g.font = `800 ${40 * d}px "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(Math.round(this.shown)), cx, cy + 4 * d);
    g.font = `600 ${10 * d}px "Segoe UI", sans-serif`;
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.fillText('KM/H', cx, cy + 30 * d);

    // gear + drift
    g.font = `700 ${12 * d}px "Segoe UI", sans-serif`;
    g.fillStyle = '#22e6ff';
    g.fillText(gearLabel, cx + 34 * d, cy + 56 * d);
    g.fillStyle = drift ? '#ff2fa8' : 'rgba(255,255,255,0.25)';
    if (drift) {
      g.shadowColor = '#ff2fa8';
      g.shadowBlur = 10 * d;
    }
    g.fillText('DRIFT', cx - 22 * d, cy + 56 * d);
    g.shadowBlur = 0;

    // vehicle health along the bottom
    const hw = 70 * d;
    g.fillStyle = 'rgba(255,255,255,0.15)';
    g.fillRect(cx - hw / 2, cy + 70 * d, hw, 3 * d);
    g.fillStyle = health > 50 ? '#39ff88' : health > 20 ? '#ffb030' : '#ff3355';
    g.fillRect(cx - hw / 2, cy + 70 * d, (hw * Math.max(0, health)) / 100, 3 * d);
  }
}
