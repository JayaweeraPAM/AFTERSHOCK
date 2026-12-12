import './controller.css';
import { realtimeBase, formatCode } from '../net/realtime.js';

// Aftershock phone controller.
// Connects to the game through the dev/preview server's WebSocket relay (/ctrl) using a 4-digit code.
// Car mode: tilt the phone like a steering wheel (or drag the wheel), GAS / BRAKE pedals, handbrake.
// On foot: virtual joystick, drag-to-look, fire / aim / jump / sprint / enter / reload / weapon.
// Tank: left stick drives (tracks), right-side drag traverses the turret (camera), vertical slider
// sets gun elevation, big FIRE button with reload ring, ZOOM (gunner's sight), sensitivity settings.

const MAX_TILT = 45; // degrees of phone rotation for full lock
const DEADZONE = 2.5;

const root = document.getElementById('pad');
root.innerHTML = `
  <div class="top">
    <span class="pill bad" id="status">OFFLINE</span>
    <span class="pill" id="code">----</span>
    <span class="spacer"></span>
    <span class="speed" id="speed"></span>
    <button class="tbtn" id="center">CENTER</button>
    <button class="tbtn on" id="tilt">TILT</button>
    <button class="tbtn" id="full">⛶</button>
    <button class="tbtn exit-app" id="exitApp">EXIT</button>
  </div>
  <div id="car">
    <div class="btn brake" data-hold="brake"><span class="ico">▼</span>BRAKE</div>
    <div class="btn hb" data-hold="Space"><span class="ico">Ⓗ</span>HANDBRAKE</div>
    <div class="btn exit" data-press="KeyF"><span class="ico">⇱</span>EXIT</div>
    <div class="wheel-wrap">
      <svg class="wheel" id="wheel" viewBox="-100 -100 200 200">
        <defs>
          <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#d9dde6"/><stop offset="1" stop-color="#8a8f9c"/>
          </linearGradient>
        </defs>
        <circle r="84" fill="none" stroke="url(#rim)" stroke-width="14"/>
        <path d="M -70 -44 A 84 84 0 0 1 -30 -78" stroke="#ffb030" stroke-width="15" fill="none" stroke-linecap="round"/>
        <path d="M 70 -44 A 84 84 0 0 0 30 -78" stroke="#ffb030" stroke-width="15" fill="none" stroke-linecap="round"/>
        <circle r="22" fill="#3a3e4a" stroke="#c9ccd4" stroke-width="5"/>
        <path d="M -22 0 L -78 6 M 22 0 L 78 6 M 0 22 L 0 80" stroke="#c9ccd4" stroke-width="11" stroke-linecap="round"/>
        <rect x="-4" y="-92" width="8" height="16" rx="3" fill="#ffb030"/>
      </svg>
      <div class="wheel-hint" id="wheelHint">TILT TO STEER</div>
    </div>
    <div class="btn horn" data-press="KeyR"><span class="ico">⟳</span>RESET</div>
    <div class="btn flip" data-hold="look"><span class="ico">◐</span>LOOK</div>
    <div class="btn gas" data-hold="gas"><span class="ico">▲</span>GAS</div>
  </div>
  <div id="foot" class="hidden">
    <div class="look" id="look"></div>
    <div class="stick" id="stick"><div class="knob" id="knob"></div></div>
    <div class="btn weapon" data-cycle="weapon"><span class="ico">⇄</span>WEAPON</div>
    <div class="btn round fire" data-hold="Mouse0"><span class="ico">✸</span>FIRE</div>
    <div class="btn round aim" data-toggle="Mouse2"><span class="ico">◎</span>AIM</div>
    <div class="btn round jump" data-press="Space"><span class="ico">⤒</span>JUMP</div>
    <div class="btn round sprint" data-toggle="ShiftLeft"><span class="ico">»</span>SPRINT</div>
    <div class="btn enter" data-press="KeyF"><span class="ico">⇲</span>ENTER</div>
    <div class="btn reload" data-press="KeyR"><span class="ico">↻</span>RELOAD</div>
  </div>
  <div id="tank" class="hidden">
    <div class="look" id="tlook"><span class="look-hint">DRAG TO TRAVERSE TURRET</span></div>
    <div class="stick" id="tstick"><div class="knob" id="tknob"></div><span class="stick-hint">DRIVE</span></div>
    <div class="elev" id="elev"><div class="elev-track"></div><div class="elev-thumb" id="elevThumb"></div><span class="elev-label" id="elevLabel">ELEV · AUTO</span></div>
    <div class="btn round tfire" data-hold="Mouse0">
      <svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" id="reloadRing"/></svg>
      <span class="ico">✹</span><span id="fireLabel">FIRE</span>
    </div>
    <div class="btn tzoom" data-press="KeyV"><span class="ico">⌖</span>ZOOM</div>
    <div class="btn texit" data-press="KeyF"><span class="ico">⇱</span>EXIT</div>
    <div class="btn tset" id="tset"><span class="ico">⚙</span>SENS</div>
    <div class="hull" id="hull">HULL 100%</div>
  </div>
  <div id="hero" class="hidden">
    <div class="look" id="hlook"><span class="look-hint">DRAG TO LOOK / AIM</span></div>
    <div class="stick" id="hstick"><div class="knob" id="hknob"></div><span class="stick-hint">MOVE</span></div>
    <div class="hname" id="hname">HERO</div>
    <div class="henergy" id="henergy"><div id="henergyFill"></div></div>
    <div class="btn round hatk" data-hold="Mouse0"><span class="ico">✸</span><span class="lbl" data-l="atk">ATTACK</span></div>
    <div class="btn round hpow" data-hold="Mouse2"><span class="ico">◉</span><span class="lbl" data-l="pow">POWER</span></div>
    <div class="btn hspec" data-press="KeyQ"><span class="ico">✦</span><span class="lbl" data-l="spec">SPECIAL</span></div>
    <div class="btn hgrab" data-press="KeyE"><span class="ico">✋</span><span class="lbl" data-l="grab">GRAB</span></div>
    <div class="btn hup" data-hold="Space"><span class="ico">⤒</span><span class="lbl" data-l="up">UP</span></div>
    <div class="btn hdown" data-hold="KeyC"><span class="ico">⤓</span><span class="lbl" data-l="down">DOWN</span></div>
    <div class="btn hfly" data-press="KeyX"><span class="ico">✈</span><span class="lbl" data-l="fly">FLY</span></div>
    <div class="btn hboost" data-toggle="ShiftLeft"><span class="ico">»</span>BOOST</div>
    <div class="btn henter" data-press="KeyF"><span class="ico">⇲</span>CAR</div>
  </div>
  <div class="overlay hidden" id="setOv">
    <h1>TANK CONTROLS</h1>
    <label class="sl">Turret sensitivity <b id="sTurV"></b><input type="range" id="sTur" min="0.3" max="3" step="0.1"></label>
    <label class="sl">Elevation sensitivity <b id="sElevV"></b><input type="range" id="sElev" min="0.3" max="3" step="0.1"></label>
    <label class="sl">Invert elevation drag <input type="checkbox" id="sInv"></label>
    <button id="setClose">DONE</button>
  </div>
  <div class="overlay" id="join">
    <h1>AFTERSHOCK</h1>
    <p>Connecting to your game…</p>
    <div class="code-row hidden" id="codeRow">
      <input id="codeIn" maxlength="7" placeholder="CODE" autocapitalize="characters" autocomplete="off" spellcheck="false">
      <p class="code-hint">Enter the code shown on the game's <b>Phone Controller</b> screen.</p>
    </div>
    <button id="joinBtn">CONNECT</button>
    <p id="joinErr" style="color:#ff5577"></p>
  </div>
  <div class="overlay hidden" id="startOv">
    <h1>READY</h1>
    <p>Hold the phone sideways like a steering wheel. Tap start, allow motion access if asked, and keep the phone level while it calibrates.</p>
    <button id="startBtn">START</button>
    <p id="secureNote" style="color:#ffb030"></p>
  </div>
  <div class="overlay rotate"><h1>↻</h1><p>Rotate your phone to landscape.</p></div>
`;

