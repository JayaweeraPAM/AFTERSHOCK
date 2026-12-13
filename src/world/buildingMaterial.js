import * as THREE from 'three';

// MeshStandardMaterial patched with a procedural facade for instanced box buildings:
// per-building window style (grid fitted to each facade), frames, floor ledges, pilasters,
// grime, reflective glass, ground-floor storefronts with neon signs, gravel roofs,
// and windows/shops/signs that light up at night. Works with per-instance color.
//
// Per-instance facade style (InstancedBufferAttribute `aStyle`, decided in City._layout so that add-on
// geometry like vertical fins can line up with the window grid):
//   x = target window-cell width (m), y = floor height (m), z = skin (0 punched windows, 1 curtain wall,
//   2 ribbon windows), w = unused.  Missing attribute -> sensible defaults.
// detail: optional { color, normal } photo textures (concrete) blended onto walls up close.
export const FACADE_MARGIN = 0.7; // must match the shader
export const FACADE_GROUND = 4.6; // ground-floor (shop) height
export function facadeCells(faceLen, target) {
  const usable = Math.max(faceLen - FACADE_MARGIN * 2, 1);
  const n = Math.max(1, Math.floor(usable / target + 0.5));
  return { n, cellW: usable / n };
}

export function createBuildingMaterial(detail = null) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 });
  // tCityEnv: pre-filtered (PMREM) cube of the surrounding city, rendered near the camera — the glass
  // reflects it (other towers, neon, billboards). uCityEnv = 0 falls back to the sky-only scene env map.
  const uniforms = {
    uNight: { value: 0 },
    tCityEnv: { value: null },
    uCityEnv: { value: 0 },
    tWallColor: { value: detail?.color || null },
    tWallNormal: { value: detail?.normal || null },
  };
  mat.userData.uniforms = uniforms;
  // GLASS_INTERIOR: parallax rooms behind the windows (off on Low)
  mat.defines = { GLASS_INTERIOR: 1, ...(detail ? { WALL_DETAIL: 1 } : {}) };
  mat.userData.setGlassInterior = (on) => {
    const want = on ? 1 : 0;
    if ((mat.defines.GLASS_INTERIOR ?? 0) === want) return;
    if (on) mat.defines.GLASS_INTERIOR = 1;
    else delete mat.defines.GLASS_INTERIOR;
    mat.needsUpdate = true;
  };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniforms.uNight;
    shader.uniforms.tCityEnv = uniforms.tCityEnv;
    shader.uniforms.uCityEnv = uniforms.uCityEnv;
    shader.uniforms.tWallColor = uniforms.tWallColor;
    shader.uniforms.tWallNormal = uniforms.tWallNormal;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBWorldPos;
        varying vec3 vBWorldNormal;
        flat varying vec3 vBCenter; // flat: identical for every pixel of a building (no interpolation jitter)
        flat varying vec3 vBSize;
        flat varying vec4 vBStyle;
        #ifdef USE_INSTANCING
          attribute vec4 aStyle;
        #endif`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 bwp = vec4(transformed, 1.0);
          vec3 bn = objectNormal;
          #ifdef USE_INSTANCING
            bwp = instanceMatrix * bwp;
            bn = mat3(instanceMatrix) * bn;
            vBCenter = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
            vBSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vBStyle = aStyle;
          #else
            vBCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            vBSize = vec3(1.0);
            vBStyle = vec4(0.0);
          #endif
          bwp = modelMatrix * bwp;
          vBWorldPos = bwp.xyz;
          vBWorldNormal = normalize(mat3(modelMatrix) * bn);
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        varying vec3 vBWorldPos;
        varying vec3 vBWorldNormal;
        flat varying vec3 vBCenter;
        flat varying vec3 vBSize;
        flat varying vec4 vBStyle;
        uniform sampler2D tWallColor;
        uniform sampler2D tWallNormal;
        // sin-free hashes: stable for large inputs on every GPU
        float bHash(vec3 p) {
          p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)) * 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float bHash2(vec2 p) {
          p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113));
          return fract(p.x * p.y * (p.x + p.y));
        }
        float bNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          float a = bHash2(i), b = bHash2(i + vec2(1.0, 0.0)), c = bHash2(i + vec2(0.0, 1.0)), d = bHash2(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float bBox(vec2 f, vec2 lo, vec2 hi, vec2 aa) {
          vec2 s = smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
          return s.x * s.y;
        }
        uniform samplerCube tCityEnv;
        uniform float uCityEnv;
        // Interior mapping: the window pane at (o.xy) on the front face (z = 0) of a unit room box
        // [0,1]^2 x [0,1]; d = view ray in room units (d.z > 0 = into the building).
        // Returns the room colour (unlit albedo) and, in .w, how much ceiling light reaches that point.
        vec4 bRoom(vec2 o, vec3 d, float h, float shop) {
          vec3 p0 = vec3(o, 0.0);
          vec3 tb = (step(0.0, d) - p0) / d;
          float t = min(min(tb.x, tb.y), tb.z);
          vec3 p = p0 + d * t;
          vec3 wallC = 0.55 + 0.35 * cos(6.2831 * (h + vec3(0.0, 0.1, 0.2)));   // pastel wall paint
          wallC = mix(wallC, vec3(0.8, 0.78, 0.74), 0.55);
          vec3 c; float light;
          if (t == tb.z) {          // back wall (with furniture / shelves in shops)
            c = wallC * 0.85;
            float furn = step(p.y, mix(0.32, 0.45, fract(h * 7.3))) * step(0.15 + 0.3 * fract(h * 3.1), p.x) * step(p.x, 0.55 + 0.4 * fract(h * 5.7));
            c = mix(c, vec3(0.22, 0.17, 0.13), furn * (1.0 - shop));
            float shelves = step(0.5, fract(p.y * 4.0)) * step(p.y, 0.8) * step(0.08, p.x) * step(p.x, 0.92);
            c = mix(c, vec3(0.35, 0.3, 0.27), shelves * shop * 0.7);
            light = 0.55 + 0.45 * p.y;
          } else if (t == tb.y) {
            if (d.y > 0.0) { c = vec3(0.86); light = 1.0 + 0.6 * smoothstep(0.35, 0.0, length(p.xz - vec2(0.5, 0.55))); } // ceiling + lamp
            else {           // floor (wood / carpet), darker toward the window
              c = mix(vec3(0.32, 0.24, 0.17), vec3(0.28, 0.28, 0.3), step(0.5, fract(h * 11.0)));
              c *= 0.85 + 0.15 * step(0.5, fract(p.x * 6.0 + step(0.5, fract(p.z * 3.0)) * 0.5));
              light = 0.45 + 0.4 * p.z;
            }
          } else {                  // side walls
            c = wallC * 0.7;
            light = 0.5 + 0.3 * p.y;
          }
          // soft depth darkening (rooms recede)
          c *= 1.0 - 0.35 * p.z;
          return vec4(c, light);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float bGlass = 0.0;
        vec3 bEmit = vec3(0.0);
        vec3 bTilt = vec3(0.0);   // per-pane glass normal tilt (world space)
        vec3 bWallN = vec3(0.0);  // wall detail normal offset (world space)
        float bRough = 0.85;      // glass roughness
        float bMirror = 1.0;      // reflection strength (curtain-wall towers are more mirror-like)
        vec3 bGlassTint = vec3(1.0);
        {
          // boxes are axis aligned: snap the interpolated normal to an exact axis so the
          // per-window hashes below don't flicker from tiny float differences
          vec3 nn = vBWorldNormal;
          vec3 an = abs(nn);
          vec3 n = an.x > an.y && an.x > an.z ? vec3(sign(nn.x), 0.0, 0.0)
                 : an.z > an.y ? vec3(0.0, 0.0, sign(nn.z)) : vec3(0.0, sign(nn.y), 0.0);
          vec3 bid = floor(vBCenter * 4.0 + 0.5) * 0.25;
          float id1 = fract(bHash(bid * 0.37 + 1.3) + 0.0);
          float id2 = bHash(bid * 0.71 + 4.1);
          float id3 = bHash(bid * 0.53 + 9.7);
          float id4 = bHash(bid * 0.29 + 2.9);
          float baseY = vBCenter.y - vBSize.y * 0.5;
          float yRel = vBWorldPos.y - baseY;
          if (abs(n.y) < 0.5) {
            bool spansX = abs(n.z) > 0.5;
            float faceLen = spansX ? vBSize.x : vBSize.z;
            float local = (spansX ? vBWorldPos.x - vBCenter.x : vBWorldPos.z - vBCenter.z) + faceLen * 0.5;
            // style from the instance (City._layout); hash-based fallback when the attribute is missing
            float skin = vBStyle.y > 0.5 ? vBStyle.z : step(0.8, id4);
            float curtain = step(0.5, skin) * step(skin, 1.5);
            float ribbon = step(1.5, skin);
            float floorH = vBStyle.y > 0.5 ? vBStyle.y : mix(3.1, 3.9, id1);
            float groundH = 4.6;
            float margin = 0.7;
            float usable = max(faceLen - margin * 2.0, 1.0);
            float cellTarget = vBStyle.x > 0.5 ? vBStyle.x : mix(1.8, 3.6, id2);
            float nCells = max(1.0, floor(usable / cellTarget + 0.5));
            float cellW = usable / nCells;
            vec2 uv = vec2((local - margin) / cellW, (yRel - groundH) / floorH);
            vec2 f = fract(uv);
            vec2 cellId = floor(uv);
            vec2 aa = fwidth(uv) * 1.2;
            float floors = floor((vBSize.y - groundH - 0.8) / floorH);
            float inFace = step(0.0, uv.x) * step(uv.x, nCells) * step(0.0, uv.y) * step(uv.y, floors);
            // ribbon windows: continuous horizontal glass bands between solid spandrels
            float wx = mix(mix(mix(0.45, 0.84, id3), 0.95, curtain), 1.0, ribbon);
            float wy = mix(mix(mix(0.48, 0.7, id1), 0.88, curtain), mix(0.5, 0.62, id3), ribbon);
            vec2 lo = vec2((1.0 - wx) * 0.5, mix(0.2, 0.06, curtain));
            vec2 hi = vec2(1.0 - (1.0 - wx) * 0.5, lo.y + wy);
            float win = bBox(f, lo, hi, aa) * inFace;
            float frame = max(bBox(f, lo - 0.045, hi + 0.045, aa) * inFace - win, 0.0);
            // fade the grid to its average coverage in the distance to avoid moire
            float far = smoothstep(0.2, 0.55, max(aa.x, aa.y));
            win = mix(win, wx * wy * inFace * 0.85, far);
            frame *= 1.0 - far;

            // wall detail: fine noise, vertical grime streaks, floor ledges, edge pilasters
            vec2 fineUv = vec2(local, yRel) * 1.3;
            float fineFade = 1.0 - smoothstep(0.15, 0.5, max(fwidth(fineUv.x), fwidth(fineUv.y)));
            float fine = mix(0.5, bNoise(fineUv), fineFade);
            float streak = bNoise(vec2(local * 0.9, yRel * 0.05) + id1 * 50.0);
            vec3 wall = diffuseColor.rgb * (0.86 + 0.2 * fine);
            wall *= mix(1.0, 0.72, streak * (0.35 + 0.65 * smoothstep(10.0, 0.0, yRel)));
            float ledge = (1.0 - smoothstep(0.0, 0.07 + aa.y, f.y)) * step(0.0, uv.y) * step(uv.y, floors + 0.5) * (1.0 - curtain) * (1.0 - far);
            wall *= 1.0 + ledge * 0.28;
            float pilaster = 1.0 - step(margin * 0.6, local) * step(local, faceLen - margin * 0.6);
            wall *= 1.0 - pilaster * 0.14;
            wall = mix(wall, wall * 0.75, curtain * 0.5);
            #ifdef WALL_DETAIL
            {
              // photo concrete up close (per-building offset so walls don't line up), faded out with distance
              vec2 duv = vec2(local, yRel) / 3.2 + vec2(id1, id2) * 7.0;
              float dFade = 1.0 - smoothstep(0.012, 0.04, max(fwidth(duv.x), fwidth(duv.y)));
              if (dFade > 0.0) {
                vec3 dc = texture2D(tWallColor, duv).rgb;
                float dl = dot(dc, vec3(0.2126, 0.7152, 0.0722));
                wall *= mix(1.0, clamp(dl / 0.42, 0.6, 1.4), dFade * 0.75);
                vec3 dn = texture2D(tWallNormal, duv).xyz * 2.0 - 1.0;
                vec3 tangentW = spansX ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0); // (+u = +x / +z on every face)
                bWallN = (tangentW * dn.x + vec3(0.0, 1.0, 0.0) * dn.y) * 0.6 * dFade;
              }
            }
            #endif

            float wh = bHash(vec3(cellId, id1 * 97.0 + n.x * 3.0 + n.z * 5.0));
            float wh2 = bHash(vec3(cellId * 1.31, id2 * 53.0 + n.x * 7.0 + n.z * 11.0));
            vec3 tangent = spansX ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
            // curtain-wall towers: blue / green / bronze / silver tinted mirror glass
            vec3 tintC = id3 < 0.3 ? vec3(0.55, 0.75, 1.0) : id3 < 0.55 ? vec3(0.6, 0.95, 0.85)
                       : id3 < 0.8 ? vec3(1.0, 0.8, 0.6) : vec3(0.9, 0.93, 0.97);
            bGlassTint = mix(vec3(0.92, 0.96, 1.0), tintC, curtain);
            bMirror = mix(1.0, 1.9, curtain);
            vec3 glassCol = mix(vec3(0.05, 0.07, 0.09), vec3(0.09, 0.12, 0.14), wh) * mix(vec3(1.0), tintC, curtain);
            // panes are never perfectly flat: small random tilt per pane (+ a slight bow on towers)
            bTilt = (tangent * (wh - 0.5) + vec3(0.0, wh2 - 0.5, 0.0)) * mix(0.035, 0.02, curtain)
                  + (tangent * (f.x - 0.5) + vec3(0.0, f.y - 0.5, 0.0)) * 0.03 * curtain;
            bTilt *= 1.0 - far;
            // smudges: rougher near the bottom / edges of a pane, varied per pane
            float edgeD = min(min(f.x - lo.x, hi.x - f.x), min(f.y - lo.y, hi.y - f.y));
            bRough = 0.045 + 0.05 * wh2 + 0.08 * smoothstep(0.08, 0.0, edgeD) + 0.05 * bNoise(vec2(local, yRel) * 3.0) * (1.0 - far);

            // rooms behind the glass (interior mapping)
            vec3 V = normalize(vBWorldPos - cameraPosition);
            float roomH = bHash(vec3(cellId * 0.77, id1 * 13.0 + n.x * 5.0 + n.z * 3.0));
            vec4 room = vec4(glassCol, 0.0);
            float blind = 0.0;
            #ifdef GLASS_INTERIOR
            if (win > 0.001 && far < 0.99) {
              vec3 d = vec3(dot(V, tangent) / cellW, V.y / floorH, -dot(V, n) / 3.2);
              d = sign(d) * max(abs(d), vec3(1e-4));
              room = bRoom(f, d, roomH, 0.0);
              // blinds pulled down part of the way in some windows
              float bl = step(0.6, wh2) * fract(wh2 * 7.0) * 0.7;
              blind = step(1.0 - bl, (f.y - lo.y) / (hi.y - lo.y)) * (1.0 - far);
              room.rgb = mix(room.rgb, vec3(0.72, 0.68, 0.6) * (0.9 + 0.1 * step(0.5, fract(f.y * 40.0))), blind);
              room.w = mix(room.w, 0.6, blind);
            }
            #endif
            // looking in through tinted glass: the room shows dimly, fading out in the distance
            vec3 glassSeen = mix(glassCol, room.rgb * 0.3 * mix(vec3(1.0), tintC, curtain), (1.0 - far) * mix(1.0, 0.35, curtain));

            // ground floor: storefront glass and a sign band above it
            float ground = 1.0 - step(0.0, uv.y);
            float su = local / 4.2;
            float sfw = fwidth(su) * 1.2;
            float storeWin = ground * step(0.5, yRel) * step(yRel, 3.3) * bBox(vec2(fract(su), 0.5), vec2(0.08, 0.0), vec2(0.92, 1.0), vec2(sfw, 0.01))
              * step(0.6, local) * step(local, faceLen - 0.6);
            float signBand = ground * step(3.55, yRel) * step(yRel, 4.25) * step(0.4, id3) * step(1.2, local) * step(local, faceLen - 1.2);
            vec3 signCol = 0.5 + 0.5 * cos(6.2831 * (id2 + bHash2(vec2(floor(su * 0.5), id3)) * 0.4 + vec3(0.0, 0.33, 0.67)));

            vec3 col = wall;
            col = mix(col, wall * 0.42, frame);
            col = mix(col, glassSeen, win);
            col = mix(col, vec3(0.08, 0.09, 0.1), storeWin);
            col = mix(col, signCol * 0.55, signBand);
            // ambient occlusion at the foot of the wall (where it meets the pavement / podium roof)
            col *= mix(0.58, 1.0, smoothstep(0.0, 1.8, yRel));
            diffuseColor.rgb = col;
            bGlass = max(win, storeWin);

            // night: some windows lit (warm or cool), shops and neon signs on
            float lit = step(0.42 + 0.22 * id1, bHash(vec3(cellId * 1.7, id2 * 31.0 + n.x + n.z * 2.0)));
            // window light: mostly warm, some cool white, a few neon pink / cyan / violet rooms
            float lh = bHash(vec3(cellId, 3.3 + id3));
            vec3 lightCol = lh < 0.62 ? vec3(1.0, 0.7, 0.4)
                          : lh < 0.8 ? vec3(0.7, 0.82, 1.0)
                          : lh < 0.88 ? vec3(1.0, 0.25, 0.75)
                          : lh < 0.95 ? vec3(0.2, 0.85, 1.0) : vec3(0.6, 0.35, 1.0);
            float interior = mix(0.55, 1.0, f.y) * (0.7 + 0.3 * wh);
            #ifdef GLASS_INTERIOR
            // lit room seen through the glass: lamp on the ceiling, walls / floor / furniture in perspective
            interior = mix(interior, 0.9 * room.w, 1.0 - far);
            vec3 roomLit = mix(vec3(1.0), room.rgb * 1.6, (1.0 - far) * 0.8);
            bEmit = win * lit * lightCol * roomLit * interior * 0.4 * (1.0 - far * 0.35);
            #else
            bEmit = win * lit * lightCol * interior * 0.4 * (1.0 - far * 0.35);
            #endif
            // shop interiors: bright and colourful
            float sh = bHash2(vec2(floor(su), id2 * 7.0));
            vec3 shopCol = sh < 0.35 ? vec3(1.0, 0.78, 0.55) : sh < 0.55 ? vec3(1.0, 0.35, 0.8)
                         : sh < 0.75 ? vec3(0.35, 0.9, 1.0) : sh < 0.88 ? vec3(0.75, 0.5, 1.0) : vec3(1.0, 0.95, 0.85);
            // interior detail: mullions, shelves/counters, ceiling lights, a few silhouettes
            // thin, anti-aliased frame bar (a hard black step aliased into dark stripes across the glass)
            float mu = fract(local / 1.35); float mw = fwidth(local / 1.35);
            float mull;
            mull = smoothstep(0.0, 0.02 + mw, mu) * smoothstep(0.0, 0.02 + mw, 1.0 - mu);
            mull = mix(1.0, mull, 0.55 * (1.0 - smoothstep(0.03, 0.12, mw)));
            float shelf = 1.0 - 0.45 * smoothstep(0.42, 0.5, fract(yRel * 1.4)) * step(yRel, 2.2);
            float ceiling = 0.45 + 0.75 * smoothstep(0.6, 3.2, yRel);
            float figure = 1.0 - 0.6 * step(0.86, bHash2(vec2(floor(local * 1.6), id3 * 9.0))) * step(yRel, 2.0) * step(0.6, yRel);
            float interiorS = mull * shelf * ceiling * figure;
            #ifdef GLASS_INTERIOR
            // shop box behind the storefront glass (deep room with shelves on the back wall)
            if (storeWin > 0.001) {
              vec2 so = vec2((fract(su) - 0.08) / 0.84, (yRel - 0.5) / 2.8);
              vec3 sd = vec3(dot(V, tangent) / 3.5, V.y / 2.8, -dot(V, n) / 5.0);
              sd = sign(sd) * max(abs(sd), vec3(1e-4));
              vec4 shop = bRoom(clamp(so, 0.001, 0.999), sd, sh, 1.0);
              float sFar = smoothstep(0.08, 0.3, sfw);
              interiorS = mix(mull * shop.w * 0.85 * (0.6 + 0.6 * length(shop.rgb)), interiorS, sFar);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(shop.rgb * 0.35, vec3(0.18), sFar), storeWin);
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18), storeWin * (1.0 - mull));
            #else
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18), storeWin * (1.0 - mull));
            #endif
            bEmit += storeWin * shopCol * 0.5 * interiorS;
            if (storeWin > 0.001) { bTilt = vec3(0.0); bRough = 0.06; bGlassTint = vec3(1.0); bMirror = 0.8; }
            bEmit += signBand * signCol * 1.1;
          } else if (n.y > 0.5) {
            float r = bNoise(vBWorldPos.xz * 1.3) * 0.6 + bNoise(vBWorldPos.xz * 6.0) * 0.4;
            diffuseColor.rgb = mix(vec3(0.17, 0.17, 0.18), vec3(0.3, 0.29, 0.28), r);
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, bRough, bGlass);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.0, bGlass); // glass is a dielectric`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // per-pane glass tilt / wall detail bumps (world -> view space)
        normal = normalize(normal + (viewMatrix * vec4(bGlass * bTilt + (1.0 - bGlass) * bWallN, 0.0)).xyz);`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        if (bGlass > 0.001) {
          // glass: Fresnel reflection (weak looking straight in, a mirror at grazing angles) of the
          // city cube (other towers, neon, billboards) or the sky; sharper, brighter sun / light glints
          float gNdV = saturate(dot(normal, geometryViewDir));
          float gF = pow(1.0 - gNdV, 5.0);
          float gRefl = mix(0.07, 1.0, gF) * bMirror;
          #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
            vec3 gR = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, normal), viewMatrix);
            float gMip = roughnessToMip(bRough);
            vec3 gSky = textureLod(envMap, envMapRotation * gR, gMip).rgb;
            vec3 gCity = textureLod(tCityEnv, envMapRotation * gR, gMip).rgb;
            vec3 gEnv = mix(gSky, gCity, uCityEnv) * envMapIntensity;
            reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, gEnv * bGlassTint * gRefl, bGlass);
          #endif
          reflectedLight.directSpecular *= 1.0 + bGlass * 1.2;
          float gSeeIn = 1.0 - bGlass * min(gRefl, 1.0) * 0.75;
          reflectedLight.indirectDiffuse *= gSeeIn;
          reflectedLight.directDiffuse *= gSeeIn;
          totalEmissiveRadiance *= 1.0 - bGlass * gF * 0.6;
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += bEmit * uNight;`,
      );
  };
  mat.customProgramCacheKey = () => 'streetline-building-v7';
  return mat;
}
