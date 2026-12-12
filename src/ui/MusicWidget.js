// Small "now playing" radio widget (top-left): category, track, artist, prev / play-pause / next,
// shuffle, volume.
// Keyboard: M play/pause, N next, B previous, J shuffle. Clickable when the mouse isn't captured (or in menus).
export class MusicWidget {
  constructor(parent, music, audio) {
    this.music = music;
    this.audio = audio;
    const el = document.createElement('div');
    el.id = 'music-widget';
    el.innerHTML = `
      <div class="mw-eq"><i></i><i></i><i></i></div>
      <div class="mw-info"><div class="mw-label">RADIO</div><div class="mw-title">No music</div><div class="mw-artist"></div></div>
      <button data-a="prev" title="Previous (B)">⏮</button>
      <button data-a="toggle" title="Play / pause (M)">⏵</button>
      <button data-a="next" title="Next (N)">⏭</button>
      <button data-a="shuffle" title="Shuffle (J)">🔀</button>
      <input type="range" min="0" max="100" title="Music volume" />`;
    parent.appendChild(el);
    this.el = el;
    el.querySelector('[data-a=prev]').onclick = () => music.prev();
    el.querySelector('[data-a=toggle]').onclick = () => {
      audio.unlock();
      music.toggle();
    };
    el.querySelector('[data-a=next]').onclick = () => music.next();
    el.querySelector('[data-a=shuffle]').onclick = () => music.setShuffle(!music.shuffle);
    const vol = el.querySelector('input');
    vol.value = Math.round(audio.volumes.music * 100);
    vol.oninput = () => audio.setVolume('music', vol.value / 100);
    this.vol = vol;
    for (const b of el.querySelectorAll('button, input')) b.addEventListener('mousedown', (e) => e.stopPropagation());
    music.onChange(() => this.refresh());
    this.refresh();
  }

  refresh() {
    const m = this.music;
    this.el.classList.toggle('playing', m.playing);
    this.el.classList.toggle('empty', !m.hasTracks);
    const t = m.current;
    this.el.querySelector('.mw-title').textContent = m.hasTracks ? t.title : 'No music found (public/music/manifest.json)';
    this.el.querySelector('.mw-artist').textContent = m.hasTracks ? t.artist : '';
    this.el.querySelector('.mw-info').title = t?.license && t.license !== 'personal' ? `"${t.title}" ${t.artist} (incompetech.com), licensed under ${t.license}` : '';
    this.el.querySelector('.mw-label').textContent = `RADIO · ${m.categoryLabel.toUpperCase()}`;
    this.el.querySelector('.mw-label').title = `Mood: ${m.moodLabel}`;
    const sh = this.el.querySelector('[data-a=shuffle]');
    sh.classList.toggle('on', m.shuffle);
    sh.title = `Shuffle ${m.shuffle ? 'on' : 'off'} (J)`;
    this.el.querySelector('[data-a=toggle]').textContent = m.playing ? '⏸' : '⏵';
    this.vol.value = Math.round(this.audio.volumes.music * 100);
  }

  handleKeys(input) {
    if (input.wasPressed('KeyM')) {
      this.audio.unlock();
      this.music.toggle();
    }
    if (input.wasPressed('KeyN')) this.music.next();
    if (input.wasPressed('KeyB')) this.music.prev();
    if (input.wasPressed('KeyJ')) this.music.setShuffle(!this.music.shuffle);
  }
}
