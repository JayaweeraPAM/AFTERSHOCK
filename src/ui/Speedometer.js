// Speedometer (bottom-right while driving). Canvas = static dial + amber progress arc (redrawn only when
// the shown speed changes); the needle is a DOM element rotated with transform; DRIFT / drive-mode / health
// are small chips under the gauge. Size follows the HUD scale (--hud-s).
const MAX = 240;
const RED = 200; // redline zone starts here (km/h)
const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
const ACCENT = '#FFB52E';
const FONT = 'Rajdhani, Inter, "Segoe UI", system-ui, sans-serif';
const GEARS = [0, 22, 45, 72, 105, 145]; // km/h where each gear starts (1..6)

export class Speedometer {
  constructor(parent) {
    parent.innerHTML = `
      <div class="spd-gauge"><canvas id="speedo"></canvas><div class="spd-needle"></div></div>
      <div class="spd-chips"><span class="spd-chip spd-drift">DRIFT</span><span class="spd-chip spd-mode">D</span><span class="spd-chip spd-hp"><i></i></span></div>`;
    this.wrap = parent.querySelector('.spd-gauge');
    this.canvas = parent.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.needle = parent.querySelector('.spd-needle');
    this.driftEl = parent.querySelector('.spd-drift');
    this.modeEl = parent.querySelector('.spd-mode');
    this.hpEl = parent.querySelector('.spd-hp i');
    this.shown = 0;
    this._key = '';
    this._chips = '';
    this._size = 0;
  }

  _fit() {
    const size = this.wrap.clientWidth;
    if (!size || size === this._size) return false;
    this._size = size;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.canvas.height = Math.round(size * this.dpr);
    return true;
  }

  draw(kmh, { drift = false, health = 100, gearLabel = 'D' } = {}) {
    this.shown += (kmh - this.shown) * 0.25;
    const v = Math.round(this.shown);
    const gear = gearLabel === 'D' ? String(GEARS.filter((g) => v >= g).length || 1) : gearLabel;
    const resized = this._fit();

    // chips + needle (DOM, diffed)
    const chips = `${drift}|${gearLabel}|${Math.round(health / 5)}`;
    if (chips !== this._chips) {
      this._chips = chips;
      this.driftEl.classList.toggle('on', drift);
      this.modeEl.textContent = gearLabel === 'D' ? 'DRIVE' : gearLabel === 'R' ? 'REVERSE' : 'NEUTRAL';
      this.hpEl.style.transform = `scaleX(${Math.max(0, Math.min(1, health / 100)).toFixed(2)})`;
      this.hpEl.className = health > 50 ? '' : health > 20 ? 'mid' : 'low';
    }
    const frac = Math.min(1, this.shown / MAX);
    this.needle.style.transform = `rotate(${((START + frac * SWEEP) * 180) / Math.PI}deg)`;

    const key = `${v}|${gear}`;
    if (key === this._key && !resized) return;
    this._key = key;
    const g = this.ctx;
    const W = this.canvas.width;
    const u = W / 190; // design units (dial designed at 190 px)
    const cx = W / 2;
    const cy = W / 2;
    const R = 78 * u;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, W);

    // dark glass disc
    g.fillStyle = 'rgba(10, 10, 14, 0.6)';
    g.beginPath();
    g.arc(cx, cy, R + 12 * u, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.lineWidth = 1 * u;
    g.stroke();

    // track + redline zone
    g.lineCap = 'butt';
    g.lineWidth = 5 * u;
    g.strokeStyle = 'rgba(255,255,255,0.1)';
    g.beginPath();
    g.arc(cx, cy, R + 4 * u, START, START + SWEEP);
    g.stroke();
    g.strokeStyle = 'rgba(255,70,60,0.75)';
    g.beginPath();
    g.arc(cx, cy, R + 4 * u, START + (RED / MAX) * SWEEP, START + SWEEP);
    g.stroke();
    // progress arc (accent, red past the redline)
    g.strokeStyle = this.shown >= RED ? '#ff463c' : ACCENT;
    g.beginPath();
    g.arc(cx, cy, R + 4 * u, START, START + SWEEP * Math.max(0.002, frac));
    g.stroke();

    // ticks + labels
    g.lineCap = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let s = 0; s <= MAX; s += 20) {
      const a = START + (s / MAX) * SWEEP;
      const major = s % 40 === 0;
      const r1 = R - (major ? 11 : 6) * u;
      g.strokeStyle = s >= RED ? 'rgba(255,90,80,0.9)' : major ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.35)';
      g.lineWidth = (major ? 2 : 1.2) * u;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      g.stroke();
      if (major) {
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.font = `600 ${Math.max(12 * this.dpr, 12 * u)}px ${FONT}`;
        const rl = R - 22 * u;
        g.fillText(String(s), cx + Math.cos(a) * rl, cy + Math.sin(a) * rl);
      }
    }

    // gear: larger number inside the arc (top)
    g.fillStyle = ACCENT;
    g.font = `700 ${22 * u}px ${FONT}`;
    g.fillText(gear, cx, cy - 30 * u);
    // speed: big centre number, KM/H under it
    g.fillStyle = '#fff';
    g.font = `700 ${44 * u}px ${FONT}`;
    g.fillText(String(v), cx, cy + 6 * u);
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.font = `600 ${Math.max(12 * this.dpr, 12 * u)}px ${FONT}`;
    g.fillText('KM/H', cx, cy + 34 * u);
  }
}
