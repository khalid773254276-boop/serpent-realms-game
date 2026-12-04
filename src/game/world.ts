// World definition: analytic terrain height field, static props & collision queries.
// Pure TypeScript with no DOM dependency so it can be unit tested in Node.
import { fbm, mulberry32, smoothstep, clamp } from "./noise";

export interface RegionConfig {
  id: string;
  name: string;
  chapter: number;
  /** height amplitude multiplier */
  relief: number;
  /** tree density multiplier */
  trees: number;
  /** how open the glades are (0 = dense, 1 = sparse) */
  openness: number;
  /** brand colour used by the UI and by the fog / sky tint */
  tint: [number, number, number];
  ambient: "forest" | "mountain" | "crystal" | "ruins" | "shadow";
}

/** The long-term world roadmap. Only Emerald Forest is playable today; the rest are generated but
 *  not yet quest-complete, which is why they are locked in the UI. */
export const REGIONS: RegionConfig[] = [
  { id: "emerald-forest", name: "Emerald Forest", chapter: 1, relief: 1, trees: 1, openness: 0, tint: [0.58, 0.7, 0.66], ambient: "forest" },
  { id: "mountain-kingdom", name: "Mountain Kingdom", chapter: 2, relief: 2.6, trees: 0.45, openness: 0.6, tint: [0.62, 0.68, 0.74], ambient: "mountain" },
  { id: "crystal-valley", name: "Crystal Valley", chapter: 3, relief: 1.4, trees: 0.6, openness: 0.3, tint: [0.6, 0.72, 0.8], ambient: "crystal" },
  { id: "ancient-ruins", name: "Ancient Ruins", chapter: 4, relief: 0.8, trees: 0.35, openness: 0.7, tint: [0.66, 0.64, 0.55], ambient: "ruins" },
  { id: "shadow-lands", name: "Shadow Lands", chapter: 5, relief: 1.8, trees: 1.2, openness: -0.4, tint: [0.38, 0.42, 0.46], ambient: "shadow" },
];

export const WORLD_SIZE = 256;
export const HALF = WORLD_SIZE / 2;
export const CHUNK = 32;
export const CHUNKS = WORLD_SIZE / CHUNK;
export const PLAY_RADIUS = 112;
export const WATER_LEVEL = -1.7;
export const POND = { x: 38, z: -34, r: 15 };
export const SPAWN = { x: 0, z: 0 };

/** Pure terrain surface (no props). `relief` lets other regions reuse the same generator. */
export function terrainHeight(x: number, z: number, relief = 1): number {
  let h = fbm(x / 95, z / 95, 4, 11) * 11 * relief;
  h += fbm(x / 30 + 40, z / 30 - 12, 3, 23) * 1.8;
  h += fbm(x / 7 + 9, z / 7 + 3, 2, 37) * 0.22;
  h += fbm(x / 2.4, z / 2.4, 2, 53) * 0.05;
  // pond basin
  const dp = Math.hypot(x - POND.x, z - POND.z);
  h -= 5.2 * Math.exp(-(dp * dp) / (2 * (POND.r * 0.62) ** 2));
  // spawn clearing – gently flatten
  const ds = Math.hypot(x - SPAWN.x, z - SPAWN.z);
  const flat = 1 - smoothstep(6, 22, ds);
  h = h * (1 - flat * 0.8) + 0.6 * flat * 0.8;
  // mountain rim keeps the player inside the world
  const r = Math.hypot(x, z);
  h += smoothstep(PLAY_RADIUS - 8, HALF + 4, r) * 16 * Math.max(1, relief * 0.9);
  return h;
}

export interface Tree { x: number; z: number; y: number; s: number; rot: number; variant: number; r: number }
export interface Plant { x: number; z: number; y: number; s: number; rot: number; variant: number }
export interface Rock { x: number; z: number; y: number; rx: number; rz: number; h: number; rot: number }
export interface Log { x: number; z: number; ax: number; az: number; half: number; r: number; y0: number; y1: number; rot: number; tilt: number; cy: number }

