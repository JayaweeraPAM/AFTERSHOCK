# Aftershock

An original open-world crime sandbox for the browser, built with **Three.js** + **cannon-es** + **Vite** (vanilla JS).
Characters, vehicles, music and sound effects are third-party assets used under their own licences (see `THIRD_PARTY_NOTICES.md`).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
```

## Realism systems & tuning knobs

| What | Where | Knob |
| --- | --- | --- |
| Tone mapping / exposure | `src/Game.js` (renderer) | `toneMappingExposure` (ACES Filmic) |
| Bloom (only true emissives glow) | `src/world/PostProcessing.js` → `update()` | `strength`, `threshold` (day 1.4 / night ~1.05), `radius` |
| Colour grade, CA, grain, vignette | `PostProcessing.js` `GradeShader` | `uVignette`, CA `0.012`, grain `0.035`, split-tone tints |
| Wet roads: puddles vs damp asphalt | `src/world/WetSurface.js` | puddle mask `smoothstep(0.5, 0.64, …)`, damp roughness `wDamp`, reflection mix `k`, streak blur |
| Lamp light pools / haze cones | `src/world/City.js` `setNight()` | pool opacity, haze `uOpacity` |
| Fog / sky / night ambience | `src/world/Environment.js` | `fog.near/far`, `SKY.*` colours, `NIGHT_AMBIENT`, hemi/env intensities |
| Car body pitch/roll (squat, dive, lean) | `src/vehicles/Vehicle.js` `SUSP` | `pitch`, `roll`, `max`, `stiffness`, `damping` |
| Brake / reverse lights | `VehicleModel.setLights()` | brake flare intensity, smoothing |
| Tire smoke & skid marks | `Vehicle.sync()`, `src/world/SkidMarks.js` | slip threshold `3.8 m/s`, mark width/lifetime |
| Camera follow / aim | `src/player/CameraController.js` | damping rates, shoulder offset, FOV per speed, shake |
| Graphics presets | `src/Game.js` `QUALITY` | pixel ratio, shadows, reflections scale, post FX, rain density |
| Street props | `src/world/StreetProps.js` | placement slots / probabilities |

Per-frame code reuses scratch vectors/quaternions (no allocations in the vehicle/wheel/particle hot paths).

## Audio & soundtrack

Vehicle audio is **sample-driven** (`src/audio/`): a 7-layer engine (idle + low/mid/high RPM × on/off
throttle) pitched by RPM and crossfaded by RPM band and throttle load, a gearbox with shift clunks and torque
cut, exhaust pops on lift-off, tire screech (slip / locked brakes / handbrake), road roll + wet hiss, brake
squeal, metal scrape while grinding, velocity-scaled impacts, door/starter, horn (**H**), positional engine
voices for nearby traffic, distance-faded police siren, surface-aware footsteps (sidewalk / road / wet), and
ambience beds (city day/night, rain, crowd murmur that follows how many people are around you).

**Drop in real recordings:** see [`public/audio/README.md`](public/audio/README.md) for every file name
(`public/audio/cars/engine_mid_on.ogg`, `tire_screech.ogg`, …). Missing files fall back to procedural
placeholders built from combustion pulses, resonant noise and metallic partials (no oscillator buzz); the
console lists every missing path at startup. A master limiter plus per-sound voice caps prevent clipping.
**K** mutes all sound.

**Music:** drop `.mp3 / .ogg / .m4a / .wav` files into the `music/` folder and restart — they play as a shuffled
playlist. Radio widget top-left (⏮ ⏯ ⏭ + volume), keys **M** play/pause, **N** next, **B** previous, and
Music / Effects / Master volume sliders in the pause menu. The `music/` folder is git-ignored so your own
songs stay on your PC.

## Living world

- **Crowds:** up to 96 pooled pedestrians spawned in a ring around you (recycled, never re-allocated). Near
  ones update every frame, mid-range every 2nd, far ones every 4th; the cap drops automatically if frame time
  goes above ~24 ms and recovers when there's headroom (`PedestrianManager.setFrameTime`).
- **Activities:** pedestrians stop to browse shop windows, take phone calls, smoke, or loiter; in rain they walk
  faster and stop less. Gunfire, explosions, speeding cars and police make them break off and flee.
- **Conversations:** idle pedestrians who meet pair up, face each other, take turns talking (gesturing vs.
  nodding) and show short speech bubbles when you're within ~30 m. Lines react to rain, night and your wanted
  level (`src/npc/Chatter.js`). Danger interrupts both partners.

## Multiplayer (LAN / friends)

Up to 8 players per room. Each player owns their own character and car (client-authoritative); the first
player in a room is the **host** and shares the clock and weather. Traffic and pedestrians run locally on
every PC, but gunfire and explosions are shared, so every client's crowd reacts. Players can shoot each other.

**Easiest (one PC hosts the game):**
1. On the host PC: `npm run dev` (or `start.bat`). The room server is part of the dev server, so nothing else
   needs to run.
2. Every player opens `http://<host-PC-IP>:5173` (shown in the terminal) and starts or continues a game.
3. Esc → **🌐 Multiplayer** → type a name, use the same **Room** for everyone, and click **Join**. Leave
   **Server** empty.

