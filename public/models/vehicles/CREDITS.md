# Vehicle models

Rebuilt with `npm run vehicles` (tools/optimize-vehicles.mjs) from the originals in `assets-src/vehicles/`.

| File | Original asset | Source | Licence |
|---|---|---|---|
| concept.glb | "Car Concept" (glTF-Binary) | Khronos glTF-Sample-Assets, https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept (based on a public-domain Sketchfab model by Unity Fan) | CC-BY 4.0 — credit: Khronos Group / glTF-Sample-Assets contributors |
| sedan, sedan-sports, hatchback-sports, suv, suv-luxury, truck, truck-flat, van, delivery, delivery-flat, taxi, police, ambulance, firetruck, garbage-truck, race, race-future (.glb) | Car Kit 3.1 | Kenney, https://kenney.nl/assets/car-kit | CC0 1.0 (public domain) |

Optimisation: Car Concept textures converted to WebP (max 1024 px) and geometry meshopt-compressed
(11.5 MB -> 3.3 MB); LOD1/LOD2 (no interior, ~35% / ~12% triangles) are generated at load time.
Kenney models pruned/deduplicated (17 models, 1.7 MB).

**leopard2a6.glb** — "Leopard 2 A6" by buh-late, Sketchfab https://sketchfab.com/3d-models/leopard-2-a6-7cb23d5322df4b409a880de635826067, licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Modified: textures converted to WebP, geometry meshopt-compressed, LODs generated at load time; turret / gun / tracks / wheels animated in-game.
