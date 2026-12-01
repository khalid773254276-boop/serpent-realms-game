// Procedural serpent locomotion + anatomy. Pure math (no DOM / WebGL) so it is unit-testable in Node.
//
// Model:
//  * A "guide point" travels with the player's steering heading.
//  * The head sits on a lateral sinusoid around the guide (serpentine gait).
//  * The body is follow-the-leader: every ring is sampled at fixed arc length behind the head
//    on the recorded head path, so the body physically tracks the same sinuous track.
//  * Rings are pushed onto the real ground height (terrain + rocks + logs), rolled to the slope,
//    smoothed, and given an anatomical radius profile (head, neck, girth, tapering tail).
import { World, PLAY_RADIUS, WATER_LEVEL } from "./world";
import { clamp, smoothstep, lerp } from "./noise";

export const RING_HEAD = 14;
export const RING_NECK = 22;
export const RING_BODY = 110;
export const RINGS = RING_HEAD + RING_NECK + RING_BODY; // 146

export interface SnakeInput {
  dirX: number; // desired world direction (length 0..1)
  dirZ: number;
  sprint: boolean;
  strike: boolean;
}

export interface Bulge { s: number; amp: number; life: number }

/** Head length as a fraction of the length scale k (real snakes: ~8-10% of body length). */
export const HEAD_LEN = 0.26;
/** Neck half-width in k units (narrower than the head, as in every real snake). */
const NECK_W = 0.0615;
const BODY_R0 = 0.135; // max body half-width in k-units

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

// Head profile as [normalised head position, half width] — snout tip, eye line, jaw hinge.
const HEAD_TABLE: [number, number][] = [
  [0.0, 0.0],
  [0.035, 0.017],
  [0.11, 0.033],
  [0.21, 0.049],
  [0.33, 0.061],
  [0.46, 0.069],
  [0.6, 0.0705],
  [0.76, 0.0625],
  [0.89, 0.057],
  [1.0, 0.0545],
];

function headWidthQ(hq: number): number {
  const n = HEAD_TABLE.length;
  if (hq <= 0) return 0;
  if (hq >= 1) return HEAD_TABLE[n - 1][1];
  let i = 0;
  while (i < n - 2 && hq > HEAD_TABLE[i + 1][0]) i++;
  const [qa, wa] = HEAD_TABLE[i];
  const [qb, wb] = HEAD_TABLE[i + 1];
  const w0 = HEAD_TABLE[Math.max(0, i - 1)][1];
  const w3 = HEAD_TABLE[Math.min(n - 1, i + 2)][1];
  const t = (hq - qa) / (qb - qa);
  return Math.max(0, catmull(w0, wa, wb, w3, t));
}

/** Half width / half height of the cross-section at arc-length s (metres) for a snake of length L */
export function profileAt(s: number, k: number, L: number, out: { w: number; h: number }) {
  const q = s / k;
  const headEnd = HEAD_LEN * k;
  let w: number;
  if (s < headEnd) {
    w = headWidthQ(s / headEnd);
  } else {
    const u = clamp((s - headEnd) / Math.max(0.01, L - headEnd), 0, 1);
    // narrow neck, then the body swells before the long tail taper
    w = lerp(NECK_W, BODY_R0, smoothstep(0.16, 0.52, u));
    w *= 1 - Math.pow(smoothstep(0.5, 1.0, u), 1.35) * 0.965;
  }
  // a snake's head is flattened top-to-bottom; the body is nearly round
  const hr = lerp(0.68, 0.97, smoothstep(0.05, 0.55, q));
  out.w = w * k;
  out.h = w * k * hr;
}

export function lengthScale(L: number) {
  return Math.pow(clamp(L / 3, 0.6, 3), 0.6);
}

/** Ring arc-length positions (denser at the head for facial detail) */
export function ringS(k: number, L: number, out: Float32Array) {
  const a = 0.12 * k;
  const b = 0.5 * k;
  let n = 0;
  for (let i = 0; i < RING_HEAD; i++) out[n++] = (a * i) / RING_HEAD;
  for (let j = 0; j < RING_NECK; j++) out[n++] = a + ((b - a) * j) / RING_NECK;
  for (let m = 0; m < RING_BODY; m++) out[n++] = b + ((L - b) * m) / (RING_BODY - 1);
}

