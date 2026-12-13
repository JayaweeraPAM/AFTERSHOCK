// Hero HUD: name + title, energy bar (Voltline's flight), ability list with cooldown fill, help line.
export class HeroHud {
  constructor() {
    const el = document.createElement('div');
    el.id = 'hero-hud';
    el.innerHTML = `
      <div class="hh-name"></div>
      <div class="hh-energy"><div class="hh-energy-fill"></div></div>
      <div class="hh-abilities"></div>
      <div class="hh-help"></div>`;
    el.style.display = 'none';
    document.body.appendChild(el);
    const style = document.createElement('style');
    style.textContent = `
      #hero-hud { position: fixed; right: calc(24px * var(--hud-s, 1)); bottom: calc(272px * var(--hud-s, 1)); width: 250px; font: 600 12px/1.25 system-ui, sans-serif;
        color: #eef6ff; text-shadow: 0 1px 2px #000a; pointer-events: none; z-index: 6; }
      #hero-hud .hh-name { font-size: 18px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; }
      #hero-hud .hh-name small { display: block; font-size: 11px; opacity: .75; letter-spacing: .12em; }
      #hero-hud .hh-energy { height: 6px; margin: 6px 0 8px; background: #0008; border-radius: 3px; overflow: hidden; }
      #hero-hud .hh-energy-fill { height: 100%; width: 100%; border-radius: 3px; }
      #hero-hud .hh-abilities { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
      #hero-hud .hh-ab { position: relative; padding: 4px 6px; background: #0007; border-radius: 6px; overflow: hidden; }
      #hero-hud .hh-ab b { display: inline-block; min-width: 30px; margin-right: 4px; padding: 0 4px; border-radius: 3px;
        background: #fff2; font-size: 10px; text-align: center; }
      #hero-hud .hh-cd { position: absolute; inset: 0; background: #000a; transform-origin: left; }
      #hero-hud .hh-help { margin-top: 6px; font-size: 10.5px; font-weight: 500; opacity: .7; }
      @media (max-width: 520px) { #hero-hud { display: none !important; } }`;
    document.head.appendChild(style);
    this.el = el;
    this.name = el.querySelector('.hh-name');
    this.energyEl = el.querySelector('.hh-energy');
    this.fill = el.querySelector('.hh-energy-fill');
    this.abs = el.querySelector('.hh-abilities');
    this.help = el.querySelector('.hh-help');
    this._key = '';
    this._t = 0;
  }

  update(hero, game) {
    const show = !!hero && !game.paused && !game.player?.vehicle; // (above the radio: shares the spot with the speedometer)
    this.el.style.display = show ? 'block' : 'none';
    if (!show) return;
    const d = hero.def;
    const key = d.id;
    if (key !== this._key) {
      this._key = key;
      this.name.innerHTML = `${d.name}<small>${d.title}</small>`;
      this.name.style.color = d.color;
      this.fill.style.background = d.color;
      this.help.textContent = d.help;
    }
    this.energyEl.style.display = d.kind === 'storm' ? 'block' : 'none';
    this.fill.style.width = `${Math.round(hero.energy * 100)}%`;
    // abilities (rebuilt at 10 Hz)
    this._t -= 1;
    if (this._t > 0) return;
    this._t = 6;
    this.abs.innerHTML = hero.power
      .abilities()
      .map((a) => `<div class="hh-ab"><b>${a.key}</b>${a.label}<div class="hh-cd" style="transform:scaleX(${a.cd.toFixed(2)})"></div></div>`)
      .join('');
  }
}
