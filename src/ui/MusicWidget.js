// Radio — premium round player (bottom-right; centred and full-size on the pause screen).
// Designed at --size 320px and scaled as one piece (corner = same footprint as the minimap).
//
// Layout (strict hierarchy):
//   outer 6px progress ring (gold -> amber, glow, knob at the head)  ·  14px gap  ·  glass face
//   top: shuffle / station (ghost, +-35deg)  ·  centre: eq + station label, big title, artist
//   (a faint vinyl rotates behind the text)  ·  prev / next glass buttons either side
//   volume (icon + slim gold track)  ·  hero play / pause
// Click / drag the face = DJ scratch. Keys: U play/pause, N next, B previous, J shuffle, O station.
//
// Hooks (unchanged): radio.setTrack({ station, title, artist, art }), setPlaying(bool), setProgress(0..1),
//   setVolume(0..1); callbacks onPrev / onNext / onToggle / onShuffle / onStation / onVolume(v).
const SIZE = 320;
const CX = SIZE / 2;
const RING_R = 156; // ring centreline: 160 - 6/2 - 1
const AUTO_COLLAPSE = 3000;

const ICON = {
  prev: '<svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M17 4l4 4-4 4V9h-2.6l-2.2 2.6-1.3-1.5L13.4 7H17zM3 7h4.6l7.6 9H17v-3l4 4-4 4v-3h-2.6L6.7 9H3zm0 8h3.7l1.9-2.2 1.3 1.5L7.6 17H3z"/></svg>',
  station: '<svg viewBox="0 0 24 24"><path d="M4 9h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm4 2.5A2.5 2.5 0 1 0 8 16.5 2.5 2.5 0 0 0 8 11.5zM14 12v1.5h4V12zm0 3v1.5h4V15zM15.6 3.2l.8 1.4L7.9 9H5.6z"/></svg>',
  vol: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zm12.5-1.2a5 5 0 0 1 0 8.4l-1-1.6a3 3 0 0 0 0-5.2z"/></svg>',
};