export class SnakeSim {
  // kinematic state
  gx = 0; gz = 0; // guide point
  hx = 0; hz = 0; // head position (xz)
  heading = 0;
  speed = 0;
  travelled = 0; // distance travelled by guide (gait phase)
  gaitAmp = 0;
  length = 2.6;
  targetLength = 2.6;
  k = 1;
  lift = 0.1; // head raise (m)
  strikeT = -1; // <0 idle, else 0..1
  strikeCooldown = 0;
  strikeExt = 0;
  tongueT = 0;
  time = 0;
  stamina = 100;
  inWater = false;
  blocked = false;
  bulges: Bulge[] = [];
  swayPhase = 0;

  // history (xz pairs, index 0 = head)
  private px: number[] = [];
  private pz: number[] = [];
  private readonly step = 0.04;

  // ring outputs (world space)
  s = new Float32Array(RINGS);
  cx = new Float32Array(RINGS);
  cy = new Float32Array(RINGS);
  cz = new Float32Array(RINGS);
  tx = new Float32Array(RINGS); ty = new Float32Array(RINGS); tz = new Float32Array(RINGS);
  ux = new Float32Array(RINGS); uy = new Float32Array(RINGS); uz = new Float32Array(RINGS);
  rx = new Float32Array(RINGS); ry = new Float32Array(RINGS); rz = new Float32Array(RINGS);
  w = new Float32Array(RINGS);
  h = new Float32Array(RINGS);
  private groundC = new Float32Array(RINGS);
  private roll = new Float32Array(RINGS);
  private tmpY = new Float32Array(RINGS);
  private tmpX = new Float32Array(RINGS);
  private tmpZ = new Float32Array(RINGS);
  private prof = { w: 0, h: 0 };

  tipX = 0; tipY = 0; tipZ = 0; // snout tip in world space
  speedFactor = 1;
  /** global player speed preference; sprint remains an additional stamina-limited boost */
  speedMultiplier = 1;
  grade = 0;

  constructor(private world: World, x = 0, z = 0, heading = 0) {
    this.reset(x, z, heading);
  }

  reset(x: number, z: number, heading: number) {
    this.gx = this.hx = x;
    this.gz = this.hz = z;
    this.heading = heading;
    this.speed = 0;
    this.length = 2.6;
    this.targetLength = 2.6;
    this.k = lengthScale(this.length);
    this.stamina = 100;
    this.bulges = [];
    this.strikeT = -1;
    // resting S-curve behind head
    this.px = [];
    this.pz = [];
    const dx = Math.cos(heading);
    const dz = Math.sin(heading);
    const total = 14;
    for (let d = 0; d <= total; d += this.step) {
      const lat = 0.28 * Math.sin(d * 2.7) * smoothstep(0, 0.8, d) * (this.k);
      this.px.push(x - dx * d - dz * lat);
      this.pz.push(z - dz * d + dx * lat);
    }
    this.gaitAmp = 0;
    this.update(0.016, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  }

  grow(amount: number, preySize: number) {
    this.targetLength = Math.min(7.5, this.targetLength + amount);
    this.bulges.push({ s: 0.1, amp: 0.35 + preySize * 0.5, life: 1 });
  }

  get maxSpeed() {
    return 2.7 * Math.pow(this.k, 0.25) * this.speedMultiplier;
  }

  update(dt: number, input: SnakeInput) {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const world = this.world;
    this.length += (this.targetLength - this.length) * Math.min(1, dt * 1.5);
    this.k = lengthScale(this.length);
    const k = this.k;

    // ---- steering ----
    const mag = Math.hypot(input.dirX, input.dirZ);
    let targetSpeed = 0;
    if (mag > 0.08) {
      const want = Math.atan2(input.dirZ, input.dirX);
      let d = want - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      // tight turns are limited by speed (body has to follow) but head can always pivot slowly
      const maxTurn = 1.1 + (this.speed / (0.55 * k)) * 0.9;
      this.heading += clamp(d, -maxTurn * dt, maxTurn * dt) * Math.min(1, Math.abs(d) * 2 + 0.3);
      const sprinting = input.sprint && this.stamina > 4;
      targetSpeed = Math.min(1, mag) * this.maxSpeed * (sprinting ? 1.95 : 1);
      if (sprinting) this.stamina = Math.max(0, this.stamina - 22 * dt);
      else this.stamina = Math.min(100, this.stamina + 9 * dt);
      if (d * d > 2.2) targetSpeed *= 0.45; // reversing direction is slow
    } else {
      this.stamina = Math.min(100, this.stamina + 16 * dt);
    }
    if (this.strikeT >= 0) targetSpeed *= 0.35;

    // terrain-dependent speed
    const ahead = 0.35 * k + 0.15;
    const dirx = Math.cos(this.heading);
    const dirz = Math.sin(this.heading);
    const gH = world.groundHeight(this.hx, this.hz);
    const aH = world.groundHeight(this.hx + dirx * ahead, this.hz + dirz * ahead);
    this.grade = (aH - gH) / ahead;
    this.inWater = gH < WATER_LEVEL + 0.12;
    let sf = 1;
    if (this.grade > 0) sf = 1 - clamp(this.grade, 0, 1.2) * 0.55;
    else sf = 1 + clamp(-this.grade, 0, 0.6) * 0.25;
    if (this.inWater) sf *= 0.6;
    this.speedFactor = sf;
    targetSpeed *= sf;

    const accel = targetSpeed > this.speed ? 4.2 : 6.5;
    this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-accel * dt));
    if (this.speed < 0.01 && targetSpeed === 0) this.speed = 0;

