// Procedural PBR texture generation (albedo / normal / roughness) – no external assets needed.
import * as THREE from "three";
import { tileNoise, tileFbm, hash2, mulberry32, smoothstep, clamp } from "./noise";

type Quality = { tex: number; aniso: number };

function finishTex(t: THREE.DataTexture, srgb: boolean, aniso: number, repeat = true) {
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function dataTex(data: Uint8ClampedArray | Uint8Array, w: number, h: number, srgb: boolean, aniso: number, repeat = true) {
  const arr = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length);
  return finishTex(new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.UnsignedByteType), srgb, aniso, repeat);
}

/** Convert a tiling height field into a tangent-space normal map (wrapping neighbours) */
function heightToNormal(hf: Float32Array, w: number, h: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const yp = ((y + 1) % h) * w;
    const y0 = y * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (hf[y0 + xp] - hf[y0 + xm]) * 0.5 + (hf[yp + xp] - hf[yp + xm] + hf[ym + xp] - hf[ym + xm]) * 0.25;
      const dy = (hf[yp + x] - hf[ym + x]) * 0.5 + (hf[yp + xp] - hf[ym + xp] + hf[yp + xm] - hf[ym + xm]) * 0.25;
      let nx = -dx * strength;
      let ny = -dy * strength;
      const l = Math.hypot(nx, ny, 1);
      nx /= l; ny /= l;
      const nz = 1 / l;
      const i = (y0 + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// SNAKE SKIN
// ---------------------------------------------------------------------------------------------
export const SNAKE_COLS = 30;
export const SNAKE_ROWS = 24;

export function makeSnakeTextures(q: Quality, size = 1024) {
  const W = size;
  const H = size;
  const cols = SNAKE_COLS;
  const rows = SNAKE_ROWS;
  const cw = W / cols;
  const ch = H / rows;
  const hf = new Float32Array(W * H);
  const albedo = new Uint8ClampedArray(W * H * 4);
  const rough = new Uint8ClampedArray(W * H * 4);

  const TAN = [0.42, 0.29, 0.12];
  const OLIVE = [0.25, 0.23, 0.09];
  const DARK = [0.055, 0.04, 0.03];
  const RIM = [0.8, 0.58, 0.2];
  const CREAM = [0.9, 0.83, 0.62];
  const TWO_PI = Math.PI * 2;

  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / ch);
    const fy = y / ch - row;
    const stag = row & 1 ? 0.5 : 0;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const colf = x / cw - stag;
      const c = Math.floor(colf);
      const fx = colf - c;
      const up = Math.abs(fx - 0.5) * 2;
      const colIdx = ((c % cols) + cols) % cols;

      // ---- scale height (shingled, rounded free edge, central keel) ----
      const edgeFy = 1 - 0.3 * up * up;
      const t = fy / edgeFy;
      let hs: number;
      let gap = false;
      if (t > 1) { hs = 0.04; gap = true; }
      else hs = 0.2 + 0.8 * Math.pow(t, 1.6);
      hs *= 1 - Math.pow(up, 4) * 0.55;
      hs += (1 - up) * 0.14 * Math.min(1, t);

      // ---- ventral scutes: wide plates across the belly ----
      const bu = (u - 0.5) / 0.125;
      const bm = smoothstep(0.365, 0.378, u) * (1 - smoothstep(0.622, 0.635, u));
      let isBelly = bm > 0.5;
      if (bm > 0) {
        let ph = 0.18 + 0.82 * Math.pow(fy, 1.5);
        ph *= 1 - Math.pow(Math.abs(bu), 6) * 0.45;
        if (fy > 0.965) ph = 0.08;
        hs = hs * (1 - bm) + ph * bm;
      }
      hf[y * W + x] = hs;

      // ---- per-scale colour (evaluated at scale centre so pattern is made of whole scales) ----
      const uc = (((c + 0.5 + stag) * cw) % W) / W;
      const vc = (row + 0.5) / rows;
      const phi = (uc < 0.5 ? uc : uc - 1) * TWO_PI;
      const nz = tileNoise(uc * 12, vc * 12, 12, 5) - 0.5;
      const nz2 = tileNoise(uc * 30, vc * 24, 30, 9, 24);
      let r: number, g: number, b: number;
      const baseMix = clamp(tileFbm(uc * 6, vc * 6, 6, 3, 21) * 1.6 - 0.2, 0, 1);
      r = TAN[0] + (OLIVE[0] - TAN[0]) * baseMix;
      g = TAN[1] + (OLIVE[1] - TAN[1]) * baseMix;
      b = TAN[2] + (OLIVE[2] - TAN[2]) * baseMix;
      // dorsal saddles
      const ph1 = (phi + nz * 0.5) / 0.82;
      const pv1 = (vc - 0.5 + nz * 0.08) / 0.24;
      const e1 = ph1 * ph1 + pv1 * pv1;
      // lateral blotches (offset half a period)
      let dv = vc - Math.round(vc);
      const ph2 = (Math.abs(phi) - 1.55 + nz * 0.35) / 0.45;
      const pv2 = (dv + nz * 0.05) / 0.14;
      const e2 = ph2 * ph2 + pv2 * pv2;
      let dark = 0;
      let rim = 0;
      if (e1 < 1) dark = 1; else if (e1 < 1.55) rim = 1;
      if (e2 < 1) dark = 1; else if (e2 < 1.45 && !dark) rim = 1;
      if (dark) { r = DARK[0] + nz2 * 0.05; g = DARK[1] + nz2 * 0.03; b = DARK[2] + nz2 * 0.02; }
      else if (rim) { r = RIM[0]; g = RIM[1]; b = RIM[2]; }
      // paler flank towards belly
      const flankToBelly = smoothstep(0.26, 0.36, u) * (1 - smoothstep(0.64, 0.74, u));
      if (!dark) {
        r += (CREAM[0] - r) * flankToBelly * 0.3;
        g += (CREAM[1] - g) * flankToBelly * 0.3;
        b += (CREAM[2] - b) * flankToBelly * 0.3;
      }
      if (isBelly) {
        r = CREAM[0]; g = CREAM[1]; b = CREAM[2];
        const sp = hash2(colIdx, row, 3);
        if (sp < 0.2) { r *= 0.62; g *= 0.6; b *= 0.55; }
        const edgeDark = smoothstep(0.7, 1, Math.abs(bu));
        r *= 1 - edgeDark * 0.25; g *= 1 - edgeDark * 0.25; b *= 1 - edgeDark * 0.3;
      }
      // per-scale variation + ambient occlusion in the crevices
      const v = 0.9 + hash2(colIdx, row, 1) * 0.22;
      let ao = 0.55 + 0.6 * Math.min(1, hs);
      if (gap) ao *= 0.5;
      const k = v * ao;
      const i = (y * W + x) * 4;
      albedo[i] = clamp(r * k, 0, 1) * 255;
      albedo[i + 1] = clamp(g * k, 0, 1) * 255;
      albedo[i + 2] = clamp(b * k, 0, 1) * 255;
      albedo[i + 3] = 255;

      // roughness: raised scale faces are glossier; belly satin
      let rr = 0.36 + (1 - Math.min(1, hs)) * 0.32 + (isBelly ? 0.12 : 0) + (dark ? 0.06 : 0);
      rr += (hash2(colIdx, row, 7) - 0.5) * 0.08;
      const rv = clamp(rr, 0.1, 1) * 255;
      rough[i] = rv; rough[i + 1] = rv; rough[i + 2] = rv; rough[i + 3] = 255;
    }
  }
  const normal = heightToNormal(hf, W, H, 7.0);
  return {
    map: dataTex(albedo, W, H, true, q.aniso),
    normalMap: dataTex(normal, W, H, false, q.aniso),
    roughnessMap: dataTex(rough, W, H, false, q.aniso),
  };
}

