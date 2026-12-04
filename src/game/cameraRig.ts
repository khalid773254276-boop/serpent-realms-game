// Dynamic third-person camera: orbit + auto-follow, speed FOV, terrain & trunk collision, strike punch, shake.
import * as THREE from "three";
import { World } from "./world";
import { SnakeSim } from "./snakeSim";
import { clamp } from "./noise";

export class CameraRig {
  yaw = 0; // direction camera looks toward (angle in xz plane)
  pitch = 0.3;
  dist = 4.2;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private target = new THREE.Vector3();
  private fov = 62;
  private idleTime = 0;
  private lastLookInput = 99;
  private shake = 0;
  private tmp = new THREE.Vector3();
  collisionShrink = 0; // diagnostic: how much the camera was pulled in (m)
  groundClearance = 0; // diagnostic

  constructor(private camera: THREE.PerspectiveCamera, private world: World) {}

  snap(sim: SnakeSim) {
    this.yaw = Math.atan2(sim.fwdZ, sim.fwdX);
    this.updateTarget(sim);
    this.dist = 3.4;
    this.place(sim, 1, 0.016, true);
  }

  private updateTarget(sim: SnakeSim) {
    // aim between head and the first third of the body so the whole front half is framed
    const i = Math.min(40, sim.s.length - 1);
    const hx = sim.cx[0] * 0.65 + sim.cx[i] * 0.35;
    const hy = sim.cy[0] * 0.65 + sim.cy[i] * 0.35;
    const hz = sim.cz[0] * 0.65 + sim.cz[i] * 0.35;
    this.target.set(hx, hy + 0.35 * sim.k, hz);
  }

  strikePunch() { this.shake = Math.min(1, this.shake + 0.5); }

  update(dt: number, sim: SnakeSim, lookDX: number, lookDY: number, moveForward: number, time: number) {
    this.updateTarget(sim);
    const k = sim.k;
    // Ignore sub-pixel touch noise; only deliberate drag input may orbit the camera.
    const hasLookInput = Math.abs(lookDX) >= 0.75 || Math.abs(lookDY) >= 0.75;
    if (hasLookInput) {
      if (Math.abs(lookDX) >= 0.75) this.yaw += lookDX * 0.0062;
      if (Math.abs(lookDY) >= 0.75) this.pitch = clamp(this.pitch + lookDY * 0.0048, -0.05, 1.2);
      this.lastLookInput = 0;
    } else this.lastLookInput += dt;

    // Auto-follow is allowed only while the player is actively steering forward.
    // Residual physics speed while braking/idle must never rotate the camera.
    const speedN = clamp(sim.speed / sim.maxSpeed, 0, 2);
    const activelyDrivingForward = moveForward > 0.08 && speedN > 0.15;
    if (this.lastLookInput > 1.2 && activelyDrivingForward) {
      const heading = Math.atan2(sim.fwdZ, sim.fwdX);
      let d = heading - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const rate = (0.9 + 1.4 * clamp(moveForward, 0, 1)) * clamp(speedN, 0.3, 1.2);
      this.yaw += d * (1 - Math.exp(-rate * dt));
    }
    if (this.lastLookInput > 2.0) {
      const slope = clamp(sim.grade, -0.8, 0.8);
      const wantPitch = 0.36 + slope * 0.35 + (speedN < 0.1 ? 0.06 : 0);
      this.pitch += (wantPitch - this.pitch) * (1 - Math.exp(-0.8 * dt));
    }

    // distance grows with body length and speed
    const wantDist = (2.5 + 1.0 * k) * (1 + 0.14 * clamp(speedN - 0.8, 0, 1));
    this.dist += (wantDist - this.dist) * (1 - Math.exp(-2.2 * dt));
    this.idleTime = speedN < 0.1 ? this.idleTime + dt : 0;

    // FOV: wider when sprinting + strike punch
    const wantFov = 60 + clamp(speedN - 0.8, 0, 1.2) * 9 + (sim.strikeT >= 0 && sim.strikeT < 0.6 ? 5 : 0);
    this.fov += (wantFov - this.fov) * (1 - Math.exp(-5 * dt));
    this.shake *= Math.exp(-6 * dt);

    this.place(sim, 1, dt, false, time, speedN);
  }

  private place(_sim: SnakeSim, _s: number, dt: number, instant: boolean, time = 0, speedN = 0) {
    const world = this.world;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // direction from target to camera
    const dir = this.tmp.set(-Math.cos(this.yaw) * cp, sp, -Math.sin(this.yaw) * cp);
    let allowed = this.dist;
    const steps = 16;
    const t = this.target;
    // march along the boom; stop before terrain or trunks
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * this.dist;
      const px = t.x + dir.x * d, py = t.y + dir.y * d, pz = t.z + dir.z * d;
      const g = world.groundHeight(px, pz);
      if (py < g + 0.32 || world.sphereHitsTree(px, py, pz, 0.3)) {
        allowed = Math.max(0.9, ((i - 1) / steps) * this.dist);
        break;
      }
    }
    this.collisionShrink = this.dist - allowed;
    const desired = new THREE.Vector3(t.x + dir.x * allowed, t.y + dir.y * allowed, t.z + dir.z * allowed);
    // never below ground (lift camera if boom was shortened into a slope)
    const gHere = world.groundHeight(desired.x, desired.z);
    if (desired.y < gHere + 0.45) desired.y = gHere + 0.45;
    this.groundClearance = desired.y - gHere;

    if (instant) this.pos.copy(desired);
    else {
      // pulling in is immediate (no clipping), easing out is smooth
      const toNow = this.pos.distanceTo(t);
      const toDesired = desired.distanceTo(t);
      const k = toDesired < toNow ? 1 - Math.exp(-20 * dt) : 1 - Math.exp(-7 * dt);
      this.pos.lerp(desired, k);
      const g2 = world.groundHeight(this.pos.x, this.pos.z);
      if (this.pos.y < g2 + 0.4) this.pos.y = g2 + 0.4;
    }
    // final guarantee: the smoothed camera must never sit inside a trunk
    const pp = { x: this.pos.x, z: this.pos.z };
    if (this.pos.y < 20 && world.resolveTrees(pp, 0.4)) { this.pos.x = pp.x; this.pos.z = pp.z; }
    this.look.lerp(t, instant ? 1 : 1 - Math.exp(-12 * dt));

    const bob = Math.sin(time * 6.5) * 0.015 * clamp(speedN, 0, 1.5);
    const sh = this.shake * 0.06 + (speedN > 1.2 ? 0.006 : 0);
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

  get forwardYaw() { return this.yaw; }
}