**Separate room server:** `npm run mp-server` (port 7777, or `node server/mp-server.js 9000`). Players put
`ws://<server-IP>:7777` in **Server**. Health check: `http://<server-IP>:7777/health`.

If players can't connect, allow Node.js through the Windows firewall on private networks. On HTTPS
(`npm run phone`) the game connects with `wss://` automatically.

## Phone controller (steer by tilting your phone)

Your phone becomes a wireless controller over Wi-Fi: tilt it like a steering wheel, GAS/BRAKE pedals,
handbrake, exit; on foot a joystick, drag-to-look and fire/aim/jump buttons. It vibrates on crashes and hits.

1. PC and phone on the **same Wi-Fi**.
2. Start the game in phone mode (HTTPS — phones only allow tilt sensors on secure pages):
   ```bash
   npm run phone          # dev server, https://<your-PC-IP>:5173
   # or a production build:
   npm run phone:preview  # https://<your-PC-IP>:4173
   ```
3. On the PC open `https://localhost:5173`, click through the self-signed certificate warning
   (Advanced → Proceed), start the game.
4. Pause (**Esc**) → **📱 Phone Controller** → scan the QR code with the phone camera
   (or open the URL shown and type the 4-digit code).
5. On the phone accept the certificate warning, turn it **sideways**, tap **START**, allow motion access
   (iPhone asks), hold it level for calibration. **CENTER** re-calibrates; **TILT/TOUCH** switches to
   dragging the wheel instead.

Notes: `npm run dev` (plain HTTP) also works, but only with touch steering. If the phone can't connect,
allow Node.js through the Windows firewall on private networks. The relay is part of the Vite server
(`server/controllerRelay.js`), so a plain static host won't have it.

## Controls

| Key | Action |
| --- | --- |
| W A S D | Move |
| Shift | Sprint |
| Space | Jump |
| Mouse | Look (click the game to capture the mouse, Esc to release; you can also drag to look) |
| Mouse wheel | Camera zoom |
| F | Enter / exit vehicle (entering an occupied car steals it) |
| 1 / 2 / 3 | Fists / Pistol / SMG |
| Left mouse | Fire / punch |
| Right mouse | Aim (over-the-shoulder) |
| R | Reload (on foot) |
| T | Toggle fast time (x40) to preview the day/night cycle |
| G | Cycle graphics quality: Low / Medium / High / Ultra (saved) |
| Esc / P | Pause menu (save, load, settings) |

**In a vehicle:** W accelerate · S brake / reverse · A/D steer · Space handbrake (drift) · R flip upright · mouse to look around (camera re-centers behind the car).

## Features so far

- **Phase 1 — Core world:** procedurally generated 10×10 block city (roads with lane markings, crosswalks,
  sidewalks with curbs, instanced buildings with shader-generated windows that light up at night, street lights,
  parks with trees), day/night cycle with sky dome, stars, sun/moon shadows and fog, third-person camera with
  smoothing and wall collision, physics-driven humanoid player with walk/sprint/jump animation.

