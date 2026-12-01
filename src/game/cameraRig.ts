// Dynamic third-person camera.
//
// Behaviours
//  * follow     – auto-trails behind the snake, the default hunt camera
//  * orbit      – never auto-rotates, the player owns the yaw (great on desktop)
//  * cinematic  – slow drift + wider framing, used on menus and for screenshots
// Smoothing, strike punch, speed FOV, terrain and trunk collision are shared by all three.
// The boom is aspect-aware so portrait phones still frame the whole head + neck.
import * as THREE from "three";
import { World } from "./world";
import { SnakeSim } from "./snakeSim";
import { clamp, lerp } from "./noise";
import type { Settings } from "./state";

export type CameraMode = "steady" | "orbit" | "cinematic";

export class CameraRig {
  yaw = 0;
  pitch = 0.34;
  dist = 4.2;
  mode: CameraMode = "follow";
  lookActive = false;
  collisionShrink = 0;
  groundClearance = 0;
  /** render aspect (w/h); portrait < 1 */
  aspect = 16 / 9;
  sensitivity = 1;
  invertY = false;

  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private target = new THREE.Vector3();
  private fov = 60;
  private lastLookInput = 99;
  private shake = 0;
  private tmp = new THREE.Vector3();
  private desired = new THREE.Vector3();
  private cineT = 0;
  private userDistBias = 0;

  constructor(private camera: THREE.PerspectiveCamera, private world: World, settings?: Settings) {
    this.camera.aspect = this.aspect;
    if (settings) this.applySettings(settings);
  }

  applySettings(s: Settings) {
    this.mode = s.cameraMode;
    this.sensitivity = s.sensitivity;
    this.invertY = s.invertY;
  }

  setAspect(a: number) {
    this.aspect = a;
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }

  snap(sim: SnakeSim) {
    this.yaw = Math.atan2(sim.fwdZ, sim.fwdX);
    this.pitch = 0.34;
    this.updateTarget(sim);
    this.dist = this.baseDist(sim);
    this.place(sim, 0.016, true, 0, 0);
  }

  /** Keep the orbit state coherent when an external controller moved the camera (menu shot). */
  syncFromCamera(pos: THREE.Vector3, look: THREE.Vector3) {
    this.pos.copy(pos);
    this.look.copy(look);
    const dx = pos.x - look.x;
    const dz = pos.z - look.z;
    const dy = pos.y - look.y;
    const horiz = Math.hypot(dx, dz);
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.atan2(dy, Math.max(0.001, horiz));
  }

  private baseDist(sim: SnakeSim) {
    const k = sim.k;
    // portrait phones need a longer boom to keep the head and neck in frame
    const aspectBias = this.aspect < 1 ? lerp(1.32, 1, clamp((this.aspect - 0.5) / 0.5, 0, 1)) : 1;
    const modeBias = this.mode === "cinematic" ? 1.35 : 1;
    return (2.35 + 0.95 * k) * aspectBias * modeBias + this.userDistBias;
  }

  updateTarget(sim: SnakeSim) {
    const i = Math.min(46, sim.s.length - 1);
    const hx = sim.cx[0];
    const hy = sim.cy[0];
    const hz = sim.cz[0];
    this.target.set(hx, hy + 0.28 * sim.k, hz);
  }

  strikePunch() {
    if (this.mode === "cinematic") this.shake = Math.min(1, this.shake + 0.15);
  }

  /** Recenter control: swing the boom back behind the head. */
  recenter(sim?: SnakeSim, instant = false) {
    if (!sim) return;
    const want = Math.atan2(sim.fwdZ, sim.fwdX);
    let d = want - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += instant ? d : d * 0.55;
    this.pitch = lerp(this.pitch, 0.36, instant ? 1 : 0.5);
    if (instant) this.lastLookInput = 99;
  }

  /** Pinch / wheel zoom, clamped so the snake always stays visible. */
  zoom(delta: number) {
    this.userDistBias = clamp(this.userDistBias - delta, -1.2, 4.5);
  }

  resetZoom() {
    this.userDistBias = 0;
  }