    // ---- gait: lateral sinusoid on head about the guide ----
    const speedN = clamp(this.speed / this.maxSpeed, 0, 2);
    const ampTarget = (0.17 * k * clamp(speedN * 1.6, 0, 1)) * (1 - 0.35 * clamp(speedN - 1, 0, 1));
    this.gaitAmp += (ampTarget - this.gaitAmp) * (1 - Math.exp(-3 * dt));
    const wavelength = (1.5 + 0.35 * clamp(speedN - 1, 0, 1)) * k;

    // ---- advance guide ----
    let step = this.speed * dt;
    // slope block: refuse to climb near-vertical faces
    this.blocked = false;
    if (step > 1e-5) {
      const nx = this.gx + dirx * step;
      const nz = this.gz + dirz * step;
      const h1 = world.groundHeight(nx, nz);
      const hh = world.groundHeight(this.gx, this.gz);
      const g = (h1 - hh) / step;
      if (g > 1.15 && h1 - hh > 0.04) {
        this.blocked = true;
        this.speed *= 0.5;
        step = 0;
      }
    }
    this.gx += dirx * step;
    this.gz += dirz * step;
    this.travelled += step;
    const r = Math.hypot(this.gx, this.gz);
    if (r > PLAY_RADIUS) {
      this.gx *= PLAY_RADIUS / r;
      this.gz *= PLAY_RADIUS / r;
    }

    // head offset from guide (gait)
    const lat = this.gaitAmp * Math.sin((this.travelled / wavelength) * Math.PI * 2);
    this.swayPhase += dt * 0.8;
    const idleSway = (1 - clamp(speedN * 3, 0, 1)) * 0.05 * k * Math.sin(this.swayPhase);
    let nhx = this.gx - dirz * (lat + idleSway);
    let nhz = this.gz + dirx * (lat + idleSway);
    const p = { x: nhx, z: nhz };
    const bumped = world.resolveTrees(p, 0.1 * k + 0.05);
    nhx = p.x;
    nhz = p.z;
    if (bumped) {
      // slide the guide so the snake glides around trunks instead of tunnelling
      this.gx = nhx + dirz * (lat + idleSway);
      this.gz = nhz - dirx * (lat + idleSway);
      this.speed *= 0.92;
    }
    this.hx = nhx;
    this.hz = nhz;

    this.pushHistory();

    // ---- strike ----
    this.strikeCooldown = Math.max(0, this.strikeCooldown - dt);
    if (input.strike && this.strikeT < 0 && this.strikeCooldown <= 0) {
      this.strikeT = 0;
      this.strikeCooldown = 1.0;
    }
    if (this.strikeT >= 0) {
      this.strikeT += dt / 0.62;
      if (this.strikeT >= 1) this.strikeT = -1;
    }
    const t = this.strikeT;
    let ext = 0;
    let liftBoost = 0;
    if (t >= 0) {
      if (t < 0.3) {
        const a = t / 0.3;
        ext = -0.22 * Math.sin(a * Math.PI * 0.5) * k;
        liftBoost = 0.28 * a * k;
      } else if (t < 0.46) {
        const a = (t - 0.3) / 0.16;
        const e = 1 - Math.pow(1 - a, 3);
        ext = lerp(-0.22, 1.0, e) * k;
        liftBoost = lerp(0.28, 0.12, e) * k;
      } else {
        const a = (t - 0.46) / 0.54;
        const e = smoothstep(0, 1, a);
        ext = lerp(1.0, 0, e) * k;
        liftBoost = lerp(0.12, 0, e) * k;
      }
    }
    this.strikeExt = ext;

    // head lift: alert raise when idle, low when slithering
    const idle = 1 - clamp(speedN * 2.5, 0, 1);
    const liftTarget = (0.03 + idle * 0.2) * k + liftBoost + (this.grade > 0.35 ? 0.05 : 0);
    this.lift += (liftTarget - this.lift) * (1 - Math.exp(-(liftBoost > 0 ? 14 : 4) * dt));

