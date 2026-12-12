# Streetline audio assets — drop-in guide

Put real recordings in these folders (mono or stereo, **.ogg** preferred, **.wav** and **.mp3** also work).
Use exactly these file names (without changing the folder). Anything missing automatically falls back to a
built-in procedural placeholder, and the browser console lists every missing path on startup:

```
[audio] N sound slot(s) use procedural placeholders. Drop real recordings (.ogg/.wav/.mp3) at: ...
```

Restart the game (or reload the page) after adding files.

## `cars/` — player car & traffic

| File | Loop? | When it plays | Recording tips |
| --- | --- | --- | --- |
| `engine_idle` | ✔ | Standing still, no throttle | ~900 RPM, steady, 2–6 s seamless loop |
| `engine_low_on` | ✔ | Low RPM, accelerating | recorded at **~2200 RPM** under load |
| `engine_low_off` | ✔ | Low RPM, coasting / engine braking | ~2200 RPM, throttle closed |
| `engine_mid_on` | ✔ | Mid RPM under throttle | **~4000 RPM** under load |
| `engine_mid_off` | ✔ | Mid RPM off-throttle | ~4000 RPM, throttle closed |
| `engine_high_on` | ✔ | High RPM under throttle | **~6000 RPM** (near redline) |
| `engine_high_off` | ✔ | High RPM off-throttle | ~6000 RPM, throttle closed |
| `shift` | | Every upshift (with a short torque cut) | gearbox clunk / dump valve |
| `backfire` | | Lifting off at high RPM (1–3 pops) | exhaust pop/crackle |
| `start` | | Getting into a car | starter crank + catch |
| `door` | | Entering / exiting a car | door open or close |
| `horn` | ✔ | Holding **H** in a car | steady horn tone |
| `tire_screech` | ✔ | Drifting, lateral slip, locked-wheel braking, handbrake | sustained squeal |
| `tire_roll` | ✔ | Driving on dry roads (volume follows speed) | road/tyre roar |
| `tire_roll_wet` | ✔ | Driving in rain (mixed in by wetness) | wet tyre hiss/spray |
| `brake_squeal` | ✔ | Hard braking at low/medium speed | brake pad squeal |
| `scrape` | ✔ | Grinding along walls / other cars | metal scrape |
| `impact_light` | | Light bumps and every collision | thud + metal tick |
| `impact_heavy` | | Hard crashes (and explosion debris) | big crunch + glass |

**Engine layers:** each layer is pitch-shifted by `currentRPM / recordedRPM` and crossfaded with the
neighbouring layers, so record (or trim) them at the RPMs above. "on" vs "off" layers blend by throttle
— full throttle sounds fuller/angrier, coasting is softer. Traffic cars reuse `engine_mid_off` as a
positional (3-D) voice.

## `world/`

| File | Loop? | When |
| --- | --- | --- |
| `siren` | ✔ | Police chasing you (volume by distance to the nearest cruiser) |

## `weapons/` (optional — procedural sounds are used otherwise)

| File | When |
| --- | --- |
| `gun_pistol` | Pistol shot (player and police) |
| `gun_smg` | SMG shot |
| `explosion` | Car / vehicle explosion |

## `footsteps/` (short one-shots, ~0.2 s, trimmed tight)

| File | When |
| --- | --- |
| `footstep_concrete` | Walking/running on sidewalks (also the fallback for the others) |
| `footstep_asphalt` | Walking on the road |
| `footstep_wet` | Any surface while it's raining / wet |

## `ambience/` (seamless loops, 20–60 s)

| File | Loop | When |
| --- | --- | --- |
| `city_day` | ✔ | Constant distant city bed (replaces the low noise rumble) |
| `city_night` | ✔ | Optional; crossfades in at night |
| `rain` | ✔ | Volume follows rain intensity (replaces the filtered noise) |
| `crowd` | ✔ | Optional murmur, louder the more pedestrians are within 25 m |

## Mixing notes

* Normalize recordings to about **-3 dBFS** peak; the game applies its own levels.
* Loops must be seamless (cut at zero crossings or crossfade the ends).
* Volumes: pause menu sliders (Master / Music / Effects), **K** mutes everything.
* A limiter on the master bus prevents clipping, and every one-shot type has a voice cap
  (e.g. max 3 impacts, 8 gunshots at once), so stacking events can't spike the gain.

Music for the radio lives separately in the project's `music/` folder.
