import * as THREE from 'three';
import { TIME } from '../utils/constants.js';
import { smoothstep, clamp } from '../utils/math.js';
import { ReflectionProbe } from './ReflectionProbe.js';

const WHITE = new THREE.Color(0xffffff);
const SKY = {
  // clear, saturated zenith over a bright, hazy horizon
  dayTop: new THREE.Color(0x1c5ac6),
  dayHorizon: new THREE.Color(0xc6dcee),
  duskTop: new THREE.Color(0x2c3a6b),
  duskHorizon: new THREE.Color(0xf08a4b),
  // neon-city night: deep indigo sky with a magenta glow from the streets on the horizon
  nightTop: new THREE.Color(0x05030f),
  nightHorizon: new THREE.Color(0x2b0f3d),
};
const RAIN_DAY_TOP = new THREE.Color(0x4a5564);
const RAIN_DAY_HORIZON = new THREE.Color(0x8a93a0);
const RAIN_NIGHT_HORIZON = new THREE.Color(0x241032);
const NIGHT_HOUR = 22.4;
const NIGHT_AMBIENT = new THREE.Color(0x8a6cc8);
const UP = new THREE.Vector3(0, 1, 0);
// daytime sky fill: soft blue-grey (shade also gets warm light bounced off sunlit walls, so pure sky blue
// made shaded streets read navy)
const DAY_FILL = new THREE.Color(0xc4cfdc);
const INDOOR_FILL = new THREE.Color(0xffe6cc); // warm mall lighting
// the sun's arc: peaks ~52 degrees high (long, dramatic shadows even at noon) and crosses the street
// grid diagonally so both street directions get sun / shade patterns
const SUN_ARC_Y = 0.8;
const SUN_ARC_Z = 0.62;
const SUN_AZIMUTH = 0.55;

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor;
  uniform float uNight; uniform float uDay; uniform float uTime; uniform float uCloudCover; uniform float uSat;
  varying vec3 vDir;
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * n2(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.5));
    // below the horizon: exactly the fog colour, so gaps past the end of a street blend in (no dark band)
    if (h < 0.0) col = uHorizon;
    float s = max(dot(d, uSunDir), 0.0);
    // atmospheric glow around the sun
    col += uSunColor * pow(s, 10.0) * 0.3 * (1.0 - uNight);

    float cloud = 0.0;
    if (h > 0.0) {
      vec2 uv = d.xz / (h + 0.3) * 0.7;
      vec2 wind = vec2(uTime * 0.006, uTime * 0.002);
      float c = fbm(uv * 1.6 + wind) * 0.75 + fbm(uv * 4.0 - wind * 1.7) * 0.25;
      cloud = smoothstep(0.62 - uCloudCover * 0.25, 0.85, c) * smoothstep(0.0, 0.18, h);
      float lightSide = clamp(0.6 + 0.6 * (c - 0.55) + pow(s, 6.0) * 0.6, 0.0, 1.4);
      vec3 dayCloud = mix(vec3(0.62, 0.66, 0.72), vec3(1.0, 0.98, 0.95), lightSide);
      dayCloud = mix(dayCloud, dayCloud * uSunColor * 1.3, (1.0 - smoothstep(0.0, 0.35, uSunDir.y)) * 0.7);
      vec3 nightCloud = uHorizon * 1.6 + vec3(0.012, 0.014, 0.02);
      col = mix(col, mix(nightCloud, dayCloud, uDay), cloud * 0.9);
    }
    // sun disc (dimmed by clouds)
    col += uSunColor * pow(s, 900.0) * 8.0 * (1.0 - uNight) * (1.0 - cloud * 0.85);
    // moon
    float m = max(dot(d, -uSunDir), 0.0);
    col += vec3(0.8, 0.85, 1.0) * (smoothstep(0.9993, 0.9996, m) * 1.6 + pow(m, 60.0) * 0.08) * uNight * (1.0 - cloud * 0.8);
    // (the lighting probe captures a less saturated sky: shade lit by pure sky blue read navy)
    col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, uSat);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// Day/night cycle: sky dome with clouds, stars, sun/moon light, hemisphere fill, fog,