const $ = (s) => root.querySelector(s);
const params = new URLSearchParams(location.search);
let code = (params.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
let stopRetry = false;
let ws = null;
let connected = false;
let mode = 'car';
let tiltOn = true;
let motionOK = false;

// --- control state ---------------------------------------------------------
const held = new Set();
const toggled = new Set();
let steer = 0;
let touchSteer = 0;
let rawAngle = 0;
let zeroAngle = null;
let stick = { x: 0, y: 0 };
let lookDX = 0;
let lookDY = 0;
const weapons = ['Digit1', 'Digit2', 'Digit3'];
let weaponIdx = 1;
// tank: gun elevation (-1..1, null = follow the camera), sensitivity settings (saved on the phone)
let elev = null;
const tset = { turret: 1, elev: 1, invert: false, ...JSON.parse(localStorage.getItem('streetline.tank') || '{}') };

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

// --- connection --------------------------------------------------------------
function setStatus(text, ok) {
  const s = $('#status');
  s.textContent = text;
  s.className = `pill ${ok ? 'ok' : 'bad'}`;
}

function connect() {
  $('#code').textContent = code ? formatCode(code) : 'LINK';
  ws = new WebSocket(`${realtimeBase()}/ctrl?role=pad${code ? `&code=${code}` : ''}`);
  setStatus('CONNECTING', false);
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'joined' || msg.type === 'hello') {
      connected = true;
      if (msg.code) code = msg.code;
      $('#code').textContent = formatCode(code);
      $('#codeRow').classList.add('hidden');
      setStatus(msg.host === false ? 'WAITING FOR GAME' : 'CONNECTED', msg.host !== false);
      $('#join').classList.add('hidden');
      if (!startedOnce) $('#startOv').classList.remove('hidden');
    } else if (msg.type === 'error') {
      $('#joinErr').textContent = msg.message;
      $('#join').classList.remove('hidden');
      // no / wrong pairing code: ask for it (internet play pairs strictly by code)
      if (msg.needCode) {
        stopRetry = true;
        $('#codeRow').classList.remove('hidden');
        $('#codeIn').value = formatCode(code);
        $('#codeIn').focus();
      }
    } else if (msg.type === 'hostGone') {
      setStatus('GAME CLOSED', false);
    } else if (msg.type === 'status') {
      setStatus('CONNECTED', true);
      setMode(msg.mode);
      $('#speed').textContent = msg.mode === 'car' || msg.mode === 'tank' ? `${Math.round(msg.speed)} KM/H` : '';
      if (msg.mode === 'tank') setReload(msg.reload || 0, msg.hull);
      if (msg.mode === 'hero') setHero(msg);
    } else if (msg.type === 'buzz') {
      navigator.vibrate?.(msg.ms || 40);
    }
  };
  ws.onclose = () => {
    connected = false;
    setStatus('OFFLINE', false);
    if (!stopRetry) setTimeout(connect, 1500);
  };
}

