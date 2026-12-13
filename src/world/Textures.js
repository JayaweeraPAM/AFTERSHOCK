import * as THREE from 'three';
import { mulberry32 } from '../utils/math.js';

// Procedurally generated, tileable canvas textures (no external assets).

const smooth = (t) => t * t * (3 - 2 * t);

// Tileable fractal value noise in [0,1].
function fbm(size, baseCells, octaves, rng, persistence = 0.5) {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = Math.min(size, baseCells << o);
    const lat = new Float32Array(cells * cells);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    const scale = cells / size;
    for (let y = 0; y < size; y++) {
      const fy = y * scale;
      const y0 = Math.floor(fy);
      const ty = smooth(fy - y0);
      const r0 = y0 * cells;
      const r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = x * scale;
        const x0 = Math.floor(fx);
        const tx = smooth(fx - x0);
        const x1 = (x0 + 1) % cells;
        const a = lat[r0 + x0] + (lat[r0 + x1] - lat[r0 + x0]) * tx;
        const b = lat[r1 + x0] + (lat[r1 + x1] - lat[r1 + x0]) * tx;
        out[y * size + x] += (a + (b - a) * ty) * amp;
      }
    }
    total += amp;
    amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// Draw with wrap-around so strokes near the edges tile seamlessly.
function wrapped(ctx, size, draw) {
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
    ctx.save();
    ctx.translate(ox, oy);
    draw(ctx);
    ctx.restore();
  }
}

function toTexture(canvas, { srgb = true, repeat = 1, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// Fill color + bump canvases from a per-pixel function returning [r,g,b,bump] (0..1).
function paint(size, fn) {
  const color = makeCanvas(size);
  const bump = makeCanvas(size);
  const cc = color.getContext('2d');
  const bc = bump.getContext('2d');
  const ci = cc.createImageData(size, size);
  const bi = bc.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const [r, g, b, h] = fn(x, y, i);
      const p = i * 4;
      ci.data[p] = r * 255;
      ci.data[p + 1] = g * 255;
      ci.data[p + 2] = b * 255;
      ci.data[p + 3] = 255;
      bi.data[p] = bi.data[p + 1] = bi.data[p + 2] = h * 255;
      bi.data[p + 3] = 255;
    }
  }
  cc.putImageData(ci, 0, 0);
  bc.putImageData(bi, 0, 0);
  return { color, bump, cc, bc };
}

