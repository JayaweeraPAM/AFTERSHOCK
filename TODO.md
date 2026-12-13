# Streetline — roadmap & TODO

## Planned file structure

```
streetline/
├─ index.html
├─ README.md / TODO.md
└─ src/
   ├─ main.js                 bootstrap: create Game, start loop
   ├─ Game.js                 owns renderer, scene, physics, systems; main loop
   ├─ style.css
   ├─ utils/
   │  ├─ constants.js         city dimensions, collision groups, tuning
   │  ├─ math.js              seeded RNG, lerp/damp helpers
   │  └─ Input.js             keyboard / mouse / pointer-lock state
   ├─ world/
   │  ├─ Physics.js           cannon-es world wrapper, static colliders, raycasts
   │  ├─ City.js              procedural grid: roads, sidewalks, buildings, lights, parks
   │  ├─ buildingMaterial.js  instanced building shader (procedural windows, night glow)
   │  └─ Environment.js       day/night cycle, sky dome, stars, sun/moon light, fog
   ├─ player/
   │  ├─ Player.js            physics capsule, movement, sprint, jump
   │  ├─ PlayerModel.js       primitive humanoid + procedural walk animation
   │  └─ CameraController.js  third-person orbit/chase camera with collision
   ├─ vehicles/               Vehicle.js (RaycastVehicle + damage), VehicleModel.js, VehicleManager.js
   │                          (spawning/streaming), TrafficAI.js (lane-following driver)
   ├─ world/ (+P2)            RoadNetwork.js (lanes/turn paths), TrafficLights.js, Particles.js, Effects.js
   ├─ npc/                    Pedestrian.js (state machine), PedestrianManager.js (spawn/streaming, hit tests,
   │                          car impacts), PedestrianRenderer.js (instanced body parts)
   ├─ player/ (+P3)           Weapons.js (inventory, hitscan); world/Pickups.js (cash/health/armor)
   ├─ police/                 WantedSystem.js (heat/stars/evasion), PoliceManager.js (spawning, officers,
   │                          gunfire, arrests), PoliceDriver.js (grid routing, pursuit, ramming)
   ├─ missions/               MissionManager.js, Mission.js (base + helpers), DeliveryMission.js,
   │                          CarTheftMission.js, ChaseMission.js, FleeDriver.js
   ├─ utils/ (+P5)            SaveSystem.js (localStorage)
   └─ ui/                     Hud.js, Minimap.js, Menu.js (title/pause)
```

## Phase status

- [x] Phase 1 — Core world
- [x] Phase 2 — Vehicles
- [x] Phase 3 — NPCs + combat
- [x] Phase 4 — Wanted system
- [x] Phase 5 — Missions + UI
- [ ] Phase 6 — Polish

## Graphics notes

- Ground uses CC0 photo textures (Poly Haven, `public/textures/`, loaded by `world/TextureLibrary.js`; refresh with
  `node tools/fetch-polyhaven.mjs .cache/polyhaven <ids>` + `node tools/optimize-textures.mjs .cache/polyhaven public/textures`).
  Everything else is still generated on canvas at startup (`world/Textures.js`); a large-scale `macro` texture hides tiling.
- Post chain (`world/PostProcessing.js`): scene at a dynamic render scale -> cheap dual-filter bloom -> ONE grade + ACES +
  sRGB pass -> FXAA (Low/Medium) or MSAA 4x (High/Ultra). `utils/DynamicResolution.js` holds ~60 FPS by resizing only
  the internal targets (never the canvas).
- Height fog / aerial perspective replaces three's fog chunks globally (`world/AerialFog.js`): `scene.fog.near` = density,
  `scene.fog.far` = height falloff. Custom shaders that fade by fog call `aerialFogFactor()`.
- Reflection probes (`world/ReflectionProbe.js`) never allocate after start-up; the city cube renders one face per frame.
  The wet-road planar reflection only renders while the ground is wet.
- Facade style is per instance (`aStyle`: cell width, floor height, skin) so fins (`world/Facades.js`) line up with windows.
- World additions: flyovers + deck traffic (`world/Flyovers.js`), skybridges + monorail (`world/Skyways.js`), walk-in mall
  with escalators (`world/Mall.js`, block [4,5]), palms / red ornamentals / planters (`world/Trees.js`, `City._buildParks`).
- Benchmark: `?bench=1` (or `?bench=low,medium&poses=avenue,mall&secs=4`). Photo mode: `?shot=avenue&q=low&hour=18`.
- Mall has no shoppers yet (pedestrians only walk the sidewalk rings).
- Window glass needs a large shadow bias (normalBias 0.08) — smaller values cause sparkling acne in reflections.
- Facade shader ids use `flat` varyings + a sin-free hash; interpolated values caused per-pixel speckle.
- Characters use the shared jointed rig (`npc/HumanRig.js`): player = individual meshes, peds = 11 instanced meshes.
- Trees: 4 procedural variants (`world/Trees.js`) with vertex-shader wind; street trees on ~60% of blocks.
- Static colliders are merged into one compound body per city cell (`Physics.addStaticBox`).
- Cars are still untextured primitives.

## Phase 5 notes / gaps

- Saves store progress (money, health/armor, ammo, position, time, completed missions, stats) — not an in-progress
  mission, wanted level or the vehicle you're in.
- Missions are replayable; there is no mission chain/story, phone or contacts.
- Minimap has no route/GPS line to the objective.

## Phase 4 notes / gaps

- Police cars drive the road centre line (no lanes) and route via a Manhattan path over the grid (no A* / traffic avoidance).
- Officers on foot move in straight lines with wall sliding (no navmesh); they can get stuck behind building corners.
- No helicopters, roadblocks or spike strips; civilian traffic doesn't pull over for sirens.
- Police gunfire is resolved with a hit-chance roll (distance, target speed) rather than true ballistics against the player.
- Siren audio comes with Phase 6.

## Living world + multiplayer notes / gaps

- Multiplayer is client-authoritative (trusts clients): fine for friends on a LAN, not for public servers.
- Traffic, pedestrians, police and missions are per-client (not synced); remote players' wanted stars show
  on their name tags but police only chase their own player.
- Remote cars are visual only (no physics collision with your car yet).
- Speech bubbles are text only (no voice lines).

## Stubbed / deferred

- Street light poles have no colliders (visual only).
- Street lights are emissive meshes + additive light pools, not real dynamic lights (perf).
- Vehicle models are ~20 meshes each (~350–450 draw calls with 30 cars + shadows). Phase 6: merge/instance car parts.
- Traffic: AI cars only use the inner lane; left turns don't yield to oncoming traffic (occasional fender benders).
- Traffic AI does not react to the player's driving (no honking/swerving); hit AI cars just keep driving.
- No traffic light for the player to obey / no penalty for running reds.
- Wrecked cars keep their taillights lit.
- Pedestrians have no physics bodies: car impacts are resolved manually (box test), they don't collide with
  each other, and flung bodies can clip into buildings.
- No shooting from vehicles (drive-bys); no weapon/ammo pickups yet (cash only; health/armor pickup types exist).
- NPC drivers are not ejected when the player steals their car.
- Player gets damaged but not knocked down by car hits.
- Chunk loading: city is built once; buildings/marks are instanced so it is a handful of draw calls. Revisit in Phase 6.