function setMode(m) {
  if (m === mode) return;
  mode = m;
  $('#car').classList.toggle('hidden', m !== 'car');
  $('#foot').classList.toggle('hidden', m !== 'foot');
  $('#tank').classList.toggle('hidden', m !== 'tank');
  $('#hero').classList.toggle('hidden', m !== 'hero');
  stick = { x: 0, y: 0 };
  // release anything held when switching
  held.clear();
  for (const el of root.querySelectorAll('.btn.down')) el.classList.remove('down');
}

$('#joinBtn').addEventListener('click', () => {
  $('#joinErr').textContent = '';
  // typed code (if the code box is showing)
  if (!$('#codeRow').classList.contains('hidden')) {
    const typed = $('#codeIn').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (typed.length !== 6) {
      $('#joinErr').textContent = 'The code has 6 letters / numbers.';
      return;
    }
    code = typed;
    history.replaceState(null, '', `?code=${code}`);
  }
  stopRetry = false;
  if (ws && ws.readyState < 2) ws.close();
  else connect();
});
$('#codeIn').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#joinBtn').click();
});
connect();

// --- start / motion permission ----------------------------------------------
let startedOnce = false;
if (!window.isSecureContext) {
  $('#secureNote').textContent = 'This page is not HTTPS, so tilt steering is unavailable — drag the wheel instead. (Run the game with "npm run phone" for tilt.)';
}
$('#startBtn').addEventListener('click', async () => {
  startedOnce = true;
  // iOS (and some Chrome builds) want an explicit permission request from this tap.
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      await DeviceMotionEvent.requestPermission();
    }
  } catch {
    /* ignore: we decide based on whether sensor data actually arrives */
  }
  // Listen regardless; steering switches to gyro/tilt as soon as real sensor data arrives.
  motionOK = false;
  setTilt(false);
  zeroAngle = null; // calibrate on the next motion sample
  fused = null;
  window.addEventListener('devicemotion', onMotion);
  $('#startOv').classList.add('hidden');
  try {
    await document.documentElement.requestFullscreen?.();
    await screen.orientation?.lock?.('landscape');
  } catch {
    /* not supported everywhere */
  }
});