// ---------------------------------------------------------------------------------------------
// BARK
// ---------------------------------------------------------------------------------------------
export function makeBarkTextures(q: Quality, size = 512) {
  const W = size, H = size;
  const hf = new Float32Array(W * H);
  const col = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      const warp = tileFbm(u * 5, v * 3, 3, 3, 4) * 1.8;
      const warp2 = tileNoise(u * 24, v * 6, 24, 8, 6) * 0.35;
      const ridge = Math.abs(Math.sin(Math.PI * (u * 12 + warp + warp2)));
      let h = 1 - Math.pow(ridge, 0.55);
      const cross = tileNoise(u * 14, v * 40, 14, 12, 40);
      h *= 0.65 + 0.35 * cross;
      h += tileFbm(u * 40, v * 40, 40, 2, 5) * 0.12;
      hf[y * W + x] = h;
      const moss = smoothstep(0.55, 0.8, tileFbm(u * 4, v * 4, 4, 3, 31)) * (0.4 + 0.6 * (1 - h));
      let r = 0.2 + h * 0.25, g = 0.15 + h * 0.18, b = 0.11 + h * 0.12;
      r = r * (1 - moss * 0.55) + 0.1 * moss; g = g * (1 - moss * 0.4) + 0.2 * moss; b = b * (1 - moss * 0.5) + 0.06 * moss;
      const i = (y * W + x) * 4;
      col[i] = r * 255; col[i + 1] = g * 255; col[i + 2] = b * 255; col[i + 3] = 255;
    }
  }
  const nrm = heightToNormal(hf, W, H, 6);
  return { map: dataTex(col, W, H, true, q.aniso), normalMap: dataTex(nrm, W, H, false, q.aniso) };
}

