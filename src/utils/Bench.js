import * as THREE from 'three';

// Repeatable performance benchmark: `?bench=1` (all presets) or `?bench=low,medium`.
// Optional: `&secs=4` seconds measured per pose, `&poses=avenue,night`, `&drs=0` (fixed render scale).
// For each preset and pose the player is teleported next to the pose (so traffic / pedestrians stream in
// around it), the camera is pinned to the pose with a slow pan, the simulation runs normally, and the frame
// intervals are measured. Results: console.table, an on-screen table, and `window.__bench`.

const POSES = [
  // name, camera, look target, hour, rain, player spot (sidewalk)
  { name: 'avenue', cam: [4, 2.2, 45], look: [-2, 6, -80], hour: 12.5, rain: 0, player: [9, 0.5, 30] },
  { name: 'sidewalk', cam: [10.5, 1.9, 12], look: [12, 2.5, 60], hour: 9.0, rain: 0, player: [9, 0.5, 20] },
  { name: 'downtown', cam: [210, 140, 250], look: [0, 30, 0], hour: 16.8, rain: 0, player: [9, 0.5, 20] },
  { name: 'flyover', cam: null, look: null, hour: 11, rain: 0, player: null }, // resolved from the city
  { name: 'mall', cam: null, look: null, hour: 14, rain: 0, player: null }, // resolved from the city
  { name: 'night', cam: [4, 2.2, 45], look: [-2, 6, -80], hour: 22.4, rain: 1, player: [9, 0.5, 30] },
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function resolvePose(game, p) {
  if (p.name === 'flyover') return game.city.benchPoses?.flyover || null;
  if (p.name === 'mall') return game.city.benchPoses?.mall || null;
  return p;
}

function overlay() {
  const el = document.createElement('pre');
  el.style.cssText =
    'position:fixed;left:8px;top:40px;z-index:99;background:rgba(0,0,0,.78);color:#9ef;font:12px/1.35 monospace;padding:8px 10px;border-radius:6px;pointer-events:none;max-height:90vh;overflow:auto';
  document.body.appendChild(el);
  return el;
}

// Photo mode for visual checks: `?shot=avenue` (any pose name) pins the camera to that pose and keeps
// the game running. Optional `&hour=18&rain=1&q=medium`. `window.__shot('night')` switches pose.
export function runShot(game) {
  const qs = new URLSearchParams(location.search);
  const cc = game.cameraController;
  const origUpdate = cc.update.bind(cc);
  const cam = game.camera;
  let pose = null;
  const set = (name, over = {}) => {
    const p = resolvePose(game, POSES.find((x) => x.name === name) || POSES[0]);
    if (!p) return;
    pose = { ...p, ...over };
    const env = game.environment;
    env.lockHour = pose.hour;
    env.hour = pose.hour;
    env.setWeather(!!pose.rain);
    env.rain = env.wetness = pose.rain;
    env.refreshEnvironment();
    if (pose.player) game.player.revive(new THREE.Vector3(...pose.player), 0);
  };
  if (qs.get('q')) {
    game.autoQuality = false;
    game.setQuality(qs.get('q'), false);
  }
  game.menu.hide();
  game.paused = false;
  game.input.onUnlock = () => {};
  const hud = document.getElementById('hud');
  if (hud && qs.get('hud') !== '1') hud.style.visibility = 'hidden';
  cc.update = (...a) => {
    origUpdate(...a);
    if (!pose) return;
    cam.position.set(...pose.cam);
    cam.lookAt(...pose.look);
  };
  const over = {};
  if (qs.has('hour')) over.hour = +qs.get('hour');
  if (qs.has('rain')) over.rain = +qs.get('rain');
  set(qs.get('shot'), over);
  window.__shot = set;
  window.__poses = POSES;
}

export async function runBench(game) {
  const qs = new URLSearchParams(location.search);
  const all = ['low', 'medium', 'high', 'ultra'];
  const arg = qs.get('bench');
  const qualities = arg && arg !== '1' ? arg.split(',').filter((q) => all.includes(q)) : all;
  const secs = Number(qs.get('secs')) || 4;
  const poseFilter = qs.get('poses')?.split(',');
  const drs = qs.get('drs') !== '0';
  const out = overlay();
  const results = [];
  const print = (extra = '') => {
    const rows = results.map(
      (r) =>
        `${r.quality.padEnd(7)} ${r.pose.padEnd(9)} ${String(r.fps).padStart(5)} fps  p50 ${String(r.p50).padStart(5)}  p95 ${String(r.p95).padStart(5)}  p99 ${String(r.p99).padStart(5)}  max ${String(r.max).padStart(5)} ms  ${String(r.calls).padStart(4)} draws ${String(r.ktris).padStart(5)}k tris  scale ${r.scale}`,
    );
    out.textContent = `BENCH ${innerWidth}x${innerHeight} dpr ${devicePixelRatio.toFixed(2)}\n${rows.join('\n')}${extra ? '\n' + extra : ''}`;
  };

  // run the game un-paused without the menu; the camera is pinned after the normal camera update
  game.menu.hide();
  game.paused = false;
  game.input.onUnlock = () => {};
  const cc = game.cameraController;
  const origUpdate = cc.update.bind(cc);
  const cam = game.camera;
  const look = new THREE.Vector3();
  const base = new THREE.Vector3();
  let pose = null;
  let t0 = performance.now();
  cc.update = (...a) => {
    origUpdate(...a);
    if (!pose) return;
    // slow +-8 degree pan so the view (and culling) is not frozen
    const ang = Math.sin((performance.now() - t0) / 1600) * 0.14;
    cam.position.set(...pose.cam);
    base.set(...pose.look).sub(cam.position);
    look.copy(base).applyAxisAngle(THREE.Object3D.DEFAULT_UP, ang).add(cam.position);
    cam.lookAt(look);
  };
  const env = game.environment;
  const prevLock = env.lockHour;
  const prevRain = game.settings.rain;

  for (const q of qualities) {
    game.autoQuality = false;
    game.setQuality(q, false);
    if (game.drs) game.drs.enabled = drs;
    let first = true; // a quality switch recompiles shaders / reallocates targets: settle longer
    for (const raw of POSES) {
      if (poseFilter && !poseFilter.includes(raw.name)) continue;
      const p = resolvePose(game, raw);
      if (!p) continue;
      pose = p;
      env.lockHour = p.hour;
      env.hour = p.hour;
      env.setWeather(!!p.rain);
      env.rain = env.wetness = p.rain;
      env.refreshEnvironment();
      if (p.player) game.player.revive(new THREE.Vector3(...p.player), 0);
      t0 = performance.now();
      print(`running ${q} / ${p.name} ...`);
      await wait(first ? 3500 : 2200); // settle: streaming, shader warm-up, render-scale adaption
      first = false;
      const times = [];
      let last = performance.now();
      const start = last;
      game.renderer.info.render.calls = 0;
      await new Promise((resolve) => {
        const tick = () => {
          const now = performance.now();
          times.push(now - last);
          last = now;
          if (now - start < secs * 1000) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      times.sort((a, b) => a - b);
      const pct = (x) => +times[Math.min(times.length - 1, Math.floor(times.length * x))].toFixed(1);
      const info = game.renderer.info.render;
      results.push({
        quality: q,
        pose: p.name,
        fps: +(times.length / secs).toFixed(1),
        p50: pct(0.5),
        p95: pct(0.95),
        p99: pct(0.99),
        max: +times[times.length - 1].toFixed(1),
        calls: info.calls,
        ktris: Math.round(info.triangles / 1000),
        scale: +(game.renderScale ?? game.renderer.getPixelRatio()).toFixed(2),
      });
      print();
    }
  }
  pose = null;
  cc.update = origUpdate;
  env.lockHour = prevLock;
  env.setWeather(prevRain);
  console.table(results);
  window.__bench = results;
  print('done');
  return results;
}
