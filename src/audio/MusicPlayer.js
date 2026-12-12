// Dynamic soundtrack ("radio").
//
// Library is data-driven: public/music/manifest.json lists every track with its category tags
// (see public/music/CREDITS.md for sources / licences). Files dropped in the project-root music/
// folder are added as "Your music" (personal, not redistributed).
//
// - two decks (HTMLAudioElement -> MediaElementSource -> loudness gain -> fade gain -> music bus),
//   so tracks always crossfade instead of hard-cutting; only ever two decks, so no runaway overlap
// - per-mood shuffle bags, never the same track twice in a row, auto-advance before the track ends
// - the idle deck preloads the next pick
// - gameplay moods (menu / explore / drive / fast / combat / chase) with hysteresis
// - slow per-track loudness normalisation (RMS measured live, remembered in localStorage)
// - purely local: nothing here touches the network layer

const personalFiles = import.meta.glob('../../music/*.{mp3,ogg,m4a,wav,flac,MP3,OGG,M4A,WAV}', {
  eager: true,
  query: '?url',
  import: 'default',
});

const BASE = import.meta.env.BASE_URL || '/';
const XFADE = 3.5; // seconds, track-to-track crossfade
const MOOD_XFADE = 2.5; // seconds, crossfade on a gameplay mood switch
const TARGET_RMS = 0.11; // loudness normalisation target
const LS_KEY = 'streetline.music';

const DEFAULT_MOODS = {
  menu: ['cinematic'],
  explore: ['ambient', 'hiphop', 'relaxing', 'personal'],
  drive: ['electronic', 'hiphop', 'synthwave', 'driving', 'personal'],
  fast: ['energetic', 'driving', 'electronic'],
  combat: ['action', 'suspense'],
  chase: ['chase', 'action'],
};
const MOOD_LABEL = { menu: 'Menu', explore: 'Exploring', drive: 'Driving', fast: 'High speed', combat: 'Combat', chase: 'Police chase' };
const MOOD_RANK = { menu: 0, explore: 1, drive: 2, fast: 3, combat: 4, chase: 5 };

const shuffled = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

class Deck {
  constructor(player) {
    this.player = player;
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.crossOrigin = 'anonymous';
    this.track = null;
    this.connected = false;
    this.rms = 0;
    this._buf = null;
    this.el.addEventListener('error', () => player._onDeckError(this));
    this.el.addEventListener('ended', () => player._onDeckEnded(this));
  }

  connect(audio) {
    if (this.connected) return;
    const ctx = audio.ctx;
    this.src = ctx.createMediaElementSource(this.el);
    this.norm = ctx.createGain();
    this.fade = ctx.createGain();
    this.fade.gain.value = 0;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this._buf = new Float32Array(this.analyser.fftSize);
    this.src.connect(this.norm).connect(this.fade).connect(audio.music);
    this.src.connect(this.analyser); // raw loudness, before normalisation
    this.connected = true;
  }

  load(track) {
    if (this.track === track && this.el.src) return;
    this.track = track;
    this.rms = 0;
    this.el.src = track.url;
    this.el.load();
  }

  measure() {
    if (!this.connected || this.el.paused) return 0;
    this.analyser.getFloatTimeDomainData(this._buf);
    let s = 0;
    for (let i = 0; i < this._buf.length; i++) s += this._buf[i] * this._buf[i];
    return Math.sqrt(s / this._buf.length);
  }
}

export class MusicPlayer {
  constructor(audio) {
    this.audio = audio;
    this.tracks = [];
    this.moods = { ...DEFAULT_MOODS };
    this.categoryNames = { personal: 'Your music' };
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    this.wantPlaying = saved.on ?? JSON.parse(localStorage.getItem('streetline.music.on') ?? 'true');
    this.shuffle = saved.shuffle ?? true;
    this.loudness = saved.loudness || {}; // track id -> measured RMS
    this.listeners = new Set();
    this.decks = [new Deck(this), new Deck(this)];
    this.active = 0; // index of the audible deck
    this.history = []; // played track ids (for prev)
    this.bags = {};
    this.bad = new Set();
    this.mood = 'menu';
    this._candidate = 'menu';
    this._candidateT = 0;
    this._lastSwitch = -1e9;
    this._clock = 0;
    this._measureT = 0;
    this._fading = false;
    this._started = false;
    this._lastCombat = -1e9;
    this._fastT = 0;
    this.loaded = this._loadManifest();
  }