export function createTextures(anisotropy = 8) {
  const rng = mulberry32(4242);
  const S = 512;

  // --- Asphalt -------------------------------------------------------------
  const big = fbm(S, 4, 6, rng);
  const grain = fbm(S, 64, 2, rng);
  const asphalt = paint(S, (x, y, i) => {
    let v = 0.2 + big[i] * 0.09 + (grain[i] - 0.5) * 0.08;
    const sp = rng();
    if (sp < 0.03) v += 0.07;
    else if (sp < 0.05) v -= 0.05;
    return [v, v, v * 1.03, 0.5 + (grain[i] - 0.5) * 0.8 + (sp < 0.03 ? 0.2 : 0)];
  });
  // tar patches and cracks
  for (const ctx of [asphalt.cc, asphalt.bc]) {
    const isBump = ctx === asphalt.bc;
    const r2 = mulberry32(99);
    wrapped(ctx, S, (c) => {
      for (let k = 0; k < 6; k++) {
        c.fillStyle = isBump ? 'rgba(90,90,90,0.5)' : 'rgba(20,20,22,0.22)';
        const w = 30 + r2() * 90;
        const h = 20 + r2() * 70;
        c.fillRect(r2() * S, r2() * S, w, h);
      }
      c.strokeStyle = isBump ? 'rgba(0,0,0,0.9)' : 'rgba(12,12,12,0.55)';
      c.lineWidth = 1.4;
      for (let k = 0; k < 9; k++) {
        let px = r2() * S;
        let py = r2() * S;
        let ang = r2() * Math.PI * 2;
        c.beginPath();
        c.moveTo(px, py);
        for (let s = 0; s < 22; s++) {
          ang += (r2() - 0.5) * 1.1;
          px += Math.cos(ang) * 6;
          py += Math.sin(ang) * 6;
          c.lineTo(px, py);
        }
        c.stroke();
      }
    });
  }

  // --- Sidewalk paving (4x4 slabs per texture) -----------------------------
  const sn = fbm(S, 8, 5, rng);
  const sg = fbm(S, 128, 1, rng);
  const tiles = 4;
  const tilePx = S / tiles;
  const tint = [];
  for (let k = 0; k < tiles * tiles; k++) tint.push(0.56 + rng() * 0.09);
  const sidewalk = paint(S, (x, y, i) => {
    const tx = Math.floor(x / tilePx);
    const ty = Math.floor(y / tilePx);
    const lx = x % tilePx;
    const ly = y % tilePx;
    const edge = Math.min(lx, ly, tilePx - 1 - lx, tilePx - 1 - ly);
    const grout = edge < 2;
    let v = tint[ty * tiles + tx] + (sn[i] - 0.5) * 0.12 + (sg[i] - 0.5) * 0.06;
    let h = 0.75 + (sg[i] - 0.5) * 0.2;
    if (grout) {
      v *= 0.55;
      h = 0.2;
    } else if (edge < 5) h -= (5 - edge) * 0.06;
    return [v, v * 0.99, v * 0.96, h];
  });
  {
    const r2 = mulberry32(7);
    wrapped(sidewalk.cc, S, (c) => {
      for (let k = 0; k < 10; k++) {
        const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, 'rgba(40,35,30,0.18)');
        g.addColorStop(1, 'rgba(40,35,30,0)');
        c.save();
        c.translate(r2() * S, r2() * S);
        c.scale(10 + r2() * 30, 8 + r2() * 25);
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, 1, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    });
  }

  // --- Concrete lot slabs ----------------------------------------------------
  const cn = fbm(S, 6, 6, rng);
  const concrete = paint(S, (x, y, i) => {
    const seam = x % 128 < 2 || y % 128 < 2;
    let v = 0.42 + (cn[i] - 0.5) * 0.14 + (sg[i] - 0.5) * 0.05;
    if (seam) v *= 0.7;
    return [v, v, v * 0.98, seam ? 0.25 : 0.6 + (sg[i] - 0.5) * 0.3];
  });

  // --- Grass -----------------------------------------------------------------
  const gn = fbm(S, 6, 6, rng);
  const gb = fbm(S, 128, 1, rng);
  const grass = paint(S, (x, y, i) => {
    const blade = gb[i];
    const g = 0.32 + (gn[i] - 0.5) * 0.18 + (blade - 0.5) * 0.18;
    const dry = Math.max(0, gn[i] - 0.62) * 1.5;
    return [g * (0.45 + dry * 0.5), g, g * (0.25 + dry * 0.2), 0.3 + blade * 0.7];
  });

  // --- Paint wear for road markings ----------------------------------------
  const wn = fbm(256, 8, 5, rng);
  const wearCanvas = makeCanvas(256);
  {
    const ctx = wearCanvas.getContext('2d');
    const img = ctx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const v = Math.min(1, 0.55 + wn[i] * 0.6 + (Math.random() < 0.05 ? -0.3 : 0));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v * 255;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  // --- Macro variation (anti-tiling) -----------------------------------------
  // Large-scale brightness variation multiplied over the tiling photo textures (WetSurface `macro`):
  // value / 1.6 is stored, so 0.625 = neutral. Soft fbm, darker repair patches and lane-centre oil wear.
  const M = 256;
  const mLow = fbm(M, 3, 5, rng, 0.55);
  const mMid = fbm(M, 16, 3, rng);
  const macroCanvas = makeCanvas(M);
  {
    const ctx = macroCanvas.getContext('2d');
    const img = ctx.createImageData(M, M);
    for (let i = 0; i < M * M; i++) {
      const v = 0.82 + (mLow[i] - 0.5) * 0.5 + (mMid[i] - 0.5) * 0.18;
      const g = Math.max(0, Math.min(255, (v / 1.6) * 255));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const r2 = mulberry32(2024);
    wrapped(ctx, M, (c) => {
      // patched / resurfaced rectangles (slightly darker, crisp edges)
      for (let k = 0; k < 9; k++) {
        c.fillStyle = `rgba(0,0,0,${0.06 + r2() * 0.08})`;
        c.fillRect(r2() * M, r2() * M, 6 + r2() * 22, 4 + r2() * 14);
      }
      // sun-bleached lighter areas
      for (let k = 0; k < 6; k++) {
        c.fillStyle = `rgba(255,255,255,${0.03 + r2() * 0.05})`;
        c.beginPath();
        c.ellipse(r2() * M, r2() * M, 8 + r2() * 20, 5 + r2() * 12, r2() * 3, 0, Math.PI * 2);
        c.fill();
      }
    });
  }

  const a = anisotropy;
  return {
    macro: toTexture(macroCanvas, { srgb: false, anisotropy: a }),
    asphalt: { map: toTexture(asphalt.color, { anisotropy: a }), bump: toTexture(asphalt.bump, { srgb: false, anisotropy: a }) },
    sidewalk: { map: toTexture(sidewalk.color, { anisotropy: a }), bump: toTexture(sidewalk.bump, { srgb: false, anisotropy: a }) },
    concrete: { map: toTexture(concrete.color, { anisotropy: a }), bump: toTexture(concrete.bump, { srgb: false, anisotropy: a }) },
    grass: { map: toTexture(grass.color, { anisotropy: a }), bump: toTexture(grass.bump, { srgb: false, anisotropy: a }) },
    wear: toTexture(wearCanvas, { anisotropy: a }),
  };
}

// Clone a texture with its own repeat (shares the image).
export function withRepeat(tex, rx, ry = rx) {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}
