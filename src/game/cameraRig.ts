// Stable third-person camera: forward-facing follow with independent manual orbit.
import * as THREE from "three";
import { World } from "./world";
import { SnakeSim } from "./snakeSim";
import { clamp } from "./noise";

export class CameraRig {
  yaw = 0;
  pitch = 0.3;
  dist = 3.8;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private target = new THREE.Vector3();
  private targetGoal = new THREE.Vector3();
  private fov = 60;
  private manualLookTimer = 0;
  private tmp = new THREE.Vector3();
  private desired = new THREE.Vector3();
  collisionShrink = 0;
  groundClearance = 0;

  constructor(private camera: THREE.PerspectiveCamera, private world: World) {}

  snap(sim: SnakeSim) {
    this.yaw = sim.heading;
    this.updateTarget(sim);
    this.target.copy(this.targetGoal);
    this.dist = 3.8;
    this.place(0.016, true);
  }

  private updateTarget(sim: SnakeSim) {
    // Anchor to the guide path, not the laterally oscillating head mesh/rings.
    // Aim slightly ahead of the snout so the camera looks in the snake's travel direction.
    const lead = 0.85 * sim.k;
    const x = sim.gx + Math.cos(sim.heading) * lead;
    const z = sim.gz + Math.sin(sim.heading) * lead;
    const ground = this.world.groundHeight(x, z);
    const headHeight = Math.max(0.2, sim.h[0] * 0.86 + sim.lift);
    this.targetGoal.set(x, ground + headHeight + 0.22 * sim.k, z);
  }

  strikePunch() {
    // No camera impulse: impacts never shake the view.
  }

  update(dt: number, sim: SnakeSim, lookDX: number, lookDY: number, _moveForward: number, _time: number) {
    this.updateTarget(sim);

    // Critically damped-style exponential smoothing, independent of snake gait.
    this.target.lerp(this.targetGoal, 1 - Math.exp(-6.5 * dt));

    // Manual drag temporarily overrides automatic facing; releasing returns to forward follow.
    const hasLookInput = Math.abs(lookDX) >= 0.75 || Math.abs(lookDY) >= 0.75;
    if (hasLookInput) {
      if (Math.abs(lookDX) >= 0.75) this.yaw += lookDX * 0.0062;
      if (Math.abs(lookDY) >= 0.75) this.pitch = clamp(this.pitch + lookDY * 0.0048, -0.05, 1.2);
      this.manualLookTimer = 0;
    } else {
      this.manualLookTimer += dt;
    }

    // Follow the snake's heading continuously, whether moving or turning in place.
    if (this.manualLookTimer > 0.7) {
      let delta = sim.heading - this.yaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      this.yaw += delta * (1 - Math.exp(-3.8 * dt));
    }

    // Fixed camera distance and FOV eliminate zoom pumping and gait-related framing changes.
    const wantedDistance = 3.8 + 0.12 * clamp(sim.k - 1, 0, 2);
    this.dist += (wantedDistance - this.dist) * (1 - Math.exp(-1.2 * dt));
    this.fov = 60;
    this.place(dt, false);
  }

  private place(dt: number, instant: boolean) {
    const world = this.world;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = this.tmp.set(-Math.cos(this.yaw) * cp, sp, -Math.sin(this.yaw) * cp);
    let allowed = this.dist;
    const steps = 20;
    const t = this.target;

    // Collision checks may shorten the boom, but never add camera shake.
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * this.dist;
      const x = t.x + dir.x * d;
      const y = t.y + dir.y * d;
      const z = t.z + dir.z * d;
      if (y < world.groundHeight(x, z) + 0.38 || world.sphereHitsTree(x, y, z, 0.3)) {
        allowed = Math.max(1.15, ((i - 1) / steps) * this.dist);
        break;
      }
    }
    this.collisionShrink = this.dist - allowed;

    this.desired.set(t.x + dir.x * allowed, t.y + dir.y * allowed, t.z + dir.z * allowed);
    const ground = world.groundHeight(this.desired.x, this.desired.z);
    if (this.desired.y < ground + 0.55) this.desired.y = ground + 0.55;
    this.groundClearance = this.desired.y - ground;

    if (instant) {
      this.pos.copy(this.desired);
      this.look.copy(t);
    } else {
      // Smooth follow with identical damping on all axes; no per-frame random offsets.
      this.pos.lerp(this.desired, 1 - Math.exp(-5.0 * dt));
      const cameraGround = world.groundHeight(this.pos.x, this.pos.z);
      if (this.pos.y < cameraGround + 0.5) this.pos.y = cameraGround + 0.5;
      this.look.lerp(t, 1 - Math.exp(-7.0 * dt));
    }

    const p = { x: this.pos.x, z: this.pos.z };
    if (this.pos.y < 20 && world.resolveTrees(p, 0.4)) {
      this.pos.x = p.x;
      this.pos.z = p.z;
    }

    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  get forwardYaw() { return this.yaw; }
}