// --- gyroscope steering ----------------------------------------------------------
// The wheel angle is the phone's rotation around the axis pointing out of the screen.
// Primary source: the built-in gyroscope (rotationRate.alpha, deg/s, + = counter-clockwise),
// integrated every sample -> instant, smooth response. A gentle complementary filter pulls the
// integrated angle toward the gravity direction (accelerometer) so it never drifts off-centre.
// Only changes from the calibrated angle matter, so device axis sign conventions don't.
const wrap180 = (d) => {
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
};
let fused = null; // fused absolute wheel angle (deg)
let lastMotionT = 0;
let gyroSeen = false;

function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  const now = e.timeStamp || performance.now();
  const dt = lastMotionT ? Math.min(0.1, Math.max(0.001, (now - lastMotionT) / 1000)) : (e.interval || 16) / 1000;
  lastMotionT = now;

  // gravity angle in the screen plane (absolute reference), weighted by how upright the phone is
  let gravA = null;
  let gravW = 0;
  if (g && g.x != null) {
    gravA = (Math.atan2(g.x, g.y) * 180) / Math.PI;
    gravW = Math.min(1, Math.hypot(g.x, g.y) / 9.81);
  }
  const rr = e.rotationRate;
  const gyro = rr && typeof rr.alpha === 'number' && !Number.isNaN(rr.alpha) ? rr.alpha : null;
  if (!motionOK && (gyro !== null || gravA !== null)) {
    // first real sensor sample: enable motion steering (unless the player picked touch)
    motionOK = true;
    gyroSeen = gyro !== null;
    if (!userPickedTouch) setTilt(true);
  } else if (gyro !== null && !gyroSeen) {
    gyroSeen = true;
    setTilt(tiltOn);
  }

  if (fused === null) {
    if (gravA === null) return;
    fused = gravA;
  }
  if (gyro !== null) {
    fused = wrap180(fused + gyro * dt); // gyroscope: integrate rotation rate
    if (gravA !== null) fused = wrap180(fused + wrap180(gravA - fused) * Math.min(1, 2.0 * dt * gravW)); // drift fix
  } else if (gravA !== null) {
    fused = wrap180(fused + wrap180(gravA - fused) * Math.min(1, 12 * dt)); // no gyro: accelerometer only
  }
  if (zeroAngle === null) zeroAngle = fused;
  rawAngle = wrap180(fused - zeroAngle);
}

function setTilt(on) {
  tiltOn = on && motionOK;
  $('#tilt').classList.toggle('on', tiltOn);
  $('#tilt').textContent = tiltOn ? (gyroSeen ? 'GYRO' : 'TILT') : 'TOUCH';
  $('#wheelHint').textContent = tiltOn ? 'TURN THE PHONE TO STEER' : 'DRAG WHEEL TO STEER';
}
let userPickedTouch = false;
$('#tilt').addEventListener('click', () => {
  userPickedTouch = tiltOn; // switching off tilt = user prefers touch
  setTilt(!tiltOn);
});
$('#center').addEventListener('click', () => {
  zeroAngle = null;
});
$('#full').addEventListener('click', () => document.documentElement.requestFullscreen?.().catch(() => {}));

