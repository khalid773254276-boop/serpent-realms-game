// Deterministic noise + RNG utilities (pure, no DOM — testable in Node)

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function rnd() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth value noise in [-1,1] */
export function valueNoise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return (top + (bot - top) * v) * 2 - 1;
}

export function fbm(x: number, y: number, octaves = 5, seed = 0, lacunarity = 2.03, gain = 0.5): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, y * freq, seed + i * 101) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Tileable periodic noise (period = integer cells) for texture generation */
export function tileNoise(x: number, y: number, period: number, seed = 0, periodY = period): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);
  const p = (n: number) => ((n % period) + period) % period;
  const py = (n: number) => ((n % periodY) + periodY) % periodY;
  const a = hash2(p(ix), py(iy), seed);
  const b = hash2(p(ix + 1), py(iy), seed);
  const c = hash2(p(ix), py(iy + 1), seed);
  const d = hash2(p(ix + 1), py(iy + 1), seed);
  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return top + (bot - top) * v; // [0,1]
}

export function tileFbm(x: number, y: number, basePeriod: number, octaves: number, seed = 0): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let per = basePeriod;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(x * f, y * f, per, seed + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
    per *= 2;
  }
  return sum / norm;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