    this.tongueT += dt;

    // bulges (swallowed prey) travel down the body
    for (const b of this.bulges) {
      b.s += dt * 0.42 * k;
      b.life -= dt / 5;
    }
    this.bulges = this.bulges.filter((b) => b.life > 0 && b.s < this.length * 0.7);

    this.buildRings();
  }

  private pushHistory() {
    const px = this.px;
    const pz = this.pz;
    px[0] = this.hx;
    pz[0] = this.hz;
    const step = this.step;
    let guard = 0;
    while (guard++ < 40) {
      const dx = px[0] - px[1];
      const dz = pz[0] - pz[1];
      const d = Math.hypot(dx, dz);
      if (d <= step) break;
      const nx = px[1] + (dx / d) * step;
      const nz = pz[1] + (dz / d) * step;
      px.splice(1, 0, nx);
      pz.splice(1, 0, nz);
    }
    const need = Math.ceil((this.length * 1.12 + 1.5) / step);
    if (px.length > need) {
      px.length = need;
      pz.length = need;
    }
  }

  private buildRings() {
    const L = this.length;
    const k = this.k;
    const world = this.world;
    ringS(k, L, this.s);

    // 1) sample the path history at ring arc-lengths
    const px = this.px;
    const pz = this.pz;
    let seg = 0;
    let segStart = 0;
    let segLen = Math.hypot(px[0] - px[1], pz[0] - pz[1]);
    for (let i = 0; i < RINGS; i++) {
      const s = this.s[i];
      while (s > segStart + segLen && seg < px.length - 2) {
        segStart += segLen;
        seg++;
        segLen = Math.hypot(px[seg] - px[seg + 1], pz[seg] - pz[seg + 1]);
      }
      const f = segLen > 1e-6 ? clamp((s - segStart) / segLen, 0, 1) : 0;
      this.tmpX[i] = lerp(px[seg], px[seg + 1], f);
      this.tmpZ[i] = lerp(pz[seg], pz[seg + 1], f);
    }

    // 2) Laplacian smoothing of the path to remove polyline kinks (head fixed)
    for (let pass = 0; pass < 3; pass++) {
      let ax = this.tmpX[0];
      let az = this.tmpZ[0];
      for (let i = 1; i < RINGS - 1; i++) {
        const cxn = this.tmpX[i];
        const czn = this.tmpZ[i];
        this.tmpX[i] = cxn * 0.5 + (ax + this.tmpX[i + 1]) * 0.25;
        this.tmpZ[i] = czn * 0.5 + (az + this.tmpZ[i + 1]) * 0.25;
        ax = cxn;
        az = czn;
      }
    }

    // 3) strike / neck pose in XZ: extend head forward, S-curve cock-back
    const hdirx = this.tmpX[0] - this.tmpX[Math.min(RINGS - 1, 20)];
    const hdirz = this.tmpZ[0] - this.tmpZ[Math.min(RINGS - 1, 20)];
    const hl = Math.hypot(hdirx, hdirz) || 1;
    const fx = hdirx / hl;
    const fz = hdirz / hl;
    const neckLen = 1.0 * k;
    const sway = Math.sin(this.swayPhase * 1.3) * 0.06 * k;
    for (let i = 0; i < RINGS; i++) {
      const s = this.s[i];
      if (s > neckLen) break;
      const wgt = 1 - smoothstep(0, neckLen, s);
      const e = this.strikeExt * wgt * wgt;
      this.tmpX[i] += fx * e - fz * sway * wgt;
      this.tmpZ[i] += fz * e + fx * sway * wgt;
    }

    // 4) ground contact
    const tmp = this.prof;
    for (let i = 0; i < RINGS; i++) {
      const im = Math.max(0, i - 1);
      const ip = Math.min(RINGS - 1, i + 1);
      let tx = this.tmpX[im] - this.tmpX[ip];
      let tz = this.tmpZ[im] - this.tmpZ[ip];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      profileAt(this.s[i], k, L, tmp);
      const breathe = 1 + 0.014 * Math.sin(this.time * 2.1 - this.s[i] * 1.2);
      let wv = tmp.w * breathe;
      let hv = tmp.h * breathe;
      // swallowed-prey bulges
      for (let b = 0; b < this.bulges.length; b++) {
        const bl = this.bulges[b];
        const d = (this.s[i] - bl.s) / (0.22 * k);
        const g = Math.exp(-d * d) * bl.amp * Math.min(1, bl.life * 2);
        wv *= 1 + g * 0.5;
        hv *= 1 + g * 0.65;
      }
      this.w[i] = wv;
      this.h[i] = hv;
      // right vector in plan (R = T x Up for Up=(0,1,0)) -> (-tz, 0, tx)... use tz,-tx convention
      const rxp = -tz;
      const rzp = tx;
      const cx = this.tmpX[i];
      const cz = this.tmpZ[i];
      const hC = world.groundHeight(cx, cz);
      const hR = world.groundHeight(cx + rxp * wv * 0.8, cz + rzp * wv * 0.8);
      const hL = world.groundHeight(cx - rxp * wv * 0.8, cz - rzp * wv * 0.8);
      const g = Math.max(hC, (hR + hL) * 0.5);
      this.groundC[i] = g;
      this.roll[i] = Math.atan2(hR - hL, 1.6 * Math.max(wv, 0.01));
      this.tmpY[i] = g + hv * 0.86;
      this.cx[i] = cx;
      this.cz[i] = cz;
    }

    // 5) vertical smoothing (without sinking into the ground) + head lift profile
    for (let pass = 0; pass < 2; pass++) {
      let prev = this.tmpY[0];
      for (let i = 1; i < RINGS - 1; i++) {
        const cur = this.tmpY[i];
        const sm = cur * 0.5 + (prev + this.tmpY[i + 1]) * 0.25;
        prev = cur;
        this.tmpY[i] = Math.max(sm, this.groundC[i] + this.h[i] * 0.86);
      }
    }
    const liftLen = 0.95 * k;
    for (let i = 0; i < RINGS; i++) {
      const s = this.s[i];
      let y = this.tmpY[i];
      if (s < liftLen) {
        const wgt = 1 - smoothstep(0, liftLen, s);
        y += this.lift * wgt * wgt * (3 - 2 * wgt) * 1.0;
      }
      if (this.inWater) {
        // Float the body at the waterline while keeping the head and neck clearly above it.
        const headRise = 0.92 * k * (1 - smoothstep(0.12 * k, 1.45 * k, s));
        const gentleBob = Math.sin(this.time * 1.7 - s * 0.55) * 0.018 * k;
        const floatY = WATER_LEVEL - this.h[i] * 0.12 + headRise + gentleBob;
        y = Math.max(y, floatY);
      }
      // roll smoothing neighbours
      this.cy[i] = y;
    }

    // 6) frames
    for (let i = 0; i < RINGS; i++) {
      const im = Math.max(0, i - 1);
      const ip = Math.min(RINGS - 1, i + 1);
      let tx = this.cx[im] - this.cx[ip];
      let ty = this.cy[im] - this.cy[ip];
      let tz = this.cz[im] - this.cz[ip];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      // up = world up orthogonalised against T
      let ux = -ty * tx;
      let uy = 1 - ty * ty;
      let uz = -ty * tz;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      // right = T x U
      let rx = ty * uz - tz * uy;
      let ry = tz * ux - tx * uz;
      let rz = tx * uy - ty * ux;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl; ry /= rl; rz /= rl;
      // apply slope roll about T (smoothed over neighbours)
      const rollA = (this.roll[im] + this.roll[i] + this.roll[ip]) / 3 * 0.9;
      const c = Math.cos(rollA);
      const sn = Math.sin(rollA);
      const nrx = rx * c + ux * sn;
      const nry = ry * c + uy * sn;
      const nrz = rz * c + uz * sn;
      const nux = ux * c - rx * sn;
      const nuy = uy * c - ry * sn;
      const nuz = uz * c - rz * sn;
      this.tx[i] = tx; this.ty[i] = ty; this.tz[i] = tz;
      this.rx[i] = nrx; this.ry[i] = nry; this.rz[i] = nrz;
      this.ux[i] = nux; this.uy[i] = nuy; this.uz[i] = nuz;
    }

    this.tipX = this.cx[0] + this.tx[0] * 0.02 * k;
    this.tipY = this.cy[0] + this.ty[0] * 0.02 * k;
    this.tipZ = this.cz[0] + this.tz[0] * 0.02 * k;
  }

  /** Index of ring closest to arc-length s */
  ringIndexAt(s: number): number {
    let best = 0;
    let bd = 1e9;
    for (let i = 0; i < RINGS; i++) {
      const d = Math.abs(this.s[i] - s);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  get headX() { return this.cx[0]; }
  get headY() { return this.cy[0]; }
  get headZ() { return this.cz[0]; }
  /** forward world direction of head (unit) */
  get fwdX() { return this.tx[0]; }
  get fwdZ() { return this.tz[0]; }
}
