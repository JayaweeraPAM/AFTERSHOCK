# Texture credits

All sets below come from **Poly Haven** (https://polyhaven.com) and are released under **CC0 1.0**
(public domain, no attribution required; credited anyway). Downloaded as 1k JPG maps with
`tools/fetch-polyhaven.mjs`, re-encoded to 1024 px WebP with `tools/optimize-textures.mjs`
(`color` = diffuse, `normal` = OpenGL normal map, `orm` = AO / roughness / metalness).

| Folder | Poly Haven asset | Used for |
| --- | --- | --- |
| `asphalt_04/` | https://polyhaven.com/a/asphalt_04 | road surface |
| `concrete_pavers_02/` | https://polyhaven.com/a/concrete_pavers_02 | sidewalk pavers |
| `granite_tile/` | https://polyhaven.com/a/granite_tile | plazas / building forecourts |
| `concrete_wall_008/` | https://polyhaven.com/a/concrete_wall_008 | facade detail, flyover and pillar concrete |
| `floor_tiles_02/` | https://polyhaven.com/a/floor_tiles_02 | shopping mall floor |

## `foliage/` (built with `tools/fetch-polyhaven-maps.mjs` + `tools/build-foliage.mjs`, also Poly Haven, CC0 1.0)

| File | Poly Haven asset | Used for |
| --- | --- | --- |
| `leaves.webp` | https://polyhaven.com/a/island_tree_01 (leaf diffuse + alpha) | photo leaves composited into the tree leaf cards |
| `grass_clumps.webp` | https://polyhaven.com/a/grass_medium_01 (diffuse + alpha, clump strip) | 3D grass tufts on park lawns |
| `lawn_color.webp`, `lawn_normal.webp` | https://polyhaven.com/a/leafy_grass (colour nudged greener) | park lawn surface |
| `bark_color.webp`, `bark_normal.webp` | https://polyhaven.com/a/bark_brown_02 | tree trunks |
| `palm_bark_color.webp`, `palm_bark_normal.webp` | https://polyhaven.com/a/palm_tree_bark | palm trunks |
