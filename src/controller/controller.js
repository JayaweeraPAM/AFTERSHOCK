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

// ---- 28px line icons (stroke = currentColor) ----------------------------------------------------
const I = (d) => `<svg class="gi" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  bolt: I('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  target: I('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  storm: I('<path d="M7 16a4 4 0 0 1 .5-7.9A5.5 5.5 0 0 1 18 9a3.5 3.5 0 0 1-.5 7"/><path d="m12 11-2.5 4.5h3L11 20"/>'),
  hand: I('<path d="M8 12V5a1.5 1.5 0 0 1 3 0v6M11 11V3.5a1.5 1.5 0 0 1 3 0V11M14 11V5a1.5 1.5 0 0 1 3 0v8c0 4-2.5 7-6 7-3 0-4.5-2-6-5l-1-2a1.5 1.5 0 0 1 2.5-1.5L8 14"/>'),
  up: I('<path d="M12 20V5M5 11l7-7 7 7"/>'),
  down: I('<path d="M12 4v15M5 13l7 7 7-7"/>'),
  fly: I('<path d="M2 14c4 0 6-2 10-6 4 4 6 6 10 6M8 20l4-8 4 8"/>'),
  boost: I('<path d="m6 17 6-6 6 6M6 11l6-6 6 6"/>'),
  car: I('<path d="M3 15v-3l2-5h14l2 5v3zM3 15v3h3v-3M18 15v3h3v-3"/><circle cx="7.5" cy="12.5" r=".6"/><circle cx="16.5" cy="12.5" r=".6"/>'),
  center: I('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  tilt: I('<rect x="6" y="3" width="12" height="18" rx="2" transform="rotate(20 12 12)"/>'),
  full: I('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  gear: I('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'),
  power: I('<path d="M12 3v9"/><path d="M17.7 6.3a8 8 0 1 1-11.4 0"/>'),
};

const root = document.getElementById('pad');
root.innerHTML = `
  <div class="top">
    <div class="conn"><i class="dot"></i><span class="pill bad" id="status">OFFLINE</span><span class="pill code" id="code">----</span><span class="dev" id="dev"></span></div>
    <span class="spacer"></span>
    <span class="speed" id="speed"></span>
    <button class="tbtn ibtn" id="center" aria-label="Center steering" title="Center">${ICO.center}</button>
    <button class="tbtn ibtn on" id="tilt" aria-label="Tilt steering" title="Tilt">${ICO.tilt}<span class="tl">TILT</span></button>
    <button class="tbtn ibtn" id="full" aria-label="Fullscreen" title="Fullscreen">${ICO.full}</button>
    <button class="tbtn ibtn" id="gear" aria-label="Controller settings" title="Settings">${ICO.gear}</button>
    <button class="tbtn ibtn exit-app" id="exitApp" aria-label="Exit" title="Exit">${ICO.power}</button>
  </div>
  <div id="padToast" role="status"></div>
  <button class="menu-start hidden" id="menuStart" type="button"></button>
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
    <div class="look" id="hlook"><span class="look-hint" id="hHint">DRAG TO LOOK / AIM</span></div>
    <div class="move-zone" id="hmove"></div>
    <div class="stick idle" id="hstick"><div class="knob" id="hknob"></div></div>
    <div class="hud" id="hhud">
      <div class="hname" id="hname">HERO</div>
      <div class="henergy" id="henergy"><div class="bar"><div id="henergyFill"></div></div><b id="hpct">100%</b></div>
    </div>
    <div class="btn hb hatk atk" data-hold="Mouse0">${ICO.bolt}<span class="lbl" data-l="atk">ATTACK</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hpow util" data-hold="Mouse2">${ICO.target}<span class="lbl" data-l="pow">POWER</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hdown atk" data-hold="KeyC">${ICO.down}<span class="lbl" data-l="down">DOWN</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hup mv" data-hold="Space">${ICO.up}<span class="lbl" data-l="up">UP</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hspec atk" data-press="KeyQ">${ICO.storm}<span class="lbl" data-l="spec">SPECIAL</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb henter util" data-press="KeyF">${ICO.car}<span class="lbl" data-l="enter">CAR</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hboost mv" data-toggle="ShiftLeft">${ICO.boost}<span class="lbl" data-l="boost">BOOST</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hfly mv" data-press="KeyX">${ICO.fly}<span class="lbl" data-l="fly">FLY</span><i class="cd"></i><b class="cdn"></b></div>
    <div class="btn hb hgrab util" data-press="KeyE">${ICO.hand}<span class="lbl" data-l="grab">GRAB</span><i class="cd"></i><b class="cdn"></b></div>
  </div>
  <div class="overlay hidden" id="exitOv">
    <h1>EXIT?</h1>
    <p id="exitMsg">Close the Aftershock controller app?</p>
    <button id="exitYes">EXIT</button>
    <button id="exitNo">CANCEL</button>
  </div>
  <div class="overlay hidden" id="padOv">
    <h1>CONTROLLER</h1>
    <label class="sl">Button size <b id="bsV"></b><input type="range" id="bsIn" min="80" max="130" step="5"></label>
    <button id="editBtn">EDIT LAYOUT</button>
    <button id="resetBtn">RESET LAYOUT</button>
    <button id="padClose">DONE</button>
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
  root.querySelector('.conn').classList.toggle('on', !!ok);
}
// short device name (Android model / iPhone) for the status pill
{
  const ua = navigator.userAgent;
  const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
  $('#dev').textContent = m ? m[1].trim() : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : '';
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
      setMenuStart(msg.menu);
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

// the game is on its menu (title / pause): a big START GAME / RESUME button starts it from the phone
function setMenuStart(menu) {
  const b = $('#menuStart');
  b.classList.toggle('hidden', !menu || !startedOnce);
  if (menu) b.textContent = menu === 'title' ? 'START GAME' : 'RESUME';
}
$('#menuStart').addEventListener('click', () => {
  navigator.vibrate?.(20);
  send({ t: 'p', code: 'MenuStart' });
});

function setMode(m) {
  if (m === mode) return;
  mode = m;
  $('#car').classList.toggle('hidden', m !== 'car');
  $('#foot').classList.toggle('hidden', m !== 'foot');
  $('#tank').classList.toggle('hidden', m !== 'tank');
  $('#hero').classList.toggle('hidden', m !== 'hero');
  if (m === 'hero') {
    // "drag to look" hint: first 5 seconds only
    $('#hHint').classList.remove('fade');
    clearTimeout(hintT);
    hintT = setTimeout(() => $('#hHint').classList.add('fade'), 5000);
  }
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
  send({ t: 'p', code: 'MenuStart' }); // game still on its menu? start it too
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
  $('#tilt .tl').textContent = tiltOn ? (gyroSeen ? 'GYRO' : 'TILT') : 'TOUCH';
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
    navigator.vibrate?.(10);
    if (hold) held.add(hold);
    if (el.dataset.cd) startCooldown(el, +el.dataset.cd);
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

// superhero layout: button labels per hero (Aegis / Arachnix / Voltline), cooldown estimates (s), energy bar
const HERO_LABELS = {
  aegis: { name: 'AEGIS', atk: 'PUNCH', pow: 'HEAT VISION', spec: 'SLAM', grab: 'GRAB CAR', up: 'UP', down: 'DOWN', fly: 'FLY / LAND', enter: 'CAR', boost: 'BOOST', cd: { spec: 1.2 }, dmv: true },
  tether: { name: 'ARACHNIX', atk: 'WEB', pow: 'SWING', spec: 'ZIP', grab: 'PULL', up: 'JUMP', down: 'DIVE KICK', fly: null, enter: 'CAR', boost: 'BOOST', cd: { spec: 0.9, down: 0.8, grab: 0.6 } },
  voltline: { name: 'VOLTLINE', atk: 'LIGHTNING', pow: 'CHARGE', spec: 'STORM', grab: null, up: 'JUMP / FLY', down: 'SHOCKWAVE', fly: null, enter: 'CAR', boost: 'BOOST', cd: { spec: 5, down: 1.4 } },
};
let heroId = null;
function setHero(msg) {
  if (msg.hero !== heroId) {
    heroId = msg.hero;
    const L = HERO_LABELS[heroId] || HERO_LABELS.aegis;
    $('#hname').textContent = L.name;
    for (const el of root.querySelectorAll('#hero .lbl')) el.textContent = L[el.dataset.l] || '';
    for (const k of ['spec', 'down', 'grab']) {
      const b = $(`#hero .h${k === 'spec' ? 'spec' : k === 'down' ? 'down' : 'grab'}`);
      if (L.cd?.[k]) b.dataset.cd = L.cd[k];
      else delete b.dataset.cd;
    }
    $('#hero .hgrab').classList.toggle('hidden', !L.grab);
    $('#hero .hfly').classList.toggle('hidden', !L.fly);
    $('#hero .hdown').classList.toggle('mv', !!L.dmv);
    $('#hero .hdown').classList.toggle('atk', !L.dmv);
    $('#henergy').classList.toggle('hidden', heroId !== 'voltline');
  }
  const e = Math.round((msg.energy ?? 1) * 100);
  $('#henergyFill').style.width = `${e}%`;
  $('#hpct').textContent = `${e}%`;
  $('#henergy').classList.toggle('low', e < 20);
  // no energy: JUMP / FLY is unavailable (Voltline flight)
  $('#hero .hup').classList.toggle('off', heroId === 'voltline' && e < 15 && msg.heroMode !== 'fly');
  $('#hero').dataset.hm = msg.heroMode || 'ground';
}

// circular cooldown overlay (conic gradient) + remaining seconds
const cooling = new Set();
function startCooldown(el, secs) {
  el._cd = { end: performance.now() + secs * 1000, total: secs * 1000 };
  cooling.add(el);
  if (cooling.size === 1) requestAnimationFrame(tickCooldowns);
}
function tickCooldowns() {
  const now = performance.now();
  for (const el of cooling) {
    const left = el._cd.end - now;
    if (left <= 0) {
      el.style.setProperty('--cd', '0deg');
      el.querySelector('.cdn').textContent = '';
      el.classList.remove('cooling');
      cooling.delete(el);
      continue;
    }
    el.classList.add('cooling');
    el.style.setProperty('--cd', `${(left / el._cd.total) * 360}deg`);
    el.querySelector('.cdn').textContent = left >= 950 ? String(Math.ceil(left / 1000)) : '';
  }
  if (cooling.size) requestAnimationFrame(tickCooldowns);
}

// look hint: shown for the first 5 s of the hero layout, then fades
let hintT = 0;

// dynamic joystick: the base appears where the left thumb lands, fades to 30% when idle, 8% dead zone
{
  const zone = $('#hmove');
  const base = $('#hstick');
  const knob = $('#hknob');
  let id = null;
  let cx = 0;
  let cy = 0;
  const move = (e) => {
    const r = base.getBoundingClientRect();
    const rad = r.width / 2;
    let x = (e.clientX - cx) / rad;
    let y = (e.clientY - cy) / rad;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    const mag = Math.hypot(x, y);
    knob.style.transform = `translate(${x * 75}%, ${y * 75}%)`;
    if (mag < 0.08) stick = { x: 0, y: 0 };
    else stick = { x, y: -y };
  };
  zone.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId;
    capture(zone, e.pointerId);
    const z = zone.getBoundingClientRect();
    const rad = base.offsetWidth / 2;
    cx = Math.min(Math.max(e.clientX, z.left + rad), z.right - rad);
    cy = Math.min(Math.max(e.clientY, z.top + rad), z.bottom - rad);
    base.style.left = `${cx - rad}px`;
    base.style.top = `${cy - rad}px`;
    base.style.bottom = 'auto';
    base.classList.remove('idle');
    move(e);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId === id) move(e);
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    stick = { x: 0, y: 0 };
    knob.style.transform = '';
    base.classList.add('idle');
    base.style.left = base.style.top = base.style.bottom = ''; // back to the default spot
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  zone.addEventListener('lostpointercapture', end);
}

// controller settings: button size + edit layout (drag buttons, saved on the phone)
const padSet = { scale: 100, pos: {}, ...JSON.parse(localStorage.getItem('aftershock.pad') || '{}') };
const heroBtns = () => [...root.querySelectorAll('#hero .btn')];
const keyOf = (el) => [...el.classList].find((c) => /^h[a-z]+$/.test(c) && c !== 'hb');
function applyPad() {
  root.style.setProperty('--bs', padSet.scale / 100);
  for (const el of heroBtns()) {
    const p = padSet.pos[keyOf(el)];
    el.style.translate = p ? `${p[0]}px ${p[1]}px` : '';
  }
  $('#bsIn').value = padSet.scale;
  $('#bsV').textContent = `${padSet.scale}%`;
}
const savePad = () => localStorage.setItem('aftershock.pad', JSON.stringify(padSet));
applyPad();
$('#gear').addEventListener('click', () => $('#padOv').classList.remove('hidden'));
$('#bsIn').addEventListener('input', (e) => {
  padSet.scale = +e.target.value;
  applyPad();
});
$('#editBtn').addEventListener('click', () => {
  document.body.classList.toggle('editing');
  $('#editBtn').textContent = document.body.classList.contains('editing') ? 'STOP EDITING' : 'EDIT LAYOUT';
  if (document.body.classList.contains('editing')) $('#padOv').classList.add('hidden');
});
$('#resetBtn').addEventListener('click', () => {
  padSet.scale = 100;
  padSet.pos = {};
  applyPad();
  savePad();
});
$('#padClose').addEventListener('click', () => {
  $('#padOv').classList.add('hidden');
  savePad();
});
// editing: dragging a hero button moves it (capture phase: the normal press handler never fires)
for (const el of heroBtns()) {
  let sx = 0;
  let sy = 0;
  let o = [0, 0];
  let id = null;
  el.addEventListener(
    'pointerdown',
    (e) => {
      if (!document.body.classList.contains('editing')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      id = e.pointerId;
      capture(el, id);
      sx = e.clientX;
      sy = e.clientY;
      o = padSet.pos[keyOf(el)] || [0, 0];
    },
    true,
  );
  el.addEventListener('pointermove', (e) => {
    if (id !== e.pointerId || !document.body.classList.contains('editing')) return;
    padSet.pos[keyOf(el)] = [Math.round(o[0] + e.clientX - sx), Math.round(o[1] + e.clientY - sy)];
    applyPad();
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    savePad();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// EXIT (Android app): tap -> "Exit?" confirmation (long-press is unreliable: Android's context menu cancels it)
{
  const b = $('#exitApp');
  const ov = $('#exitOv');
  b.addEventListener('click', () => ov.classList.remove('hidden'));
  $('#exitNo').addEventListener('click', () => ov.classList.add('hidden'));
  $('#exitYes').addEventListener('click', () => {
    if (window.AftershockApp?.exit) window.AftershockApp.exit();
    else {
      // an older app version without the exit hook: tell the user how to close it
      $('#exitMsg').textContent = 'Please update the Aftershock Controller app, or swipe it away from your recent apps.';
      try { window.close(); } catch { /* ignore */ }
    }
  });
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
//   Volume Up   = AIM + FIRE (held while pressed) on foot; FIRE in the tank / as a hero (car: no-op)
//   Volume Down = ZOOM in the tank (gunner's sight) / AIM (held) on foot
window.__padKey = (key, down) => {
  const btn = (sel) => root.querySelector(`#${mode} ${sel}`);
  if (key === 'volUp') {
    if (mode === 'car') return;
    const el = btn(mode === 'tank' ? '.tfire' : mode === 'hero' ? '.hatk' : '.fire');
    if (down) held.add('Mouse0');
    else held.delete('Mouse0');
    // on foot the button also aims (right mouse) while it is held, so the shot lands where the crosshair is
    if (mode === 'foot') {
      if (down) held.add('Mouse2');
      else held.delete('Mouse2');
    }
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
const inApp = /StreetlineApp/.test(navigator.userAgent);
document.documentElement.classList.toggle('in-app', inApp);

// in the Android app: tell the player what the volume buttons do (shown at the start and again on request)
function padToast(text, ms = 6000) {
  const t = $('#padToast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(padToast._t);
  padToast._t = setTimeout(() => t.classList.remove('show'), ms);
}
const VOL_MSG = 'Volume Up = AIM + FIRE (hold)  ·  Volume Down = ZOOM / AIM toggle';
if (inApp) {
  $('#startOv p:not(#secureNote)').insertAdjacentHTML('afterend', `<p class="vol-note">🔊 ${VOL_MSG}</p>`);
  $('#startBtn').addEventListener('click', () => setTimeout(() => padToast(VOL_MSG), 600));
}

// debug/testing hook (read-only)
window.__pad = {
  get steer() { return steer; },
  get angle() { return rawAngle; },
  get tilt() { return tiltOn; },
  get held() { return [...held]; },
};
