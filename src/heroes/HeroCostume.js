import * as THREE from 'three';

// Original superhero costumes, painted procedurally over an existing rigged body:
// every vertex gets its rest-pose position in character space (aSuit: x = left/right, y = height 0..1,
// z = front/back), and the fragment shader turns the body into a skin-tight suit with emblems,
// trims, masks and glowing energy lines. The fabric keeps the folds of the original clothing texture.
// Aegis also gets a cape hung from the upper spine, animated in the vertex shader.

export const costumeUniforms = {
  uTime: { value: 0 },
};
export function tickCostumes(dt) {
  costumeUniforms.uTime.value += dt;
}

const COMMON = /* glsl */ `
  varying vec3 vSuit;
  uniform float uTime;
  float sLine(float x, float w) { float fw = fwidth(x) * 1.2 + 1e-4; return 1.0 - smoothstep(w, w + fw, abs(x)); }
`;

// returns suit colour (rgb) and emissive in the globals sCol / sEmit; sMask = how much suit covers
const SUITS = {
  aegis: /* glsl */ `
    // graphite flight suit with bronze armour plating (shins, forearms, shoulders), gold belt,
    // steel-blue flank panels and a gold chevron emblem with a glowing white core
    float h = vSuit.y; float ax = abs(vSuit.x);
    sCol = vec3(0.075, 0.08, 0.09);
    float shin = step(0.03, h) * step(h, 0.26);
    sCol = mix(sCol, vec3(0.36, 0.23, 0.1), shin);                                         // bronze greaves
    float arm = step(0.2, ax) * step(0.45, h) * step(h, 0.8);
    sCol = mix(sCol, vec3(0.36, 0.23, 0.1), arm * step(0.32, ax));                         // bracers
    float belt = step(0.528, h) * step(h, 0.556);
    sCol = mix(sCol, vec3(0.78, 0.56, 0.16), belt);
    float side = smoothstep(0.05, 0.02, abs(vSuit.z)) * step(0.27, h) * step(h, 0.78) * step(0.1, ax);
    sCol = mix(sCol, vec3(0.2, 0.33, 0.45), side * 0.8);
    float plate = sLine(fract(h * 28.0) - 0.5, 0.025) * (shin + arm * step(0.32, ax));
    sCol = mix(sCol, vec3(0.12, 0.08, 0.04), plate);
    // chest: gold chevron (V) with a glowing core
    if (vSuit.z > 0.03) {
      vec2 e = vec2(vSuit.x, h - 0.705);
      float chev = sLine(e.y - abs(e.x) * 0.8 + 0.02, 0.012) * step(abs(e.x), 0.12);
      float chev2 = sLine(e.y - abs(e.x) * 0.8 + 0.055, 0.008) * step(abs(e.x), 0.09);
      float core = 1.0 - smoothstep(0.016, 0.022, length(vec2(e.x, e.y + 0.045)));
      sCol = mix(sCol, vec3(0.9, 0.66, 0.2), max(chev, chev2));
      sCol = mix(sCol, vec3(1.0), core);
      sEmit += vec3(1.0, 0.75, 0.3) * max(chev, chev2) * 0.3 + vec3(1.0, 0.95, 0.85) * core * 1.6;
    }
    sMask = 1.0;
  `,
  tether: /* glsl */ `
    // graphite suit with red web lines over the upper body, orange knot emblem, full mask
    float h = vSuit.y;
    float ang = atan(vSuit.x, vSuit.z);
    sCol = vec3(0.07, 0.075, 0.085);
    sCol = mix(sCol, vec3(0.03, 0.03, 0.035), step(h, 0.48));                           // darker legs
    float upper = smoothstep(0.46, 0.52, h);
    float radial = sLine(fract(ang * 7.0 / 3.14159 + 0.5) - 0.5, 0.03);
    float rings = sLine(fract(h * 34.0) - 0.5, 0.04);
    float web = max(radial, rings) * upper;
    sCol = mix(sCol, vec3(0.85, 0.06, 0.07), web * 0.85);
    sEmit += vec3(0.6, 0.02, 0.02) * web * 0.12;
    // side stripe down the legs
    float legStripe = sLine(abs(vSuit.x) - 0.12, 0.012) * step(h, 0.46) * step(0.05, h);
    sCol = mix(sCol, vec3(0.85, 0.06, 0.07), legStripe);
    // chest emblem: angular spider (two-part body, eight bent legs)
    if (vSuit.z > 0.03) {
      vec2 e = vec2(vSuit.x, h * 1.8 - 0.705 * 1.8);
      float body = 1.0 - smoothstep(0.0, 0.004, length(vec2(e.x / 0.017, (e.y - 0.004) / 0.034)) - 1.0);
      float head = 1.0 - smoothstep(0.0, 0.004, length(vec2(e.x, e.y - 0.045)) - 0.012);
      float legs = 0.0;
      vec2 q = vec2(abs(e.x), e.y);
      for (int i = 0; i < 4; i++) {
        float y0 = 0.03 - float(i) * 0.02;
        float dir = i < 2 ? 1.0 : -1.0;
        // upper segment out from the body, lower segment bent toward the tips
        vec2 a = vec2(0.012, y0);
        vec2 k = vec2(0.05 + 0.006 * float(i), y0 + 0.02 * dir);
        vec2 t = vec2(0.075, y0 + 0.05 * dir);
        vec2 pa = q - a, ba = k - a;
        float d1 = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
        vec2 pb = q - k, bb = t - k;
        float d2 = length(pb - bb * clamp(dot(pb, bb) / dot(bb, bb), 0.0, 1.0));
        legs = max(legs, 1.0 - smoothstep(0.004, 0.0065, min(d1, d2)));
      }
      float spider = max(max(body, head), legs);
      sCol = mix(sCol, vec3(0.9, 0.05, 0.06), spider);
      sEmit += vec3(0.8, 0.03, 0.03) * spider * 0.3;
    }
    #ifdef PART_HEAD
      // mask lenses: big angular eyes, glowing teal-white
      if (vSuit.z > 0.0) {
        for (int i = 0; i < 2; i++) {
          float sx = i == 0 ? 1.0 : -1.0;
          vec2 l = vec2((vSuit.x * sx - 0.038) / 0.034, (h - 0.936) / 0.0105);
          float d = length(vec2(l.x, l.y + l.x * 0.35));
          float lens = 1.0 - smoothstep(0.85, 1.0, d);
          float rim = sLine(d - 1.0, 0.08);
          sCol = mix(sCol, vec3(0.95, 0.92, 0.9), lens);
          sCol = mix(sCol, vec3(0.02), rim);
          sEmit += vec3(1.0, 0.9, 0.85) * lens * 0.45;
        }
      }
    #endif
    sMask = 1.0;
  `,
  voltline: /* glsl */ `
    // matte black suit, electric-blue zigzag energy lines along the limbs, glowing bolt emblem,
    // charged visor band across the eyes; the energy pulses
    float h = vSuit.y;
    float ang = atan(vSuit.x, vSuit.z);
    sCol = vec3(0.03, 0.032, 0.04);
    float zig = fract(h * 22.0);
    float zz = (abs(zig - 0.5) - 0.25) * 0.09;
    float lines = 0.0;
    for (int i = 0; i < 4; i++) {
      float a0 = -2.4 + float(i) * 1.6;
      lines = max(lines, sLine(ang - a0 - zz * 6.0, 0.03));
    }
    float pulse = 0.55 + 0.45 * sin(uTime * 6.0 - h * 30.0);
    lines *= step(0.06, h) * step(h, 0.86);
    sCol = mix(sCol, vec3(0.25, 0.75, 1.0), lines);
    sEmit += vec3(0.25, 0.75, 1.0) * lines * (0.6 + 1.2 * pulse);
    // bolt emblem on the chest
    if (vSuit.z > 0.03) {
      vec2 e = vec2(vSuit.x, h - 0.705);
      float bolt = sLine(e.x + e.y * 1.8 - (e.y > 0.0 ? 0.02 : -0.02) * 0.0 - sign(e.y) * 0.018 + 0.0, 0.012) * step(abs(e.y), 0.06);
      sCol = mix(sCol, vec3(0.95, 0.95, 0.4), bolt);
      sEmit += vec3(1.0, 0.95, 0.4) * bolt * (1.5 + pulse);
    }
    // golden belt + boots
    sCol = mix(sCol, vec3(0.55, 0.45, 0.12), step(0.53, h) * step(h, 0.548));
    #ifdef PART_HEAD
      float visor = step(0.92, h) * step(h, 0.948) * step(0.0, vSuit.z);
      sCol = mix(sCol, vec3(0.2, 0.7, 1.0), visor);
      sEmit += vec3(0.3, 0.8, 1.0) * visor * (0.8 + 0.6 * pulse);
      sMask = visor;
    #else
      sMask = 1.0;
    #endif
  `,
};