- **Phase 2 — Vehicles:** four procedural car types (sedan, compact, sports, van) on cannon-es RaycastVehicle
  physics with acceleration, braking/reverse, speed-sensitive steering and handbrake drifts; chase camera with
  speed FOV; collision damage → smoke → fire → explosion (with chain reactions and physics impulse);
  AI traffic that follows lanes, turns at intersections, obeys traffic lights and brakes for obstacles;
  parked cars; vehicles are streamed around the player to keep the count constant.

- **Phase 3 — NPCs + combat:** instanced pedestrians (6 draw calls for all of them) that walk sidewalk loops,
  wait for the lights and use crosswalks, flee from gunfire, crashes and speeding cars, and get flung by vehicles;
  traffic brakes for pedestrians; fists, pistol and SMG with hitscan shooting, spread/recoil, ammo and reloads,
  muzzle flash, tracers, blood and impact sparks; cash drops; player health/armor, damage from cars and
  explosions, WASTED screen and respawn at the hospital with a medical bill.

- **Phase 4 — Wanted system:** crimes (carjacking, hitting/shooting/killing people, attacking police, stealing
  police cars, gunfire near witnesses) add heat → 1–5 stars, but only when witnessed. Police cruisers (light bars,
  reinforced, interceptor tune) route through the street grid to you or your last known position, switch to direct
  pursuit and ramming with line of sight, shoot from the car at 3+ stars, and deploy officers when you're on foot.
  Officers chase, take aim and shoot; at 1 star (or 2 if you're not fighting back) they move in to arrest you →
  **BUSTED** (fine + half your spare ammo, released at the police station). 4–5 stars add SWAT vans with
  better-armed squads. Break line of sight and stay hidden to make the stars flash and drop one at a time.

- **Phase 5 — Missions + UI:** rotating canvas minimap (city layer, police, pickups, mission blips clamped to
  the edge, flashing wanted border, zooms out with speed); HUD with money, wanted stars, health/armor, weapon/ammo,
  objective line, mission timer and title cards; three missions started from yellow beacons — **Special Delivery**
  (van run against the clock), **Gold Rush** (steal a gold sports car, lose the cops, deliver it; payout depends on
  condition) and **Running Rat** (chase down and wreck a fleeing car); respawning health/armor pickups; title and
  pause menus (Esc/P) with Continue / Save / Load / New Game / graphics / controls; localStorage save with autosave
  after each mission.

- **Graphics upgrade:** procedural tileable textures (cracked asphalt, paving slabs, concrete, grass, worn road
  paint) with bump mapping and anisotropic filtering; facade shader with per-building window grids, frames,
  ledges, grime, reflective glass, storefronts and neon sign bands that light up at night; cornices and rooftop
  clutter; animated clouds; real-time sky reflections (PMREM env map) on glass and clear-coated car paint;
  post-processing (4x MSAA, bloom, color grade/vignette, GTAO on Ultra).

### Graphics quality

| Level | Pixel ratio | Shadows | Reflections | Post FX |
| --- | --- | --- | --- | --- |
| Low (integrated GPUs) | 0.75 render scale, no MSAA | 1024, trees don't cast | off | off |
| Medium | ≤1.25 | 2048 | on | MSAA + bloom + grade |
| High (default) | ≤1.5 | 4096 | on | MSAA + bloom + grade |
| Ultra | ≤2.0 | 4096 | on | + ambient occlusion (GTAO) |

If no level has been chosen, the game starts on **Low** when it detects an integrated GPU (Intel UHD/Iris,
AMD Radeon Graphics/Vega, Apple, mobile) and drops one level automatically when it measures under ~42 FPS.

See [TODO.md](TODO.md) for the roadmap, file layout and stubbed features.

## Debugging

`window.game` exposes the running `Game` instance in the browser console.

## Licence & credits

Source code: MIT (`LICENSE`). Third-party assets: `THIRD_PARTY_NOTICES.md`. Contributors: `CONTRIBUTORS.md`.