// ---------------------------------------------------------------------------------------------
// ROCK
// ---------------------------------------------------------------------------------------------
export function makeRockTextures(q: Quality, size = 512) {
  const W = size, H = size;
  const hf = new Float32Array(W * H);
  const col = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      const n1 = tileFbm(u * 4, v * 4, 4, 5, 2);
      const n2 = tileFbm(u * 16, v * 16, 16, 4, 9);
      const crack = Math.abs(tileFbm(u * 6, v * 6, 6, 3, 41) - 0.5);
      const cr = 1 - smoothstep(0.0, 0.035, crack);
      const h = n1 * 0.5 + n2 * 0.5 - cr * 0.5;
      hf[y * W + x] = h;
      const lich = smoothstep(0.58, 0.72, tileFbm(u * 5, v * 5, 5, 3, 77));
      let r = 0.33 + h * 0.2, g = 0.32 + h * 0.19, b = 0.29 + h * 0.17;
      r = r * (1 - lich * 0.5) + 0.38 * lich * 0.5; g = g * (1 - lich * 0.5) + 0.45 * lich * 0.5; b = b * (1 - lich * 0.5) + 0.2 * lich * 0.5;
      const dk = 1 - cr * 0.6;
      const i = (y * W + x) * 4;
      col[i] = r * dk * 255; col[i + 1] = g * dk * 255; col[i + 2] = b * dk * 255; col[i + 3] = 255;
    }
  }
  const nrm = heightToNormal(hf, W, H, 9);
  return { map: dataTex(col, W, H, true, q.aniso), normalMap: dataTex(nrm, W, H, false, q.aniso) };
}