// which parts of each costume cover the head mesh (others keep the natural face / hair)
const HEAD_COVERED = { aegis: false, tether: true, voltline: true };

function suitMaterial(src, costume, part) {
  const m = src.clone();
  m.name = `${src.name}_${costume}`;
  m.userData.charFixed = true;
  m.roughness = 0.55;
  m.metalness = 0.05;
  m.defines = { ...(m.defines || {}), [part === 'head' ? 'PART_HEAD' : 'PART_BODY']: 1 };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = costumeUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aSuit;\nvarying vec3 vSuit;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSuit = aSuit;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 sCol = vec3(0.0); vec3 sEmit = vec3(0.0); float sMask = 0.0;
        { ${SUITS[costume]} }
        // keep the folds / seams of the original clothing as fabric shading
        float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 suit = sCol * clamp(0.45 + 1.1 * lum, 0.45, 1.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, suit, sMask);`,
      )
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.42, sMask);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += sEmit * sMask;`);
  };
  m.customProgramCacheKey = () => `hero-${costume}-${part}`;
  return m;
}

// root: parentless group whose WORLD frame is character space (facing +Z, feet at y=0, `height` tall)
export function applyCostume(container, costume, height, bones) {
  container.updateMatrixWorld(true);
  const m4 = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const done = new Set();
  container.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!done.has(g)) {
      done.add(g);
      m4.copy(o.matrixWorld);
      const pos = g.attributes.position;
      const a = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m4);
        a[i * 3] = v.x;
        a[i * 3 + 1] = v.y / height;
        a[i * 3 + 2] = v.z;
      }
      g.setAttribute('aSuit', new THREE.BufferAttribute(a, 3));
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map((mat) => {
      if (/opacity|hair|lash/i.test(mat.name)) {
        if (!HEAD_COVERED[costume]) return mat;
        const hidden = mat.clone();
        hidden.visible = false; // hair hidden under the mask
        return hidden;
      }
      const head = /head/i.test(mat.name);
      if (head && costume === 'aegis') return mat;
      return suitMaterial(mat, costume, head ? 'head' : 'body');
    });
    o.material = Array.isArray(o.material) ? out : out[0];
  });
  if (costume === 'aegis') addCape(container, height, bones);
}