// drag the wheel (touch steering fallback)
{
  const wrap = root.querySelector('.wheel-wrap');
  let id = null;
  let startA = 0;
  const angleOf = (t) => {
    const r = wrap.getBoundingClientRect();
    return (Math.atan2(t.clientX - (r.left + r.width / 2), -(t.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
  };
  wrap.addEventListener('touchstart', (e) => {
    if (tiltOn) return;
    const t = e.changedTouches[0];
    id = t.identifier;
    startA = angleOf(t) + touchSteer * MAX_TILT * 2;
  });
  wrap.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== id) continue;
      // clockwise drag = steer right (negative in game convention)
      touchSteer = Math.max(-1, Math.min(1, -(angleOf(t) - startA) / (MAX_TILT * 2)));
    }
  });
  const end = (e) => {
    for (const t of e.changedTouches) if (t.identifier === id) id = null;
  };
  wrap.addEventListener('touchend', end);
  wrap.addEventListener('touchcancel', end);
}

// --- buttons -------------------------------------------------------------------
for (const el of root.querySelectorAll('.btn')) {
  const hold = el.dataset.hold;
  const press = el.dataset.press;
  const toggle = el.dataset.toggle;
  const cycle = el.dataset.cycle;
  // Pointer capture: the finger that pressed the button owns it until that finger lifts —
  // sliding off the button or touching elsewhere with another finger doesn't release it.
  let pointer = null;
  const down = (e) => {
    e.preventDefault();
    if (pointer !== null) return;
    pointer = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
    el.classList.add('down');
    navigator.vibrate?.(12);
    if (hold) held.add(hold);
    if (press) send({ t: 'p', code: press });
    if (toggle) {
      if (toggled.has(toggle)) toggled.delete(toggle);
      else toggled.add(toggle);
    }
    if (cycle === 'weapon') {
      weaponIdx = (weaponIdx + 1) % weapons.length;
      send({ t: 'p', code: weapons[weaponIdx] });
    }
  };
  const up = (e) => {
    if (e.pointerId !== pointer) return; // a different finger
    e.preventDefault();
    pointer = null;
    if (!toggle || !toggled.has(toggle)) el.classList.remove('down');
    if (hold) held.delete(hold);
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu on Android
}

function capture(el, id) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* pointer already gone / synthetic */
  }
}

// joystick (on foot + tank)
function makeStick(base, knob) {
  // Pointer events + capture: each finger is tracked on its own, so the joystick and the
  // look pad (and buttons) all work at the same time.
  let id = null;
  const move = (e) => {
    const r = base.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    stick = { x, y: -y };
    knob.style.transform = `translate(${x * 75}%, ${y * 75}%)`;
  };
  base.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId;
    capture(base, e.pointerId);
    move(e);
  });
  base.addEventListener('pointermove', (e) => {
    if (e.pointerId === id) move(e);
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    stick = { x: 0, y: 0 };
    knob.style.transform = '';
  };
  base.addEventListener('pointerup', end);
  base.addEventListener('pointercancel', end);
  base.addEventListener('lostpointercapture', end);
}
makeStick($('#stick'), $('#knob'));
makeStick($('#tstick'), $('#tknob'));
makeStick($('#hstick'), $('#hknob'));

// look pad: the whole free screen area (buttons sit on top of it). Uses coalesced pointer
// samples for every finger movement -> smooth camera, any number of simultaneous fingers.
// Tank: the same pad traverses the turret (scaled by the turret sensitivity setting).
function makeLook(pad, sens) {
  const last = new Map();
  pad.addEventListener('pointerdown', (e) => {
    last.set(e.pointerId, [e.clientX, e.clientY]);
    capture(pad, e.pointerId);
  });
  pad.addEventListener('pointermove', (e) => {
    const p = last.get(e.pointerId);
    if (!p) return;
    const samples = e.getCoalescedEvents?.() || [e];
    for (const s of samples.length ? samples : [e]) {
      lookDX += (s.clientX - p[0]) * sens();
      lookDY += (s.clientY - p[1]) * sens();
      p[0] = s.clientX;
      p[1] = s.clientY;
    }
  });
  const end = (e) => last.delete(e.pointerId);
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
  pad.addEventListener('lostpointercapture', end);
}
makeLook($('#look'), () => 2.0);
makeLook($('#tlook'), () => 1.6 * tset.turret);
makeLook($('#hlook'), () => 2.0);