export class MusicWidget {
  constructor(parent, music, audio, spotify = null) {
    this.music = music;
    this.spotify = spotify;
    this.audio = audio;
    const el = document.createElement('div');
    el.id = 'radio-x';
    el.innerHTML = `
      <svg class="rx-ring" viewBox="0 0 ${SIZE} ${SIZE}">
        <defs>
          <linearGradient id="rx-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFB020"/><stop offset="1" stop-color="#FF8A00"/></linearGradient>
        </defs>
        <circle class="rx-track" cx="${CX}" cy="${CX}" r="${RING_R}"/>
        <circle class="rx-prog" cx="${CX}" cy="${CX}" r="${RING_R}" pathLength="100" transform="rotate(-90 ${CX} ${CX})"/>
        <circle class="rx-knob" cx="${CX}" cy="${CX - RING_R}" r="5"/>
      </svg>
      <div class="rx-face">
        <div class="rx-vinyl"></div>
        <div class="rx-text mw-info">
          <div class="rx-station"><span class="rx-eq"><i></i><i></i><i></i></span><div class="rx-mq rx-label"><span>RADIO</span></div></div>
          <div class="rx-mq rx-title"><span>No music</span></div>
          <div class="rx-artist"></div>
        </div>
        <div class="rx-vol">${ICON.vol}<input type="range" min="0" max="100" aria-label="Music volume" /></div>
      </div>
      <button class="rx-btn rx-ghost" data-a="shuffle" title="Shuffle (J)">${ICON.shuffle}<i class="rx-dot"></i></button>
      <button class="rx-btn rx-ghost" data-a="station" title="Change station (O)">${ICON.station}<i class="rx-dot"></i></button>
      <button class="rx-btn rx-glass" data-a="prev" title="Previous (B)">${ICON.prev}</button>
      <button class="rx-btn rx-glass" data-a="next" title="Next (N)">${ICON.next}</button>
      <button class="rx-btn rx-play" data-a="toggle" title="Play / pause (U)">${ICON.play}</button>`;
    parent.appendChild(el);
    this.el = el;
    this.$ = (s) => el.querySelector(s);
    this.ring = this.$('.rx-prog');
    this.knob = this.$('.rx-knob');
    this.vol = this.$('.rx-vol input');

    // default wiring: the built-in radio, or Spotify while it's the active source
    this.onPrev = () => this.src.prev();
    this.onNext = () => this.src.next();
    this.onToggle = () => {
      audio.unlock();
      this.src.toggle();
    };
    this.onShuffle = () => music.setShuffle(!music.shuffle);
    this.onStation = () => {
      audio.unlock();
      const label = music.cycleStation(1);
      this.toast?.(`📻 Station: ${label}`);
    };
    this.onVolume = (v) => audio.setVolume('music', v);

    this.$('[data-a=prev]').onclick = () => this.onPrev();
    this.$('[data-a=next]').onclick = () => this.onNext();
    this.$('[data-a=toggle]').onclick = () => this.onToggle();
    this.$('[data-a=shuffle]').onclick = () => this.onShuffle();
    this.$('[data-a=station]').onclick = () => this.onStation();
    this.vol.oninput = () => {
      this._paintVol();
      this.onVolume(this.vol.value / 100);
    };
    for (const b of el.querySelectorAll('button, input')) b.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('mouseenter', () => {
      this._hover = true;
      this._setOpen(true);
    });
    el.addEventListener('mouseleave', () => {
      this._hover = false;
      if (!this._peek) this._setOpen(false);
    });

    // DJ scratch: click (or click-drag) the face -> the record jerks back and forth with a scratch sound
    const face = this.$('.rx-face');
    let held = null;
    face.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input')) return;
      e.stopPropagation();
      audio.unlock();
      held = { x: e.clientX, y: e.clientY, t: 0 };
      face.setPointerCapture?.(e.pointerId);
      this.scratch(1);
    });
    face.addEventListener('pointermove', (e) => {
      if (!held) return;
      const d = Math.hypot(e.clientX - held.x, e.clientY - held.y);
      const now = performance.now();
      if (d > 12 && now - held.t > 110) {
        held = { x: e.clientX, y: e.clientY, t: now };
        this.scratch(Math.min(1.6, 0.6 + d / 40));
      }
    });
    const up = () => (held = null);
    face.addEventListener('pointerup', up);
    face.addEventListener('pointercancel', up);

    music.onChange(() => this.refresh());
    spotify?.onChange(() => this.refresh());
    this.setVolume(audio.volumes.music);
    this.refresh();
    window.addEventListener('resize', () => this._fitText());
  }

  // ---- hooks ----
  setTrack({ station = 'RADIO', title = '', artist = '' } = {}) {
    const key = `${station}|${title}|${artist}`;
    const titleEl = this.$('.rx-title span');
    const artistEl = this.$('.rx-artist');
    if (titleEl.textContent !== title || artistEl.textContent !== artist) {
      const t = this.$('.rx-text');
      t.classList.remove('swap');
      void t.offsetWidth;
      t.classList.add('swap'); // 200ms crossfade
    }
    this.$('.rx-label span').textContent = station;
    titleEl.textContent = title;
    artistEl.textContent = artist;
    this._fitText();
    if (this._key && key !== this._key) this._peekOpen();
    this._key = key;
  }

  setPlaying(on) {
    this.el.classList.toggle('playing', !!on);
    this.$('[data-a=toggle]').innerHTML = on ? ICON.pause : ICON.play;
  }

  setProgress(p) {
    p = Math.max(0, Math.min(1, p || 0));
    const v = (100 - p * 100).toFixed(1);
    if (v === this._prog) return;
    this._prog = v;
    this.ring.style.strokeDashoffset = v;
    const a = p * Math.PI * 2 - Math.PI / 2;
    this.knob.setAttribute('cx', (CX + Math.cos(a) * RING_R).toFixed(1));
    this.knob.setAttribute('cy', (CX + Math.sin(a) * RING_R).toFixed(1));
  }

  setVolume(v) {
    this.vol.value = Math.round(Math.max(0, Math.min(1, v)) * 100);
    this._paintVol();
  }

  // ---- internals ----
  _paintVol() {
    this.vol.style.setProperty('--v', `${this.vol.value}%`);
  }

  _setOpen(on) {
    this.el.classList.toggle('open', on);
  }

  _peekOpen() {
    // not while driving / hero powers: the speedometer / hero panel own that corner
    if (document.getElementById('hud-vehicle')?.style.display === 'block' || document.getElementById('hero-hud')?.style.display === 'block') return;
    this._setOpen(true);
    clearTimeout(this._peek);
    this._peek = setTimeout(() => {
      this._peek = null;
      if (!this._hover) this._setOpen(false);
    }, AUTO_COLLAPSE);
  }

  // station + title scroll (marquee) only when wider than their box; start at the first letter
  _fitText() {
    requestAnimationFrame(() => {
      for (const box of this.el.querySelectorAll('.rx-mq')) {
        const span = box.firstElementChild;
        const over = span.scrollWidth - box.clientWidth;
        box.classList.toggle('scroll', over > 1);
        span.style.setProperty('--mq', `${-Math.max(0, over + 10)}px`);
        span.style.setProperty('--mqt', `${Math.max(5, (over + 10) / 18 + 3)}s`);
      }
    });
  }

  // visual wobble of the vinyl + a synthesized scratch (band-passed noise swept back and forth)
  scratch(strength = 1) {
    const v = this.$('.rx-vinyl');
    v.classList.remove('scratching');
    void v.offsetWidth;
    v.classList.add('scratching');
    clearTimeout(this._scratchT);
    this._scratchT = setTimeout(() => v.classList.remove('scratching'), 460);
    const a = this.audio;
    const ctx = a.ctx;
    if (!ctx || !a.sfx) return;
    const t = ctx.currentTime;
    if (!this._noise) {
      const len = ctx.sampleRate * 0.6;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      this._noise = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for (const [o, dur, f0, f1] of [[0, 0.11, 700, 2600], [0.13, 0.11, 2400, 500]]) {
      bp.frequency.setValueAtTime(f0, t + o);
      bp.frequency.exponentialRampToValueAtTime(f1, t + o + dur);
      g.gain.setValueAtTime(0.0001, t + o);
      g.gain.linearRampToValueAtTime(0.55 * strength, t + o + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + o + dur);
    }
    src.connect(bp).connect(g).connect(a.sfx);
    src.start(t);
    src.stop(t + 0.3);
    const m = a.music?.gain;
    if (m) {
      const v0 = m.value;
      m.cancelScheduledValues(t);
      m.setValueAtTime(v0, t);
      m.linearRampToValueAtTime(v0 * 0.25, t + 0.03);
      m.linearRampToValueAtTime(v0, t + 0.32);
    }
  }

  // the source the controls drive: Spotify while it's connected and has a track, else the built-in radio
  get src() {
    return this.spotify?.active ? this.spotify : this.music;
  }

  refresh() {
    const sp = this.spotify;
    const m = this.music;
    if (sp?.active) {
      this.el.classList.remove('empty');
      this.setTrack({ station: 'SPOTIFY', title: sp.track.title, artist: sp.track.artist });
      this.setPlaying(!sp.paused);
    } else {
      this.el.classList.toggle('empty', !m.hasTracks);
      const t = m.current;
      this.setTrack({ station: `RADIO · ${m.categoryLabel.toUpperCase()}`, title: m.hasTracks ? t.title : 'No music found', artist: m.hasTracks ? t.artist : '' });
      this.$('.rx-text').title = t?.license && t.license !== 'personal' ? `"${t.title}" ${t.artist} (incompetech.com), licensed under ${t.license}` : '';
      this.setPlaying(m.playing);
    }
    // active states: shuffle on / a station locked -> gold icon + dot
    const sh = this.$('[data-a=shuffle]');
    sh.classList.toggle('on', !!m.shuffle);
    sh.title = `Shuffle ${m.shuffle ? 'on' : 'off'} (J)`;
    const st = this.$('[data-a=station]');
    st.classList.toggle('on', !!m.station);
    st.title = `Station: ${m.stationLabel} (O to change)`;
    this.setVolume(this.audio.volumes.music);
  }

  // per frame: song progress (built-in radio; Spotify doesn't stream its position)
  tick() {
    const m = this.music;
    const d = !this.spotify?.active && m.decks?.[m.active]?.el;
    this.setProgress(d && isFinite(d.duration) && d.duration > 0 ? d.currentTime / d.duration : 0);
  }

  handleKeys(input) {
    this.tick();
    if (input.wasPressed('KeyU')) this.onToggle();
    if (input.wasPressed('KeyN')) this.onNext();
    if (input.wasPressed('KeyB')) this.onPrev();
    if (input.wasPressed('KeyJ')) this.onShuffle();
    if (input.wasPressed('KeyO')) this.onStation();
  }
}