// --- Aegis' cape -------------------------------------------------------------------------------------
export const capeUniforms = { uFlow: { value: 0 }, uTime: costumeUniforms.uTime };

function addCape(container, height, bones) {
  const bone = bones.Spine2 || bones.Spine1 || bones.Spine;
  const neck = bones.Neck || bones.Head;
  if (!bone || !neck) return;
  container.updateMatrixWorld(true);
  const top = neck.getWorldPosition(new THREE.Vector3());
  const L = height * 0.62;
  const W = height * 0.3;
  const geo = new THREE.PlaneGeometry(W, L, 6, 14);
  // hang from just below the neck, behind the shoulders; slight curve around the back
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const t = (L / 2 - y) / L; // 0 at the top edge
    const wide = 0.75 + 0.45 * t; // flares toward the hem
    p.setXYZ(i, x * wide, top.y - 0.05 - (L / 2 - y), top.z - 0.13 - 0.06 * (1 - (2 * x / W) ** 2) * (1 - t * 0.6));
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x0f4a55, roughness: 0.6, metalness: 0.0, side: THREE.DoubleSide });
  const yTop = top.y - 0.05;
  const zTop = top.z - 0.13;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlow = capeUniforms.uFlow;
    shader.uniforms.uTime = capeUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uFlow; uniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float d = max(0.0, ${yTop.toFixed(4)} - transformed.y);
          float t = d / ${L.toFixed(4)};
          float a = uFlow * 1.35 * pow(t, 0.8) + sin(uTime * (6.0 + 6.0 * uFlow) - t * 7.0 + transformed.x * 3.0) * 0.07 * t * (0.35 + uFlow);
          float zb = transformed.z - ${zTop.toFixed(4)};
          transformed.y = ${yTop.toFixed(4)} - d * cos(a);
          transformed.z = ${zTop.toFixed(4)} + zb - d * sin(a);
          transformed.x += sin(uTime * 4.3 + t * 5.0) * 0.025 * t * (0.3 + uFlow);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'hero-cape';
  const cape = new THREE.Mesh(geo, mat);
  cape.name = 'heroCape';
  cape.castShadow = true;
  cape.frustumCulled = false;
  bone.attach(cape); // geometry is in character (world) space; attach keeps it there
}