  async _loadManifest() {
    try {
      const res = await fetch(`${BASE}music/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      const m = await res.json();
      this.startupId = m.startup;
      Object.assign(this.categoryNames, m.categories || {});
      if (m.moods) for (const k of Object.keys(m.moods)) this.moods[k] = m.moods[k];
      for (const t of m.tracks || []) {
        if (!t.file || !t.id) continue;
        this.tracks.push({
          id: t.id,
          title: t.title || t.id,
          artist: t.artist || 'Unknown',
          tags: t.tags || [],
          gain: t.gain ?? 1,
          license: t.license || '',
          url: `${BASE}music/${t.file}`,
        });
      }
    } catch (e) {
      console.warn('[music] manifest failed to load', e);
    }
    for (const [path, url] of Object.entries(personalFiles)) {
      const name = decodeURIComponent(path.split('/').pop()).replace(/\.[^.]+$/, '');
      const [artist, title] = name.includes(' - ') ? name.split(' - ', 2) : ['Your music', name];
      this.tracks.push({ id: `personal:${name}`, title, artist, tags: ['personal'], gain: 1, license: 'personal', url });
    }
    // drop formats this browser can't play
    const probe = document.createElement('audio');
    this.tracks = this.tracks.filter((t) => {
      const ext = t.url.split('?')[0].split('.').pop().toLowerCase();
      const mime = { mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac' }[ext];
      return !mime || probe.canPlayType(mime) !== '';
    });
    this.byId = new Map(this.tracks.map((t) => [t.id, t]));
    // preload the first pick so the first gesture starts instantly
    if (this.tracks.length) this.decks[this.active].load(this.byId.get(this.startupId) || this._pick(this.mood));
    this._notify();
    if (this._started) this.start();
  }

  // ---- public API (kept compatible with the old player) ----
  get hasTracks() {
    return this.tracks.length > 0;
  }
  get current() {
    return this.decks[this.active].track || (this.hasTracks ? { title: '…', artist: '', name: '…' } : null);
  }
  get playing() {
    return !this.decks[this.active].el.paused;
  }
  get moodLabel() {
    return MOOD_LABEL[this.mood] || this.mood;
  }
  get categoryLabel() {
    const t = this.decks[this.active].track;
    if (!t) return this.moodLabel;
    const want = this.moods[this.mood] || [];
    const tag = t.tags.find((x) => want.includes(x)) || t.tags[0];
    return this.categoryNames[tag] || tag;
  }
  onChange(fn) {
    this.listeners.add(fn);
  }
  _notify() {
    for (const fn of this.listeners) fn(this);
  }
  _save() {
    localStorage.setItem(LS_KEY, JSON.stringify({ on: this.wantPlaying, shuffle: this.shuffle, loudness: this.loudness }));
  }

  // first user gesture (autoplay unlock)
  start() {
    this._started = true;
    if (!this.hasTracks || !this.audio.ready) return;
    for (const d of this.decks) d.connect(this.audio);
    if (this.wantPlaying && !this.playing) this._playDeck(this.active, 1.5);
  }

  play() {
    if (!this.hasTracks) return;
    this.wantPlaying = true;
    this._save();
    this.start();
    if (!this.playing) this._playDeck(this.active, 0.8);
    this._notify();
  }

  pause() {
    this.wantPlaying = false;
    this._save();
    const ctx = this.audio.ctx;
    for (const d of this.decks) {
      if (!d.connected) {
        d.el.pause();
        continue;
      }
      const g = d.fade.gain;
      g.cancelScheduledValues(ctx.currentTime);
      g.setValueAtTime(g.value, ctx.currentTime);
      g.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
      setTimeout(() => !this.wantPlaying && d.el.pause(), 450);
    }
    this._fading = false;
    setTimeout(() => this._notify(), 460);
  }

  toggle() {
    if (this.wantPlaying && this.playing) this.pause();
    else this.play();
  }

  next() {
    if (!this.hasTracks) return;
    this._crossfadeTo(this._pick(this.mood), 1.5);
  }

  prev() {
    const d = this.decks[this.active];
    if (d.el.currentTime > 3 || this.history.length < 2) {
      d.el.currentTime = 0;
      this._notify();
      return;
    }
    this.history.pop(); // current
    const t = this.byId.get(this.history.pop());
    if (t) this._crossfadeTo(t, 1.5);
  }

  setShuffle(on) {
    this.shuffle = !!on;
    this.bags = {};
    this._save();
    this._notify();
  }

  // lower the music while paused / on the WASTED screen
  duck(on) {
    if (!this.audio.ready) return;
    const t = this.audio.ctx.currentTime;
    const v = this.audio.volumes.muted ? 0 : this.audio.volumes.music * (on ? 0.35 : 1);
    this.audio.music.gain.setTargetAtTime(v, t, 0.3);
  }

  // ---- selection ----
  _pool(mood) {
    const cats = this.moods[mood] || [];
    let pool = this.tracks.filter((t) => !this.bad.has(t.id) && t.tags.some((x) => cats.includes(x)));
    if (!pool.length) pool = this.tracks.filter((t) => !this.bad.has(t.id));
    return pool;
  }

  _pick(mood) {
    const pool = this._pool(mood);
    if (!pool.length) return null;
    const last = this.decks[this.active].track?.id ?? this.history[this.history.length - 1];
    const ids = pool.map((t) => t.id);
    let bag = this.bags[mood];
    bag = bag ? bag.filter((id) => ids.includes(id)) : [];
    if (!bag.length) {
      bag = this.shuffle ? shuffled(ids) : ids.slice();
      if (!this.shuffle && last) {
        // sequential: continue after the current track
        const i = ids.indexOf(last);
        if (i >= 0) bag = ids.slice(i + 1).concat(ids.slice(0, i + 1));
      }
    }
    // never the same track twice in a row
    if (bag[0] === last && bag.length > 1) bag.push(bag.shift());
    const id = bag.shift();
    this.bags[mood] = bag;
    return this.byId.get(id);
  }

  // ---- playback ----
  _normGain(track) {
    const rms = this.loudness[track.id];
    const g = rms ? TARGET_RMS / rms : 1;
    return Math.min(1.8, Math.max(0.45, g)) * (track.gain ?? 1);
  }

  _playDeck(i, fadeIn) {
    const d = this.decks[i];
    if (!d.track) d.load(this._pick(this.mood));
    if (!d.track) return;
    const ctx = this.audio.ctx;
    if (d.connected) {
      const now = ctx.currentTime;
      d.norm.gain.setValueAtTime(this._normGain(d.track), now);
      d.fade.gain.cancelScheduledValues(now);
      d.fade.gain.setValueAtTime(d.fade.gain.value, now);
      d.fade.gain.linearRampToValueAtTime(1, now + fadeIn);
    }
    if (this.history[this.history.length - 1] !== d.track.id) this.history.push(d.track.id);
    if (this.history.length > 50) this.history.shift();
    d.el.play().then(
      () => {
        this._preloadNext();
        this._notify();
      },
      (e) => {
        if (e?.name !== 'AbortError') console.warn('[music] play failed', d.track?.id, e?.name);
      },
    );
    this._notify();
  }

  _preloadNext() {
    const idle = this.decks[1 - this.active];
    if (this._fading) return;
    const t = this._pick(this.mood);
    if (t) {
      // put it back at the front of the bag so it is the real next pick
      this.bags[this.mood]?.unshift(t.id);
      idle.load(t);
    }
  }

  _crossfadeTo(track, seconds = XFADE) {
    if (!track) return;
    if (!this.audio.ready || !this.decks[0].connected) {
      // not unlocked yet: just queue it on the active deck
      this.decks[this.active].load(track);
      this._notify();
      return;
    }
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    const out = this.decks[this.active];
    const inIdx = 1 - this.active;
    const inc = this.decks[inIdx];
    // if a previous fade is still running, cut the quiet deck first so only two ever play
    inc.fade.gain.cancelScheduledValues(now);
    inc.fade.gain.setValueAtTime(0, now);
    inc.el.pause();
    if (this.bags[this.mood]?.[0] === track.id) this.bags[this.mood].shift();
    inc.load(track);
    try {
      inc.el.currentTime = 0;
    } catch {}
    // fade the old deck out
    out.fade.gain.cancelScheduledValues(now);
    out.fade.gain.setValueAtTime(out.fade.gain.value, now);
    out.fade.gain.linearRampToValueAtTime(0, now + seconds);
    const outEl = out.el;
    clearTimeout(this._stopTimer);
    this._fading = true;
    this._stopTimer = setTimeout(() => {
      if (this.decks[this.active] !== out) outEl.pause();
      this._fading = false;
      this._preloadNext();
    }, seconds * 1000 + 100);
    this.active = inIdx;
    if (this.wantPlaying) this._playDeck(inIdx, seconds);
    else this._notify();
  }

  _onDeckError(deck) {
    if (!deck.track) return;
    console.warn('[music] could not load', deck.track.url);
    this.bad.add(deck.track.id);
    const wasActive = deck === this.decks[this.active];
    deck.track = null;
    if (wasActive && this.wantPlaying) this._crossfadeTo(this._pick(this.mood), 0.5);
  }

  _onDeckEnded(deck) {
    if (deck === this.decks[this.active] && this.wantPlaying) this._crossfadeTo(this._pick(this.mood), 0.5);
  }

  // ---- gameplay context ----
  // ctx: { menu, inCar, speed (m/s), wanted (0-5), combat (bool, recent shooting/damage) }
  _desiredMood(s, dt) {
    if (s.menu) return 'menu';
    if (s.wanted >= 2) return 'chase';
    if (s.combat) this._lastCombat = this._clock;
    if (this._clock - this._lastCombat < 12 || s.wanted === 1) return 'combat';
    if (s.inCar) {
      this._fastT = s.speed > 30 ? Math.min(this._fastT + dt, 10) : Math.max(this._fastT - dt, 0);
      if (this._fastT > 3 || (this.mood === 'fast' && this._fastT > 0)) return 'fast';
      return 'drive';
    }
    this._fastT = 0;
    return 'explore';
  }

  update(dt, state) {
    this._clock += dt;
    if (!this.hasTracks) return;
    const want = this._desiredMood(state, dt);
    if (want !== this._candidate) {
      this._candidate = want;
      this._candidateT = 0;
    }
    this._candidateT += dt;
    if (want !== this.mood) {
      const up = MOOD_RANK[want] > MOOD_RANK[this.mood];
      const hold = want === 'menu' || this.mood === 'menu' ? 0.3 : up ? (want === 'chase' || want === 'combat' ? 0.8 : 3) : 8;
      const minGap = up ? 0 : 15; // don't drop back to calm music right after a switch
      if (this._candidateT >= hold && this._clock - this._lastSwitch >= minGap) this._setMood(want);
    }

    const d = this.decks[this.active];
    if (!d.connected || !this.wantPlaying) return;
    // auto-advance: start the crossfade before the end
    const dur = d.el.duration;
    if (!this._fading && isFinite(dur) && dur > XFADE * 2 && dur - d.el.currentTime < XFADE) {
      this._crossfadeTo(this._pick(this.mood), XFADE);
    }
    // loudness normalisation (slow; ignore near-silence)
    this._measureT += dt;
    if (this._measureT > 0.5 && d.track) {
      this._measureT = 0;
      const rms = d.measure();
      if (rms > 0.01) {
        const id = d.track.id;
        const prev = this.loudness[id];
        this.loudness[id] = prev ? prev * 0.97 + rms * 0.03 : rms;
        if (!this._fading) d.norm.gain.setTargetAtTime(this._normGain(d.track), this.audio.ctx.currentTime, 2);
        if (Math.random() < 0.05) this._save();
      }
    }
  }

  _setMood(mood) {
    const prev = this.mood;
    this.mood = mood;
    this._lastSwitch = this._clock;
    this._notify();
    const cur = this.decks[this.active].track;
    const cats = this.moods[mood] || [];
    // keep the current song if it already fits the new mood (no needless interruption)
    // the startup song always plays to the end, whatever the mood
    if (cur && (cur.id === this.startupId || cur.tags.some((x) => cats.includes(x)))) {
      this._preloadNext();
      return;
    }
    console.info(`[music] mood ${prev} -> ${mood}`);
    this._crossfadeTo(this._pick(mood), MOOD_XFADE);
  }
}