// superhero layout: button labels per hero (Aegis / Arachnix / Voltline), energy bar
const HERO_LABELS = {
  aegis: { name: 'AEGIS', atk: 'PUNCH / THROW', pow: 'HEAT VISION', spec: 'SLAM', grab: 'GRAB CAR', up: 'UP', down: 'DOWN', fly: 'FLY / LAND' },
  tether: { name: 'ARACHNIX', atk: 'WEB / COMBO', pow: 'SWING', spec: 'WEB-ZIP', grab: 'PULL', up: 'JUMP / SWING', down: 'DIVE KICK', fly: null },
  voltline: { name: 'VOLTLINE', atk: 'LIGHTNING', pow: 'CHARGE', spec: 'STORM', grab: null, up: 'JUMP / FLY', down: 'SHOCKWAVE', fly: null },
};
let heroId = null;
function setHero(msg) {
  if (msg.hero !== heroId) {
    heroId = msg.hero;
    const L = HERO_LABELS[heroId] || HERO_LABELS.aegis;
    $('#hname').textContent = L.name;
    for (const el of root.querySelectorAll('#hero .lbl')) el.textContent = L[el.dataset.l] || '';
    $('#hero .hgrab').classList.toggle('hidden', !L.grab);
    $('#hero .hfly').classList.toggle('hidden', !L.fly);
    $('#henergy').classList.toggle('hidden', heroId !== 'voltline');
  }
  $('#henergyFill').style.width = `${Math.round((msg.energy ?? 1) * 100)}%`;
  $('#hero').dataset.hm = msg.heroMode || 'ground';
}

// gun elevation slider: relative drag (fine control); the thumb shows the elevation band.
// Tap the label to hand elevation back to the camera (AUTO).
{
  const el = $('#elev');
  const thumb = $('#elevThumb');
  let id = null;
  let lastY = 0;
  const show = () => {
    const v = elev ?? 0;
    thumb.style.top = `${(1 - (v + 1) / 2) * 100}%`;
    thumb.classList.toggle('auto', elev === null);
    $('#elevLabel').textContent = elev === null ? 'ELEV · AUTO' : `ELEV ${Math.round(((elev + 1) / 2) * 100)}%`;
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.target.id === 'elevLabel') {
      elev = null;
      show();
      return;
    }
    id = e.pointerId;
    lastY = e.clientY;
    capture(el, e.pointerId);
    if (elev === null) elev = 0;
    show();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const h = el.getBoundingClientRect().height;
    const d = ((lastY - e.clientY) / h) * 2 * tset.elev * (tset.invert ? -1 : 1);
    lastY = e.clientY;
    elev = Math.max(-1, Math.min(1, elev + d));
    show();
  });
  const end = (e) => {
    if (e.pointerId === id) id = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  show();
}

// reload ring on the FIRE button (from the game's status: 0 = ready, 1 = just fired)
function setReload(r, hull) {
  const c = 2 * Math.PI * 46;
  const ring = $('#reloadRing');
  ring.style.strokeDasharray = `${c}`;
  ring.style.strokeDashoffset = `${c * r}`;
  root.querySelector('.tfire').classList.toggle('loading', r > 0);
  $('#fireLabel').textContent = r > 0 ? 'LOADING' : 'FIRE';
  if (hull !== undefined) $('#hull').textContent = `HULL ${hull}%`;
}