const CELL = 8;
const GRID = Math.ceil(WORLD_SIZE / CELL);

export class World {
  trees: Tree[] = [];
  bushes: Plant[] = [];
  ferns: Plant[] = [];
  grass: Plant[] = [];
  flowers: Plant[] = [];
  mushrooms: Plant[] = [];
  rocks: Rock[] = [];
  logs: Log[] = [];

  private rockCells: Rock[][] = [];
  private logCells: Log[][] = [];
  private treeCells: Tree[][] = [];

  readonly region: RegionConfig;

  constructor(public quality = 1, seed = 1337, region: RegionConfig = REGIONS[0]) {
    this.region = region;
    for (let i = 0; i < GRID * GRID; i++) {
      this.rockCells.push([]);
      this.logCells.push([]);
      this.treeCells.push([]);
    }
    this.generate(seed);
  }

  private cellIndex(x: number, z: number) {
    const cx = clamp(Math.floor((x + HALF) / CELL), 0, GRID - 1);
    const cz = clamp(Math.floor((z + HALF) / CELL), 0, GRID - 1);
    return cz * GRID + cx;
  }

  private insertRadius<T>(cells: T[][], item: T, x: number, z: number, rad: number) {
    const x0 = clamp(Math.floor((x - rad + HALF) / CELL), 0, GRID - 1);
    const x1 = clamp(Math.floor((x + rad + HALF) / CELL), 0, GRID - 1);
    const z0 = clamp(Math.floor((z - rad + HALF) / CELL), 0, GRID - 1);
    const z1 = clamp(Math.floor((z + rad + HALF) / CELL), 0, GRID - 1);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) cells[cz * GRID + cx].push(item);
  }

  /** height of the raw terrain in this region */
  terrainAt(x: number, z: number): number {
    return terrainHeight(x, z, this.region.relief);
  }

  slope(x: number, z: number): number {
    const e = 0.5;
    const h = this.terrainAt.bind(this);
    const dx = (h(x + e, z) - h(x - e, z)) / (2 * e);
    const dz = (h(x, z + e) - h(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  isWater(x: number, z: number) {
    return this.terrainAt(x, z) < WATER_LEVEL;
  }

  private generate(seed: number) {
    const rnd = mulberry32(seed);
    const q = this.quality;
    const inClear = (x: number, z: number, pad = 0) => Math.hypot(x - SPAWN.x, z - SPAWN.z) < 13 + pad;
    const okLand = (x: number, z: number, maxSlope: number) => {
      const h = this.terrainAt(x, z);
      return h > WATER_LEVEL + 0.25 && this.slope(x, z) < maxSlope && Math.hypot(x, z) < HALF - 3;
    };

    // ---- Rocks (ellipsoidal domes; also used for collision) ----
    const rockN = Math.floor(150 * q * Math.max(0.6, this.region.relief * 0.5 + 0.5));
    for (let i = 0, tries = 0; i < rockN && tries < rockN * 20; tries++) {
      const x = (rnd() * 2 - 1) * (HALF - 4);
      const z = (rnd() * 2 - 1) * (HALF - 4);
      if (inClear(x, z, 3) || !okLand(x, z, 1.0)) continue;
      const size = 0.35 + Math.pow(rnd(), 2.4) * 2.4;
      const rock: Rock = {
        x, z,
        y: this.terrainAt(x, z) - size * 0.12,
        rx: size * (0.9 + rnd() * 0.5),
        rz: size * (0.8 + rnd() * 0.5),
        h: size * (0.5 + rnd() * 0.35),
        rot: rnd() * Math.PI,
      };
      this.rocks.push(rock);
      this.insertRadius(this.rockCells, rock, x, z, Math.max(rock.rx, rock.rz));
      i++;
    }

    // ---- Fallen logs (climbable) ----
    const logN = Math.floor(34 * q);
    for (let i = 0, tries = 0; i < logN && tries < logN * 30; tries++) {
      const x = (rnd() * 2 - 1) * (HALF - 12);
      const z = (rnd() * 2 - 1) * (HALF - 12);
      if (inClear(x, z, 4) || !okLand(x, z, 0.35)) continue;
      const rot = rnd() * Math.PI * 2;
      const ax = Math.cos(rot);
      const az = Math.sin(rot);
      const half = 2.2 + rnd() * 3.2;
      const r = 0.22 + rnd() * 0.3;
      const ex0 = this.terrainAt(x - ax * half, z - az * half);
      const ex1 = this.terrainAt(x + ax * half, z + az * half);
      if (ex0 < WATER_LEVEL + 0.2 || ex1 < WATER_LEVEL + 0.2) continue;
      // log rests on the higher end, slightly sunk at the middle
      const y0 = ex0 + r * 0.55;
      const y1 = ex1 + r * 0.55;
      const lg: Log = { x, z, ax, az, half, r, y0, y1, rot, tilt: Math.atan2(y1 - y0, half * 2), cy: (y0 + y1) / 2 };
      this.logs.push(lg);
      this.insertRadius(this.logCells, lg, x, z, half + r);
      i++;
    }

    // ---- Trees: clustered via noise to create glades ----
    const treeN = Math.floor(1200 * q * this.region.trees);
    for (let i = 0, tries = 0; i < treeN && tries < treeN * 8; tries++) {
      const x = (rnd() * 2 - 1) * (HALF - 1);
      const z = (rnd() * 2 - 1) * (HALF - 1);
      if (inClear(x, z, 2) || !okLand(x, z, 0.75)) continue;
      const density = 0.5 + this.region.openness + 0.9 * fbm(x / 26, z / 26, 3, 77); // <0 => open glade
      if (rnd() > density) continue;
      const s = 0.75 + rnd() * 0.75;
      const r = 0.45 * s + 0.1;
      // avoid overlap with neighbouring trunk
      let overlap = false;
      for (const t of this.nearbyTrees(x, z, 4)) {
        if (Math.hypot(t.x - x, t.z - z) < t.r + r + 1.2) { overlap = true; break; }
      }
      if (overlap) continue;
      const tree: Tree = { x, z, y: this.terrainAt(x, z), s, rot: rnd() * Math.PI * 2, variant: Math.floor(rnd() * 3), r };
      this.trees.push(tree);
      this.insertRadius(this.treeCells, tree, x, z, 3.5);
      i++;
    }

    const scatter = (count: number, maxSlope: number, out: Plant[], minS: number, maxS: number, variants: number, clear = 0, minDist = 0) => {
      for (let i = 0, tries = 0; i < count && tries < count * 4; tries++) {
        const x = (rnd() * 2 - 1) * (HALF - 2);
        const z = (rnd() * 2 - 1) * (HALF - 2);
        if (inClear(x, z, clear) && clear > 0) continue;
        const y = this.terrainAt(x, z);
        if (y < WATER_LEVEL + 0.1 || this.slope(x, z) > maxSlope) continue;
        if (minDist > 0 && this.treeNear(x, z, minDist)) continue;
        out.push({ x, z, y, s: minS + rnd() * (maxS - minS), rot: rnd() * Math.PI * 2, variant: Math.floor(rnd() * variants) });
        i++;
      }
    };
    scatter(Math.floor(520 * q), 0.7, this.bushes, 0.8, 1.7, 2, 0, 1.0);
    scatter(Math.floor(1700 * q), 0.8, this.ferns, 0.7, 1.5, 2, 0, 0.5);
    scatter(Math.floor(30000 * q), 0.9, this.grass, 0.55, 1.1, 3);
    scatter(Math.floor(420 * q), 0.6, this.flowers, 0.7, 1.2, 3, 3);
    scatter(Math.floor(260 * q), 0.6, this.mushrooms, 0.6, 1.4, 2, 5, 0.6);
  }

  nearbyTrees(x: number, z: number, _rad: number): Tree[] {
    return this.treeCells[this.cellIndex(x, z)];
  }

  /** true if any trunk is within `d` metres (habitat queries) */
  treeNearish(x: number, z: number, d: number) {
    return this.nearbyTrees(x, z, d).some((t) => Math.hypot(t.x - x, t.z - z) < t.r + d);
  }

  private treeNear(x: number, z: number, d: number) {
    for (const t of this.treeCells[this.cellIndex(x, z)]) if (Math.hypot(t.x - x, t.z - z) < t.r + d) return true;
    return false;
  }

  /** Full ground height including rocks and logs. */
  groundHeight(x: number, z: number): number {
    let h = this.terrainAt(x, z);
    const ci = this.cellIndex(x, z);
    const rocks = this.rockCells[ci];
    for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i];
      const dx = x - r.x;
      const dz = z - r.z;
      const c = Math.cos(r.rot);
      const s = Math.sin(r.rot);
      const lx = (dx * c + dz * s) / r.rx;
      const lz = (-dx * s + dz * c) / r.rz;
      const q = lx * lx + lz * lz;
      if (q < 1) {
        const top = r.y + r.h * Math.sqrt(1 - q);
        if (top > h) h = top;
      }
    }
    const logs = this.logCells[ci];
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      const dx = x - l.x;
      const dz = z - l.z;
      const along = dx * l.ax + dz * l.az;
      const lat = -dx * l.az + dz * l.ax;
      if (Math.abs(lat) < l.r && Math.abs(along) < l.half) {
        const yc = l.y0 + ((along + l.half) / (2 * l.half)) * (l.y1 - l.y0);
        const top = yc + Math.sqrt(l.r * l.r - lat * lat);
        if (top > h) h = top;
      }
    }
    return h;
  }

  /** Ground normal via central differences of the full height field */
  groundNormal(x: number, z: number, out: { x: number; y: number; z: number }, e = 0.25) {
    const hx = this.groundHeight(x + e, z) - this.groundHeight(x - e, z);
    const hz = this.groundHeight(x, z + e) - this.groundHeight(x, z - e);
    const nx = -hx / (2 * e);
    const nz = -hz / (2 * e);
    const l = Math.hypot(nx, 1, nz);
    out.x = nx / l;
    out.y = 1 / l;
    out.z = nz / l;
  }

  /** Push (x,z) out of tree trunks. Returns true if a correction was applied. */
  resolveTrees(p: { x: number; z: number }, radius: number): boolean {
    let hit = false;
    const x0 = clamp(Math.floor((p.x - 3 + HALF) / CELL), 0, GRID - 1);
    const x1 = clamp(Math.floor((p.x + 3 + HALF) / CELL), 0, GRID - 1);
    const z0 = clamp(Math.floor((p.z - 3 + HALF) / CELL), 0, GRID - 1);
    const z1 = clamp(Math.floor((p.z + 3 + HALF) / CELL), 0, GRID - 1);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const arr = this.treeCells[cz * GRID + cx];
        for (let i = 0; i < arr.length; i++) {
          const t = arr[i];
          const dx = p.x - t.x;
          const dz = p.z - t.z;
          const min = t.r + radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < min * min) {
            const d = Math.sqrt(d2) || 1e-4;
            p.x = t.x + (dx / d) * min;
            p.z = t.z + (dz / d) * min;
            hit = true;
          }
        }
      }
    }
    return hit;
  }

  /** True if a world-space sphere intersects a tree trunk (used by camera) */
  sphereHitsTree(x: number, y: number, z: number, rad: number): boolean {
    const ci = this.cellIndex(x, z);
    const cx = ci % GRID;
    const cz = Math.floor(ci / GRID);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const gx = cx + ox;
        const gz = cz + oz;
        if (gx < 0 || gz < 0 || gx >= GRID || gz >= GRID) continue;
        for (const t of this.treeCells[gz * GRID + gx]) {
          if (y < t.y + 18 && Math.hypot(t.x - x, t.z - z) < t.r + rad) return true;
        }
      }
    }
    return false;
  }
}
