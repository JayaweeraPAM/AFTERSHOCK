# Player character models

Optimized from the three.js example assets (https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf),
originals kept in `assets-src/`. Rebuild with `npm run characters` (tools/optimize-characters.mjs).

| File | Source | Origin |
|---|---|---|
| soldier.glb  | Soldier.glb        | Mixamo character + Idle/Walk/Run motion capture |
| michelle.glb | Michelle.glb       | Mixamo character |
| rpm.glb      | readyplayer.me.glb | Ready Player Me avatar |

Mixamo assets are royalty-free for use in games (Adobe Mixamo terms). Check the Ready Player Me terms
before shipping commercially. Each file contains LOD0 (full), LOD1 (~35%) and LOD2 (~10%) meshes that
share one skeleton, with WebP textures at max 1024 px.

## Microsoft Rocketbox avatars (24 pedestrians / player looks)

`male_adult_*`, `female_adult_*`, `female_party_*`, `business_*`, `sports_*`, `chef_female_01`, `delivery_male_01`,
`medical_female_01`, `construction_male_01` — from the Microsoft Rocketbox Avatar Library,
https://github.com/microsoft/Microsoft-Rocketbox — **MIT License**, Copyright (c) Microsoft Corporation
(full text: `assets-src/characters/rocketbox/LICENSE.txt`).

Pipeline: originals (FBX + TGA) in `assets-src/characters/rocketbox/<Name>/` → `npm run rocketbox`
(tools/convert-rocketbox.mjs: Biped → Mixamo bone names, rest pose baked Y-up, PBR materials, hair as alpha mask)
→ `npm run characters` (1024 px WebP textures, LOD1/LOD2 meshes).