  update(dt: number, sim: SnakeSim, lookDX: number, lookDY: number, moveForward: number, time: number) {
    this.updateTarget(sim);
    const k = sim.k;
    const sign = this.invertY ? -1 : 1;
    if (lookDX !== 0 || lookDY !== 0) {
      this.yaw += lookDX * 0.0068;
      this.pitch = clamp(this.pitch + lookDY * 0.0052 * sign, -0.12, 1.25);
      this.lastLookInput = 0;
      this.lookActive = true;
    } else {
      this.lastLookInput += dt;
      if (this.lastLookInput > 0.6) this.lookActive = false;
    }

    const speedN = clamp(sim.speed / sim.maxSpeed, 0, 2);
    if (this.mode === "steady" && this.lastLookInput > 1.25 && speedN > 0.12) {
      const heading = Math.atan2(sim.fwdZ, sim.fwdX);
      let d = heading - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const rate = (0.85 + 1.5 * clamp(moveForward, 0, 1)) * clamp(speedN, 0.3, 1.25);
      this.yaw += d * (1 - Math.exp(-rate * dt));
    }
    if (this.mode === "cinematic") {
      this.cineT += dt;
      this.yaw += dt * 0.12;
      // slow vertical breathing keeps the shot alive
      this.pitch = 0.3 + Math.sin(this.cineT * 0.24) * 0.08;
    }
    if (this.lastLookInput > 1.6 && this.mode === "orbit") {
      const slope = clamp(sim.grade, -0.8, 0.8);
      const wantPitch = 0.38 + slope * 0.32 + (speedN < 0.1 ? 0.05 : 0);
      // dynamic headroom: when the snake is long the camera lifts a little
      const wantPitchAdj = lerp(wantPitch, wantPitch + 0.1, clamp((k - 1) / 1.4, 0, 1));
      this.pitch += (wantPitchAdj - this.pitch) * (1 - Math.exp(-0.9 * dt));
    }

    const wantDist = this.baseDist(sim) * (this.mode === "cinematic" ? 1 + 0.13 * clamp(speedN - 0.8, 0, 1) : 1);
    this.dist += (wantDist - this.dist) * (1 - Math.exp(-2.4 * dt));

    const wantFov = this.mode === "cinematic" ? 60 + clamp(speedN - 0.8, 0, 1.2) * 9 : 60;
    this.fov += (wantFov - this.fov) * (1 - Math.exp(-5 * dt));
    this.shake *= Math.exp(-6 * dt);

    this.place(sim, dt, false, time, speedN);
  }

  private place(_sim: SnakeSim, dt: number, instant: boolean, time: number, speedN: number) {
    const world = this.world;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = this.tmp.set(-Math.cos(this.yaw) * cp, sp, -Math.sin(this.yaw) * cp);
    let allowed = this.dist;
    const steps = 14;
    const t = this.target;
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * this.dist;
      const px = t.x + dir.x * d, py = t.y + dir.y * d, pz = t.z + dir.z * d;
      const g = world.groundHeight(px, pz);
      if (py < g + 0.3 || world.sphereHitsTree(px, py, pz, 0.28)) {
        allowed = Math.max(0.85, ((i - 1) / steps) * this.dist);
        break;
      }
    }
    this.collisionShrink = this.dist - allowed;
    const desired = this.desired.set(t.x + dir.x * allowed, t.y + dir.y * allowed, t.z + dir.z * allowed);
    const gHere = world.groundHeight(desired.x, desired.z);
    if (desired.y < gHere + 0.42) desired.y = gHere + 0.42;
    this.groundClearance = desired.y - gHere;

    if (instant) this.pos.copy(desired);
    else {
      const toNow = this.pos.distanceTo(t);
      const toDesired = desired.distanceTo(t);
      const k = toDesired < toNow ? 1 - Math.exp(-22 * dt) : 1 - Math.exp(-7.5 * dt);
      this.pos.lerp(desired, k);
      const g2 = world.groundHeight(this.pos.x, this.pos.z);
      if (this.pos.y < g2 + 0.38) this.pos.y = g2 + 0.38;
    }
    const pp = { x: this.pos.x, z: this.pos.z };
    if (this.pos.y < 20 && world.resolveTrees(pp, 0.36)) {
      this.pos.x = pp.x;
      this.pos.z = pp.z;
    }
    this.look.lerp(t, instant ? 1 : 1 - Math.exp(-13 * dt));

    const stable = this.mode !== "cinematic";
    const bob = stable ? 0 : Math.sin(time * 6.2) * 0.012 * clamp(speedN, 0, 1.4);
    const sh = stable ? 0 : this.shake * 0.05 + (speedN > 1.25 ? 0.004 : 0);
    this.camera.position.set(
      this.pos.x + (Math.random() - 0.5) * sh,
      this.pos.y + bob + (Math.random() - 0.5) * sh,
      this.pos.z + (Math.random() - 0.5) * sh
    );
    this.camera.lookAt(this.look);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  get forwardYaw() {
    return this.yaw;
  }

  dispose() {
    /* no GPU resources owned */
  }
}