// sensitivity settings
{
  const ov = $('#setOv');
  const sync = () => {
    $('#sTur').value = tset.turret;
    $('#sElev').value = tset.elev;
    $('#sInv').checked = tset.invert;
    $('#sTurV').textContent = `${(+tset.turret).toFixed(1)}×`;
    $('#sElevV').textContent = `${(+tset.elev).toFixed(1)}×`;
  };
  $('#tset').addEventListener('click', () => {
    sync();
    ov.classList.remove('hidden');
  });
  for (const [id, key] of [['#sTur', 'turret'], ['#sElev', 'elev']])
    $(id).addEventListener('input', (e) => {
      tset[key] = +e.target.value;
      sync();
    });
  $('#sInv').addEventListener('change', (e) => (tset.invert = e.target.checked));
  $('#setClose').addEventListener('click', () => {
    localStorage.setItem('streetline.tank', JSON.stringify(tset));
    ov.classList.add('hidden');
  });
}

// --- input stream: fixed 60 Hz timer (independent of rendering) -------------------
function updateSteer() {
  let target;
  if (tiltOn) {
    const a = Math.abs(rawAngle) < DEADZONE ? 0 : rawAngle - Math.sign(rawAngle) * DEADZONE;
    target = Math.max(-1, Math.min(1, a / (MAX_TILT - DEADZONE)));
  } else target = touchSteer;
  steer += (target - steer) * 0.5;
}

// wheel graphic follows on animation frames
function tick() {
  requestAnimationFrame(tick);
  // positive steer = left; the wheel graphic turns counter-clockwise for left
  $('#wheel').style.transform = `rotate(${-steer * 120}deg)`;
}
requestAnimationFrame(tick);

setInterval(() => {
  updateSteer();
  {
    const hold = [...held, ...toggled].filter((h) => !['gas', 'brake', 'look'].includes(h));
    send({
      t: 's',
      steer: Math.round(steer * 1000) / 1000,
      gas: held.has('gas') ? 1 : 0,
      brake: held.has('brake') ? 1 : 0,
      lookBack: held.has('look'),
      elev: mode === 'tank' && elev !== null ? Math.round(elev * 1000) / 1000 : null,
      mx: Math.round(stick.x * 100) / 100,
      my: Math.round(stick.y * 100) / 100,
      lx: Math.round(lookDX * 10) / 10,
      ly: Math.round(lookDY * 10) / 10,
      hold,
    });
    lookDX = 0;
    lookDY = 0;
  }
}, 16);

// Hardware buttons from the Streetline Android app (android/): the app consumes the phone's volume
// keys while it is open (so the volume doesn't change) and forwards them here.
//   Volume Up   = FIRE (held while pressed)        — on foot, in the tank and the car (horn-free: no-op)
//   Volume Down = ZOOM in the tank (gunner's sight) / AIM (held) on foot
window.__padKey = (key, down) => {
  const btn = (sel) => root.querySelector(`#${mode} ${sel}`);
  if (key === 'volUp') {
    if (mode === 'car') return;
    const el = btn(mode === 'tank' ? '.tfire' : mode === 'hero' ? '.hatk' : '.fire');
    if (down) held.add('Mouse0');
    else held.delete('Mouse0');
    el?.classList.toggle('down', down);
    if (down) navigator.vibrate?.(15);
  } else if (key === 'volDown') {
    if (mode === 'tank') {
      if (down) send({ t: 'p', code: 'KeyV' });
      btn('.tzoom')?.classList.toggle('down', down);
    } else if (mode === 'foot' && down) {
      // AIM is a toggle (like SPRINT): one press on, next press off
      if (toggled.has('Mouse2')) toggled.delete('Mouse2');
      else toggled.add('Mouse2');
      btn('.aim')?.classList.toggle('down', toggled.has('Mouse2'));
    }
  }
};
document.documentElement.classList.toggle('in-app', /StreetlineApp/.test(navigator.userAgent));
// EXIT button (app only): closes the Android app
$('#exitApp').addEventListener('click', () => window.AftershockApp?.exit?.());

// debug/testing hook (read-only)
window.__pad = {
  get steer() { return steer; },
  get angle() { return rawAngle; },
  get tilt() { return tiltOn; },
  get held() { return [...held]; },
};