// ---------------------------------------------------------------------------------------------
// FOREST FLOOR  (leaf litter on soil, moss)  + dirt/gravel
// ---------------------------------------------------------------------------------------------
function paintLitter(ctx: CanvasRenderingContext2D, size: number, seed: number, palette: string[], count: number, lenMin: number, lenMax: number) {
  const rnd = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = lenMin + rnd() * (lenMax - lenMin);
    const wid = len * (0.35 + rnd() * 0.25);
    const ang = rnd() * Math.PI * 2;
    ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = x + ox * size, py = y + oy * size;
        if (px < -len || py < -len || px > size + len || py > size + len) continue;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(-len / 2, 0);
        ctx.bezierCurveTo(-len / 4, -wid, len / 4, -wid, len / 2, 0);
        ctx.bezierCurveTo(len / 4, wid, -len / 4, wid, -len / 2, 0);
        ctx.fill();
        ctx.strokeStyle = "rgba(30,15,5,0.35)";
        ctx.lineWidth = Math.max(0.6, len / 40);
        ctx.beginPath();
        ctx.moveTo(-len / 2, 0);
        ctx.lineTo(len / 2, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}

export function makeGroundTextures(q: Quality, size = 512) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const W = size, H = size;
  // base soil with noise
  const base = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H;
    const n = tileFbm(u * 8, v * 8, 8, 5, 3);
    const m = smoothstep(0.5, 0.75, tileFbm(u * 3, v * 3, 3, 4, 19));
    const i = (y * W + x) * 4;
    base.data[i] = (0.2 + n * 0.2) * 255 * (1 - m * 0.4) + m * 40;
    base.data[i + 1] = (0.14 + n * 0.14) * 255 + m * 70;
    base.data[i + 2] = (0.07 + n * 0.07) * 255 + m * 16;
    base.data[i + 3] = 255;
  }
  ctx.putImageData(base, 0, 0);
  paintLitter(ctx, size, 11, ["#4a3219", "#5b4022", "#3a2813", "#664c28", "#43391a", "#352f14", "#6f5630", "#2e2210"], 5200, size * 0.013, size * 0.034);
  paintLitter(ctx, size, 12, ["#241609", "#2e1b0c", "#3c2a12", "#1f2a10"], 2400, size * 0.008, size * 0.022);
  // twigs
  const rnd = mulberry32(5);
  ctx.lineCap = "round";
  for (let i = 0; i < 60; i++) {
    const x = rnd() * size, y = rnd() * size, a = rnd() * Math.PI * 2, l = size * (0.03 + rnd() * 0.07);
    ctx.strokeStyle = `rgba(${50 + rnd() * 30},${34 + rnd() * 18},${18},0.9)`;
    ctx.lineWidth = 1 + rnd() * 1.6;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      ctx.stroke();
    }
  }
  const img = ctx.getImageData(0, 0, W, H);
  const hf = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const lum = (img.data[i * 4] + img.data[i * 4 + 1] + img.data[i * 4 + 2]) / 765;
    hf[i] = lum + tileFbm(((i % W) / W) * 32, (Math.floor(i / W) / H) * 32, 32, 2, 6) * 0.15;
  }
  const nrm = heightToNormal(hf, W, H, 5);

  // dirt / gravel
  const dirt = new Uint8ClampedArray(W * H * 4);
  const dh = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H;
    const n = tileFbm(u * 6, v * 6, 6, 5, 33);
    const peb = tileNoise(u * 64, v * 64, 64, 4);
    const p2 = smoothstep(0.55, 0.8, peb);
    dh[y * W + x] = n * 0.4 + p2 * 0.5;
    const i = (y * W + x) * 4;
    dirt[i] = (0.26 + n * 0.2 + p2 * 0.08) * 255;
    dirt[i + 1] = (0.2 + n * 0.15 + p2 * 0.07) * 255;
    dirt[i + 2] = (0.13 + n * 0.1 + p2 * 0.05) * 255;
    dirt[i + 3] = 255;
  }
  return {
    map: dataTex(new Uint8ClampedArray(img.data), W, H, true, q.aniso),
    normalMap: dataTex(nrm, W, H, false, q.aniso),
    dirtMap: dataTex(dirt, W, H, true, q.aniso),
  };
}

// ---------------------------------------------------------------------------------------------
// Foliage cards (alpha-cut): leaf clusters, grass, fern, flowers
// ---------------------------------------------------------------------------------------------
function canvasToCutout(cv: HTMLCanvasElement, bleed: [number, number, number], aniso: number) {
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, cv.width, cv.height);
  const W = cv.width, H = cv.height;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = H - 1 - y; // flip so canvas top == v=1
    for (let x = 0; x < W; x++) {
      const si = (sy * W + x) * 4;
      const di = (y * W + x) * 4;
      const a = img.data[si + 3];
      if (a < 10) { out[di] = bleed[0]; out[di + 1] = bleed[1]; out[di + 2] = bleed[2]; out[di + 3] = 0; }
      else {
        // un-premultiply approximated by canvas (getImageData returns straight alpha)
        out[di] = img.data[si]; out[di + 1] = img.data[si + 1]; out[di + 2] = img.data[si + 2]; out[di + 3] = a;
      }
    }
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  return finishTex(t, true, aniso, false);
}

function leafPath(ctx: CanvasRenderingContext2D, len: number, wid: number) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.2, -wid, len * 0.7, -wid * 0.8, len, 0);
  ctx.bezierCurveTo(len * 0.7, wid * 0.8, len * 0.2, wid, 0, 0);
  ctx.closePath();
}

function drawLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, len: number, hue: number, sat: number, lit: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const wid = len * 0.32;
  const g = ctx.createLinearGradient(0, -wid, 0, wid);
  g.addColorStop(0, `hsl(${hue + 6},${sat}%,${lit + 6}%)`);
  g.addColorStop(0.5, `hsl(${hue},${sat}%,${lit}%)`);
  g.addColorStop(1, `hsl(${hue - 6},${sat}%,${lit - 6}%)`);
  ctx.fillStyle = g;
  leafPath(ctx, len, wid);
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue + 15},${sat - 10}%,${lit + 14}%,0.8)`;
  ctx.lineWidth = Math.max(0.6, len / 36);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.95, 0);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.4, len / 80);
  ctx.strokeStyle = `hsla(${hue + 10},${sat - 8}%,${lit + 8}%,0.45)`;
  for (let i = 1; i < 6; i++) {
    const px = (len * i) / 6.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px + len * 0.12, -wid * 0.75 * (1 - i / 8));
    ctx.moveTo(px, 0);
    ctx.lineTo(px + len * 0.12, wid * 0.75 * (1 - i / 8));
    ctx.stroke();
  }
  ctx.restore();
}

export function makeLeafCard(variant: number, q: Quality, size = 512) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const rnd = mulberry32(100 + variant);
  const baseHue = [105, 95, 118][variant % 3];
  // twigs
  const twigs = 7;
  for (let t = 0; t < twigs; t++) {
    const a = -Math.PI * 0.5 + (t - (twigs - 1) / 2) * 0.32 + (rnd() - 0.5) * 0.15;
    const sx = size / 2;
    const sy = size * 0.96;
    const tl = size * (0.55 + rnd() * 0.3);
    ctx.strokeStyle = "#3b2a18";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    const ex = sx + Math.cos(a) * tl;
    const ey = sy + Math.sin(a) * tl;
    ctx.lineTo(ex, ey);
    ctx.stroke();
    const n = 9;
    for (let i = 1; i <= n; i++) {
      const f = i / n;
      const px = sx + (ex - sx) * f;
      const py = sy + (ey - sy) * f;
      for (const side of [-1, 1]) {
        const la = a + side * (0.7 + rnd() * 0.5);
        const len = size * (0.15 - f * 0.03) * (0.85 + rnd() * 0.3);
        drawLeaf(ctx, px, py, la, len, baseHue + (rnd() - 0.5) * 22, 42 + rnd() * 22, 20 + rnd() * 16 + f * 4);
      }
    }
    drawLeaf(ctx, ex, ey, a, size * 0.14, baseHue, 50, 32);
  }
  return canvasToCutout(cv, [40, 70, 25], q.aniso);
}

export function makeGrassCard(variant: number, q: Quality, size = 256) {
  const cv = document.createElement("canvas");
  cv.width = size; cv.height = size;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const rnd = mulberry32(300 + variant);
  const blades = 16 + variant * 4;
  for (let i = 0; i < blades; i++) {
    const bx = size * (0.2 + rnd() * 0.6);
    const h = size * (0.45 + rnd() * 0.5);
    const lean = (rnd() - 0.5) * size * 0.45;
    const w = size * (0.012 + rnd() * 0.018);
    const hue = 70 + rnd() * 40 - variant * 6;
    const g = ctx.createLinearGradient(0, size, 0, size - h);
    g.addColorStop(0, `hsl(${hue + 10},45%,13%)`);
    g.addColorStop(0.55, `hsl(${hue},55%,28%)`);
    g.addColorStop(1, `hsl(${hue - 14},60%,${40 + variant * 3}%)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(bx - w, size);
    ctx.quadraticCurveTo(bx - w + lean * 0.2, size - h * 0.6, bx + lean, size - h);
    ctx.quadraticCurveTo(bx + w + lean * 0.2, size - h * 0.6, bx + w, size);
    ctx.closePath();
    ctx.fill();
  }
  return canvasToCutout(cv, [40, 80, 25], q.aniso);
}