// and a periodically refreshed PMREM environment map for reflections.
export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.hour = TIME.startHour;
    this.timeScale = 1;
    this.night = 0;
    this.day = 1;
    this.time = 0;
    this.sunDir = new THREE.Vector3();
    this.reflections = true;
    this._envTimer = 0;
    // city reflections for window glass: a PMREM cube of the city rendered near the camera
    this.cityReflections = false;
    this.cityRoots = new Set(); // scene children drawn into the city cube (the city group)
    this.cityMaterial = null; // building material (receives tCityEnv / uCityEnv)
    this._cityTimer = 0;
    this._cityPos = new THREE.Vector3(1e9, 0, 0);

    // height fog (world/AerialFog.js): near = haze density at street level, far = height falloff
    scene.fog = new THREE.Fog(0xb4d3ec, 0.0025, 0.015);

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a3530, 1);
    scene.add(this.hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    // generous bias: acne on the glossy window glass shows up as sparkling speckles
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.08;
    scene.add(sun, sun.target);
    this.sun = sun;
    this.setShadowRange(70);

    this._buildSky();
    this._buildStars();

    this.top = new THREE.Color();
    this.horizon = new THREE.Color();

    // environment map from a sky-only scene
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(this.sky.geometry, this.sky.material);
    this.envScene.add(envSky);
    this.envGround = new THREE.Mesh(
      new THREE.CircleGeometry(500, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x222222 }),
    );
    this.envGround.position.y = -2;
    this.envScene.add(this.envGround);
    // persistent probes: no render-target allocation after start-up (allocations caused frame spikes)
    this.skyProbe = new ReflectionProbe(renderer, this.pmrem, { size: 256, near: 0.1, far: 1000 });
    this.cityProbe = new ReflectionProbe(renderer, this.pmrem, { size: 256, near: 0.5, far: 900 });
    this._origin = new THREE.Vector3();
    this.cityInterval = 8; // seconds between city reflection refreshes (also refreshed after moving 60 m)
  }

  setShadowRange(s) {
    if (this._shadowRange === s) return;
    // wide ranges (title-screen aerials) also pull the sun back so tall towers stay inside the frustum
    this._sunDist = Math.max(220, s * 1.2);
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: this._sunDist + s * 1.6 + 200 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this._shadowRange = s;
  }

  setShadowMapSize(size) {
    const sh = this.sun.shadow;
    if (sh.mapSize.x === size) return;
    sh.mapSize.set(size, size);
    if (sh.map) {
      sh.map.dispose();
      sh.map = null;
    }
  }

  _buildSky() {
    this.skyUniforms = {
      uTop: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
      uNight: { value: 0 },
      uDay: { value: 1 },
      uTime: { value: 0 },
      uCloudCover: { value: 0.5 },
      uSat: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), mat);
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
  }

  _buildStars() {
    const n = 1800;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * Math.PI * 2;
      const v = Math.acos(Math.random() * 0.95);
      pos[i * 3] = Math.sin(v) * Math.cos(u) * 560;
      pos[i * 3 + 1] = Math.cos(v) * 560;
      pos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * 560;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 1.6,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.renderOrder = -999;
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  get clockString() {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  refreshEnvironment() {
    this._envTimer = 0;
  }

  // Sky lighting probe: the first capture is done at once; refreshes render one cube face per frame
  // (a full 6-face capture + pre-filter in one frame was a periodic hitch on integrated GPUs).
  _updateEnvMap(dt) {
    const probe = this.skyProbe;
    const sky = this.skyUniforms.uSat;
    if (!probe.ready) {
      this.envGround.material.color.copy(this.horizon).multiplyScalar(0.25);
      sky.value = 0.45; // (the lighting probe sees a less saturated sky)
      probe.renderAll(this.envScene, this._origin);
      sky.value = 1;
      this.scene.environment = probe.texture;
      this._envTimer = 4;
      return;
    }
    if (!probe.busy) {
      this._envTimer -= dt;
      if (this._envTimer > 0) return;
      // refresh more often while time is fast-forwarded
      this._envTimer = this.timeScale > 1 ? 0.5 : this.reflections ? 4 : 10;
      this.envGround.material.color.copy(this.horizon).multiplyScalar(0.25);
      probe.start(this._origin);
    }
    probe.step(this.envScene, () => (sky.value = 0.45), () => (sky.value = 1));
  }

  // weather: rainTarget 0/1, wetness follows rain (dries slowly)
  setWeather(raining) {
    this.rainTarget = raining ? 1 : 0;
  }

  update(dt, focus, camera) {
    this.time += dt;
    // fixed time-of-day modes: ease toward the locked hour (shortest way around the clock)
    const lock = this.lockHour ?? (this.lockNight ? NIGHT_HOUR : null);
    if (lock !== null) {
      let d = lock - this.hour;
      if (d > 12) d -= 24;
      if (d < -12) d += 24;
      this.hour = (this.hour + d * Math.min(1, dt * 1.5) + 24) % 24;
    }
    if (lock === null) this.hour = (this.hour + (dt * this.timeScale * 24) / TIME.dayLengthSeconds) % 24;
    this.rainTarget ??= 1;
    this.rain = this.rain ?? this.rainTarget;
    this.rain += Math.sign(this.rainTarget - this.rain) * Math.min(Math.abs(this.rainTarget - this.rain), dt * 0.25);
    this.wetness = this.wetness ?? this.rain;
    this.wetness = this.rain > this.wetness ? Math.min(this.rain, this.wetness + dt * 0.2) : Math.max(this.rain, this.wetness - dt * 0.015);
    const rain = this.rain;

    const a = ((this.hour - 6) / 24) * Math.PI * 2;
    this.sunDir.set(Math.cos(a), Math.sin(a) * SUN_ARC_Y, SUN_ARC_Z).normalize().applyAxisAngle(UP, SUN_AZIMUTH);
    const y = this.sunDir.y;
    const day = smoothstep(-0.08, 0.22, y);
    const dusk = clamp(1 - Math.abs(y) / 0.3, 0, 1) * (1 - rain * 0.7);
    this.day = day;
    this.night = 1 - smoothstep(-0.12, 0.08, y);

    const top = this.top.copy(SKY.nightTop).lerp(SKY.dayTop, day);
    top.lerp(SKY.duskTop, dusk * 0.5);
    top.lerp(RAIN_DAY_TOP, rain * day * 0.8);
    this.horizon.copy(SKY.nightHorizon).lerp(RAIN_NIGHT_HORIZON, rain).lerp(SKY.dayHorizon, day).lerp(SKY.duskHorizon, dusk * 0.65);
    this.horizon.lerp(RAIN_DAY_HORIZON, rain * day * 0.8);
    const u = this.skyUniforms;
    u.uTop.value.copy(this.top);
    u.uHorizon.value.copy(this.horizon);
    u.uSunDir.value.copy(this.sunDir);
    u.uNight.value = this.night;
    u.uDay.value = day;
    u.uTime.value = this.time + this.hour * 50;
    u.uCloudCover.value = 0.22 + rain * 0.78; // fair-weather cumulus; overcast in rain
    this.scene.fog.color.copy(this.horizon);
    // aerial perspective: light haze by day (thicker at dusk / in rain); the haze layer hugs the streets
    // indoor (camera inside the mall, 0..1, eased): almost no haze, warm softer fill
    this.indoor = (this.indoor || 0) + ((this.indoorTarget ? 1 : 0) - (this.indoor || 0)) * Math.min(1, dt * 3);
    this.scene.fog.near = (0.0019 + dusk * 0.0008 + rain * 0.0055 + this.night * 0.0004) * (1 - 0.85 * this.indoor);
    this.scene.fog.far = 0.015 - rain * 0.006;
    this.starMat.opacity = this.night * 0.9 * (1 - rain);

    // key light: sun by day, moon by night
    const sun = this.sun;
    if (y > -0.05) {
      // strong, warm sun: sunlit faces pop against cooler, sky-lit shade
      sun.intensity = 4.1 * day * (1 - rain * 0.7);
      sun.color.setRGB(1, 0.52 + 0.43 * smoothstep(0, 0.4, y), 0.3 + 0.56 * smoothstep(0, 0.5, y));
      this._lightDir = this.sunDir;
    } else {
      this._moonDir = (this._moonDir || new THREE.Vector3()).copy(this.sunDir).negate();
      sun.intensity = 0.8 * smoothstep(0.05, 0.3, this._moonDir.y) * (1 - rain * 0.4);
      sun.color.set(0x9a90ff);
      this._lightDir = this._moonDir;
    }
    u.uSunColor.value.copy(sun.color);
    // snap the shadow camera to texels to avoid shimmering while moving
    const texel = (this._shadowRange * 2) / sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    sun.target.position.set(fx, 0, fz);
    sun.position.set(fx, 0, fz).addScaledVector(this._lightDir, this._sunDist || 220);

    const envOn = !!this.scene.environment;
    // daytime fill: shaded facades get plenty of sky light (they were far too dark)
    // night: enough neutral fill that faces / clothes / shaded streets don't crush to black
    // (day fill is low on purpose: contrast between sun and shade; the env map adds sky-coloured fill)
    this.hemi.intensity = envOn ? 0.22 + 1.0 * day + 0.9 * this.night + rain * day * 0.2 : 1.0 + 0.8 * day + 0.3 * this.night;
    this.hemi.groundColor.setHex(0x8a7f70).lerp(NIGHT_AMBIENT, this.night * 0.25);
    // night ambient picks up the purple city glow
    this.hemi.color.copy(this.top).lerp(WHITE, envOn ? 0.68 : 0.4 + 0.25 * this.night).lerp(DAY_FILL, day * 0.75).lerp(NIGHT_AMBIENT, this.night * 0.55);
    this.scene.environmentIntensity = (0.4 + 0.3 * day) * (1 - 0.35 * this.indoor);
    if (this.indoor > 0.001) {
      // bright, warm, even mall lighting (day or night)
      this.hemi.color.lerp(INDOOR_FILL, this.indoor * 0.8);
      this.hemi.groundColor.lerp(INDOOR_FILL, this.indoor * 0.5);
      this.hemi.intensity += (1.7 - this.hemi.intensity) * this.indoor;
    }

    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this._updateEnvMap(dt);
    this._updateCityEnv(dt, camera);
  }

  _updateCityEnv(dt, camera) {
    const u = this.cityMaterial?.userData.uniforms;
    if (!u) return;
    const probe = this.cityProbe;
    if (!this.cityReflections) {
      u.uCityEnv.value = 0;
      probe.face = -1;
      return;
    }
    // one cube face per frame (6 frames per refresh), then pre-filter: no multi-render frame spikes
    if (!probe.busy) {
      this._cityTimer -= dt;
      const moved = this._cityPos.distanceToSquared(camera.position) > 60 * 60;
      if (this._cityTimer > 0 && !moved && probe.ready) return;
      this._cityTimer = this.timeScale > 1 ? 1.5 : this.cityInterval;
      this._cityPos.copy(camera.position);
      const pos = this._cityProbe || (this._cityProbe = new THREE.Vector3());
      pos.set(camera.position.x, Math.max(camera.position.y + 4, 9), camera.position.z);
      probe.start(pos);
    }
    // only the sky, stars, lights and the city itself (no characters, vehicles, rain, particles)
    const hidden = (this._hidden ||= []);
    const done = probe.step(
      this.scene,
      () => {
        for (const o of this.scene.children) {
          if (!o.visible || o.isLight || o === this.sky || o === this.stars || this.cityRoots.has(o)) continue;
          o.visible = false;
          hidden.push(o);
        }
      },
      () => {
        for (const o of hidden) o.visible = true;
        hidden.length = 0;
      },
    );
    if (done || probe.ready) {
      u.tCityEnv.value = probe.texture;
      u.uCityEnv.value = 1;
    }
  }
}
