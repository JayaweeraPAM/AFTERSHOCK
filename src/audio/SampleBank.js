// Sample bank: loads real recordings from public/audio/** (ogg / wav / mp3), caches decoded buffers,
// and falls back to procedural placeholders for anything missing. See public/audio/README.md.

export const AUDIO_ROOT = '/audio';
const EXTENSIONS = ['ogg', 'wav', 'mp3'];

// slot -> { path (without extension), use, loop, rpm (engine layers: rpm the recording was made at) }
export const SAMPLE_MANIFEST = {
  // engine layers (seamless loops). "on" = under load / throttle, "off" = coasting / engine braking
  engine_idle: { path: 'cars/engine_idle', loop: true, rpm: 900, use: 'Engine at idle (standing still, no throttle)' },
  engine_low_on: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'Low RPM under throttle' },
  engine_low_off: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'Low RPM off-throttle (coasting)' },
  engine_mid_on: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'Mid RPM under throttle' },
  engine_mid_off: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'Mid RPM off-throttle' },
  engine_high_on: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'High RPM under throttle (near redline)' },
  engine_high_off: { path: 'cars/engine_loop', loop: true, rpm: 2800, use: 'High RPM off-throttle (engine braking)' },
  // vehicle one-shots and loops
  shift: { path: 'cars/shift', use: 'Gear change clunk (on every upshift)' },
  backfire: { path: 'cars/backfire', use: 'Exhaust pop when lifting off at high RPM' },
  start: { path: 'cars/start', use: 'Engine start (entering a car)' },
  door: { path: 'cars/door', use: 'Car door open/close' },
  horn: { path: 'cars/horn', loop: true, use: 'Horn (held with H)' },
  tire_screech: { path: 'cars/tire_screech', loop: true, use: 'Tire squeal: drifting / lateral slip / locked brakes' },
  tire_roll: { path: 'cars/tire_roll', loop: true, use: 'Tire/road rolling noise (dry), volume follows speed' },
  tire_roll_wet: { path: 'cars/tire_roll_wet', loop: true, use: 'Tire hiss on wet roads (mixed in when raining)' },
  brake_squeal: { path: 'cars/brake_squeal', loop: true, use: 'Brake squeal on hard braking' },
  scrape: { path: 'cars/scrape', loop: true, use: 'Metal scrape while grinding along walls/cars' },
  impact_light: { path: 'cars/impact_light', use: 'Light collision / bump' },
  impact_heavy: { path: 'cars/impact_heavy', use: 'Heavy crash (glass + metal)' },
  // world
  siren: { path: 'world/siren', loop: true, use: 'Police siren (wail) loop' },
  gun_pistol: { path: 'weapons/gun_pistol', use: 'Pistol shot (optional — procedural shot used otherwise)' },
  gun_smg: { path: 'weapons/gun_smg', use: 'SMG shot (optional)' },
  explosion: { path: 'weapons/explosion_bomb', use: 'Explosion (main blast)' },
  explosion_car: { path: 'weapons/explosion_car', use: 'Burning-car burst layered on top of explosions' },
  // footsteps (short one-shots; a few % pitch variation is applied per step)
  footstep_concrete: { path: 'footsteps/footstep_concrete', use: 'Step on sidewalk / concrete' },
  footstep_asphalt: { path: 'footsteps/footstep_concrete', use: 'Step on road asphalt' },
  footstep_wet: { path: 'footsteps/footstep_wet', use: 'Step in water / wet ground (rain)' },
  // ambience loops (seamless)
  ambient_city: { path: 'ambience/city_day', loop: true, use: 'Distant city bed: traffic hum, horns far away' },
  ambient_night: { path: 'ambience/city_night', loop: true, use: 'Night city bed (quieter, optional)' },
  ambient_rain: { path: 'ambience/rain', loop: true, use: 'Rain loop (volume follows rain intensity)' },
  ambient_crowd: { path: 'ambience/crowd', loop: true, use: 'Crowd murmur near busy sidewalks (optional)' },
};

export class SampleBank {
  constructor(ctx, fallback = {}) {
    this.ctx = ctx;
    this.fallback = fallback;
    this.buffers = {}; // real recordings only
    this.missing = [];
    this.loaded = [];
  }

  get(slot) {
    return this.buffers[slot] || this.fallback[slot] || null;
  }

  isReal(slot) {
    return !!this.buffers[slot];
  }

  async _tryLoad(slot, def) {
    for (const ext of EXTENSIONS) {
      const url = `${AUDIO_ROOT}/${def.path}.${ext}`;
      try {
        const res = await fetch(url);
        // dev servers answer unknown paths with index.html (200): only accept real audio
        const type = res.headers.get('content-type') || '';
        if (!res.ok || type.includes('text/html')) continue;
        const data = await res.arrayBuffer();
        if (data.byteLength < 64) continue;
        this.buffers[slot] = await this.ctx.decodeAudioData(data);
        this.loaded.push(url);
        return true;
      } catch {
        /* try the next extension */
      }
    }
    return false;
  }

  async loadAll() {
    const entries = Object.entries(SAMPLE_MANIFEST);
    await Promise.all(
      entries.map(async ([slot, def]) => {
        if (!(await this._tryLoad(slot, def))) this.missing.push(`public${AUDIO_ROOT}/${def.path}.ogg`);
      }),
    );
    this.missing.sort();
    if (this.loaded.length) console.info(`[audio] loaded ${this.loaded.length} recording(s):`, this.loaded);
    if (this.missing.length) {
      console.info(
        `[audio] ${this.missing.length} sound slot(s) use procedural placeholders. Drop real recordings (.ogg/.wav/.mp3) at:\n  ` +
          this.missing.join('\n  ') +
          '\n(see public/audio/README.md)',
      );
    }
    return this;
  }
}
