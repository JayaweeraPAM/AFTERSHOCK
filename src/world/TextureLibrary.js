import * as THREE from 'three';

// Photo-scanned CC0 PBR texture sets (Poly Haven, see public/textures/CREDITS.md), loaded once at startup.
// Each set: color (sRGB), normal (OpenGL), orm (R = AO, G = roughness, B = metalness).
// If a set fails to load, textureSet() returns null and the world falls back to the procedural textures.
const BASE = `${import.meta.env.BASE_URL}textures/`;
export const TEXTURE_SETS = ['asphalt_04', 'concrete_pavers_02', 'granite_tile', 'concrete_wall_008', 'floor_tiles_02'];
const KINDS = ['color', 'normal', 'orm'];
const loaded = {};

// Foliage maps (public/textures/foliage, built by tools/build-foliage.mjs from Poly Haven CC0 assets):
// photo leaf + grass-clump sprites with alpha, a park lawn and tiling bark.
const FOLIAGE = {
  leaves: true, // sRGB
  grass_clumps: true,
  lawn_color: true,
  lawn_normal: false,
  bark_color: true,
  bark_normal: false,
  palm_bark_color: true,
  palm_bark_normal: false,
};
const foliageMaps = {};

// THREE.Texture or null (callers keep their procedural fallback)
export function foliageMap(name) {
  return foliageMaps[name] || null;
}

export async function loadTextureSets(onProgress) {
  const loader = new THREE.TextureLoader();
  const total = TEXTURE_SETS.length * KINDS.length + Object.keys(FOLIAGE).length;
  let done = 0;
  await Promise.all([
    ...Object.entries(FOLIAGE).map(async ([name, srgb]) => {
      try {
        const t = await loader.loadAsync(`${BASE}foliage/${name}.webp`);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.name = `foliage/${name}`;
        foliageMaps[name] = t;
      } catch (e) {
        console.warn(`foliage texture ${name} failed to load; using procedural fallback`, e);
      }
      onProgress?.(++done / total);
    }),
    ...TEXTURE_SETS.flatMap((id) =>
      KINDS.map(async (kind) => {
        try {
          const t = await loader.loadAsync(`${BASE}${id}/${kind}.webp`);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.name = `${id}/${kind}`;
          (loaded[id] ||= {})[kind] = t;
        } catch (e) {
          console.warn(`texture ${id}/${kind} failed to load; using procedural fallback`, e);
        }
        onProgress?.(++done / total);
      }),
    ),
  ]);
}

// { color, normal, orm } or null when any map is missing
export function textureSet(id) {
  const s = loaded[id];
  return s && s.color && s.normal && s.orm ? s : null;
}

// Material maps for a set with its own repeat (clones share the GPU image).
// Returns params for MeshStandardMaterial ({ map, normalMap, roughnessMap, aoMap }) or null.
export function pbrMaps(id, repeat, anisotropy = 8, { ao = true } = {}) {
  const s = textureSet(id);
  if (!s) return null;
  const rx = Array.isArray(repeat) ? repeat[0] : repeat;
  const ry = Array.isArray(repeat) ? repeat[1] : repeat;
  const clone = (t) => {
    const c = t.clone();
    c.repeat.set(rx, ry);
    c.anisotropy = anisotropy;
    c.needsUpdate = true;
    return c;
  };
  const orm = clone(s.orm);
  return { map: clone(s.color), normalMap: clone(s.normal), roughnessMap: orm, ...(ao ? { aoMap: orm } : {}) };
}