export function makeFernCard(variant: number, q: Quality, size = 512) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const rnd = mulberry32(500 + variant);
  const fronds = 7 + variant * 2;
  for (let f = 0; f < fronds; f++) {
    const a = -Math.PI / 2 + ((f / (fronds - 1)) - 0.5) * 2.3 + (rnd() - 0.5) * 0.15;
    const L = size * (0.5 + rnd() * 0.2);
    const sx = size / 2, sy = size * 0.97;
    const curl = (rnd() - 0.5) * 0.7 + (a > -Math.PI / 2 ? 0.2 : -0.2);
    const pts: [number, number, number][] = [];
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ang = a + curl * t * t;
      const lx = sx + Math.cos(a) * L * t * 0.9 + Math.sin(a) * 0;
      const ly = sy + Math.sin(a) * L * t * 0.9 + t * t * L * 0.25;
      pts.push([lx + Math.cos(ang + Math.PI / 2) * curl * t * t * 12, ly, ang]);
    }
    ctx.strokeStyle = "#274d1c";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
    for (let i = 2; i < pts.length; i++) {
      const t = i / pts.length;
      const len = L * 0.2 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 4;
      for (const side of [-1, 1]) {
        const ang = a + side * (1.15 - 0.45 * t);
        ctx.save();
        ctx.translate(pts[i][0], pts[i][1]);
        ctx.rotate(ang);
        const hue = 100 + rnd() * 25;
        ctx.fillStyle = `hsl(${hue},55%,${20 + t * 14 + rnd() * 5}%)`;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(len * 0.5, -len * 0.14, len, 0);
        ctx.quadraticCurveTo(len * 0.5, len * 0.14, 0, 0);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  return canvasToCutout(cv, [40, 80, 30], q.aniso);
}

export function makeFlowerCard(q: Quality, size = 256) {
  const cv = document.createElement("canvas");
  cv.width = size; cv.height = size;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const cols = [["#f2f0e6", "#e8c24a"], ["#c46ad8", "#f6e27a"], ["#e4574b", "#3a2a10"], ["#f4d34a", "#7a4a10"]];
  const rnd = mulberry32(900);
  for (let i = 0; i < 7; i++) {
    const x = size * (0.12 + rnd() * 0.76);
    const topY = size * (0.2 + rnd() * 0.45);
    const [petal, centre] = cols[i % cols.length];
    ctx.strokeStyle = "#2e5a22";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x, size);
    ctx.quadraticCurveTo(x + (rnd() - 0.5) * 30, (size + topY) / 2, x, topY);
    ctx.stroke();
    ctx.fillStyle = "#3a7028";
    ctx.beginPath();
    ctx.ellipse(x + 8, size * 0.8, 10, 4, -0.5, 0, Math.PI * 2);
    ctx.fill();
    const pr = size * 0.055;
    ctx.fillStyle = petal;
    for (let p = 0; p < 6; p++) {
      const a = (p / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * pr, topY + Math.sin(a) * pr, pr * 0.9, pr * 0.55, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = centre;
    ctx.beginPath();
    ctx.arc(x, topY, pr * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasToCutout(cv, [60, 110, 40], q.aniso);
}

// ---------------------------------------------------------------------------------------------
// Eye & water
// ---------------------------------------------------------------------------------------------
export function makeEyeTexture(q: Quality) {
  const W = 512, H = 256;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#1a1208";
  ctx.fillRect(0, 0, W, H);
  // +z of a three.js sphere faces u=0.25, v=0.5
  const cx = W * 0.25, cy = H * 0.5;
  const R = H * 0.34;
  const g = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R);
  g.addColorStop(0, "#f2b32a");
  g.addColorStop(0.45, "#d98a14");
  g.addColorStop(0.85, "#8a4a0a");
  g.addColorStop(1, "#2a1606");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  // iris fibres
  ctx.strokeStyle = "rgba(255,225,120,0.35)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.3, cy + Math.sin(a) * R * 0.3);
    ctx.lineTo(cx + Math.cos(a) * R * 0.95, cy + Math.sin(a) * R * 0.95);
    ctx.stroke();
  }
  // vertical slit pupil
  ctx.fillStyle = "#050302";
  ctx.beginPath();
  ctx.ellipse(cx, cy, R * 0.15, R * 0.88, 0, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = q.aniso;
  return t;
}

export function makeWaterNormal(q: Quality, size = 256) {
  const W = size, H = size;
  const hf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H;
    hf[y * W + x] = tileFbm(u * 6, v * 6, 6, 4, 61) + 0.5 * tileFbm(u * 14 + 3, v * 14, 14, 3, 62);
  }
  const nrm = heightToNormal(hf, W, H, 7);
  return dataTex(nrm, W, H, false, q.aniso);
}
