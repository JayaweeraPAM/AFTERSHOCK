// Spotify connection for the in-game radio, using Spotify's official Web Playback SDK.
// The game becomes a Spotify Connect device ("Aftershock"); the player's own Spotify plays through it,
// and the radio widget / keys (U play-pause, N next, B previous) control it.
//
// Requirements (Spotify's rules): a Spotify Premium account, and a Client ID from the player's own app at
// https://developer.spotify.com/dashboard with this page's address added as a Redirect URI.
// Spotify does not accept "localhost" redirects: open the game via http://127.0.0.1:<port>/ instead.
//
// Login is OAuth "authorization code + PKCE" (no client secret anywhere). Tokens stay in this browser's
// localStorage; nothing is sent anywhere except to Spotify's own accounts / API servers.

const LS = 'streetline.spotify';
const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state';
const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export class SpotifyLink {
  constructor({ getVolume, onActive } = {}) {
    this.getVolume = getVolume || (() => 0.5);
    this.onActive = onActive || (() => {}); // called with true when Spotify starts playing here
    this.listeners = new Set();
    this.state = JSON.parse(localStorage.getItem(LS) || '{}'); // { clientId, access, refresh, expires }
    this.clientId = this.state.clientId || import.meta.env.VITE_SPOTIFY_CLIENT_ID || '';
    this.status = 'off'; // off | connecting | ready | error
    this.error = '';
    this.track = null; // { title, artist, art }
    this.paused = true;
    this.player = null;
    this.deviceId = null;
  }

  get redirectUri() {
    return `${location.origin}${location.pathname}`;
  }

  get loggedIn() {
    return !!this.state.refresh;
  }

  // Spotify is the active music source while it's connected here and has a track loaded
  get active() {
    return this.status === 'ready' && !!this.track;
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  _notify() {
    for (const fn of this.listeners) fn();
  }

  _save() {
    this.state.clientId = this.clientId;
    localStorage.setItem(LS, JSON.stringify(this.state));
  }

  setClientId(id) {
    this.clientId = id.trim();
    this._save();
  }

  // ---- login (PKCE) ----
  async login() {
    if (!this.clientId) throw new Error('Enter your Spotify Client ID first.');
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const st = b64url(crypto.getRandomValues(new Uint8Array(12)));
    sessionStorage.setItem(`${LS}.pkce`, JSON.stringify({ verifier, st }));
    const q = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
      state: st,
    });
    location.assign(`https://accounts.spotify.com/authorize?${q}`);
  }

  // Call once at startup: finishes a login redirect (?code=...) and reconnects a saved session.
  async init() {
    const url = new URL(location.href);
    const code = url.searchParams.get('code');
    const st = url.searchParams.get('state');
    const err = url.searchParams.get('error');
    if (code || err) {
      // clean the address bar right away (the code is single-use)
      url.searchParams.delete('code');
      url.searchParams.delete('state');
      url.searchParams.delete('error');
      history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
    }
    if (err) {
      this._fail(`Spotify login was cancelled (${err}).`);
      return;
    }
    if (code) {
      const pk = JSON.parse(sessionStorage.getItem(`${LS}.pkce`) || 'null');
      sessionStorage.removeItem(`${LS}.pkce`);
      if (!pk || pk.st !== st) {
        this._fail('Spotify login failed (state mismatch). Try again.');
        return;
      }
      try {
        await this._token({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: pk.verifier });
      } catch (e) {
        this._fail(`Spotify login failed: ${e.message}`);
        return;
      }
    }
    if (this.loggedIn) this.connect();
  }

  async _token(params) {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, ...params }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error_description || j.error || res.status);
    this.state.access = j.access_token;
    if (j.refresh_token) this.state.refresh = j.refresh_token;
    this.state.expires = Date.now() + (j.expires_in - 60) * 1000;
    this._save();
    return j.access_token;
  }

  async accessToken() {
    if (this.state.access && Date.now() < this.state.expires) return this.state.access;
    if (!this.state.refresh) throw new Error('not logged in');
    return this._token({ grant_type: 'refresh_token', refresh_token: this.state.refresh });
  }

  async _api(method, path, body) {
    const res = await fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok && res.status !== 204) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error?.message || res.status);
    }
  }

  // ---- the Web Playback SDK device ----
  _loadSdk() {
    if (window.Spotify) return Promise.resolve();
    return (this._sdk ||= new Promise((resolve, reject) => {
      window.onSpotifyWebPlaybackSDKReady = resolve;
      const s = document.createElement('script');
      s.src = SDK_URL;
      s.onerror = () => reject(new Error('could not load the Spotify player'));
      document.head.appendChild(s);
    }));
  }

  async connect() {
    if (this.player) return;
    this.status = 'connecting';
    this.error = '';
    this._notify();
    try {
      await this._loadSdk();
    } catch (e) {
      this._fail(e.message);
      return;
    }
    const player = new window.Spotify.Player({
      name: 'Aftershock (game radio)',
      getOAuthToken: (cb) => this.accessToken().then(cb, () => this._fail('Spotify session expired: connect again.')),
      volume: this.getVolume(),
    });
    this.player = player;
    player.addListener('ready', ({ device_id }) => {
      this.deviceId = device_id;
      this.status = 'ready';
      this._notify();
      // move the user's playback here (resumes whatever they last played)
      this._api('PUT', '/me/player', { device_ids: [device_id], play: true }).catch(() => {});
    });
    player.addListener('not_ready', () => {
      this.status = 'connecting';
      this._notify();
    });
    player.addListener('player_state_changed', (s) => {
      if (!s) {
        this.track = null; // playback moved to another device
      } else {
        const t = s.track_window.current_track;
        this.track = t ? { title: t.name, artist: t.artists.map((a) => a.name).join(', '), art: t.album?.images?.[0]?.url } : null;
        this.paused = s.paused;
      }
      if (this.active && !this.paused) this.onActive(true);
      this._notify();
    });
    player.addListener('account_error', () => this._fail('Spotify Premium is required to play music inside the game.'));
    player.addListener('authentication_error', () => this._fail('Spotify login expired: connect again.'));
    player.addListener('initialization_error', ({ message }) => this._fail(`This browser can't run the Spotify player (${message}).`));
    player.addListener('playback_error', ({ message }) => console.warn('[spotify]', message));
    player.connect();
  }

  _fail(msg) {
    this.status = 'error';
    this.error = msg;
    console.warn('[spotify]', msg);
    this._notify();
  }

  disconnect() {
    this.player?.disconnect();
    this.player = null;
    this.deviceId = null;
    this.track = null;
    this.status = 'off';
    this.state = { clientId: this.clientId };
    this._save();
    this._notify();
  }

  // ---- controls ----
  toggle() {
    this.player?.togglePlay();
  }

  next() {
    this.player?.nextTrack();
  }

  prev() {
    this.player?.previousTrack();
  }

  pause() {
    if (this.active && !this.paused) this.player?.pause();
  }

  setVolume(v) {
    this.player?.setVolume(Math.max(0, Math.min(1, v)));
  }

  // play a playlist / album / track by its Spotify link or URI
  async playLink(link) {
    const m = /(playlist|album|track|artist)[/:]([A-Za-z0-9]+)/.exec(link || '');
    if (!m || !this.deviceId) throw new Error('Paste a Spotify playlist, album or track link.');
    const uri = `spotify:${m[1]}:${m[2]}`;
    await this._api('PUT', `/me/player/play?device_id=${this.deviceId}`, m[1] === 'track' ? { uris: [uri] } : { context_uri: uri });
  }
}
