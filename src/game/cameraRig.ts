// Smooth third-person camera: automatic forward-facing follow with manual touch orbit.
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
    this.yaw = Math.atan2(sim.fwdZ, sim.fwdX);
    this.updateTarget(sim);
    this.target.copy(this.targetGoal);
    this.dist = 3.8;
    this.place(0.016, true);
  }

  private updateTarget(sim: SnakeSim) {
    // Follow a stable point between the head and neck; smooth it separately from camera position.
    const i = Math.min(40, sim.s.length - 1);
    const hx = sim.cx[0] * 0.72 + sim.cx[i] * 0.28;
    const hz = sim.cz[0] * 0.72 + sim.cz[i] * 0.28;
    const ground = this.world.groundHeight(hx, hz);
    this.targetGoal.set(hx, ground + sim.h[0] * 0.86 + sim.lift + 0.35 * sim.k, hz);
  }

  strikePunch() {
    // Intentionally no camera impulse: impacts must not shake the view.
  }

  update(dt: number, sim: SnakeSim, lookDX: number, lookDY: number, _moveForward: number, _time: number) {
    this.updateTarget(sim);

    // Smooth target tracking removes frame-to-frame head/terrain jitter.
    this.target.lerp(this.targetGoal, 1 - Math.exp(-8 * dt));

    // Touch/mouse drag temporarily owns the camera. It remains fully manual while dragging.
    const hasLookInput = Math.abs(lookDX) >= 0.75 || Math.abs(lookDY) >= 0.75;
    if (hasLookInput) {
      if (Math.abs(lookDX) >= 0.75) this.yaw += lookDX * 0.0062;
      if (Math.abs(lookDY) >= 0.75) this.pitch = clamp(this.pitch + lookDY * 0.0048, -0.05, 1.2);
      this.manualLookTimer = 0;
    } else {
      this.manualLookTimer += dt;
    }

    // Always face the snake's actual heading after the user releases manual camera control.
    // This works while moving, turning, or briefly coasting—not only while pushing forward.
    if (this.manualLookTimer > 0.85) {
      const heading = Math.atan2(sim.fwdZ, sim.fwdX);
      let delta = heading - this.yaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const followRate = 3.2;
      this.yaw += delta * (1 - Math.exp(-followRate * dt));
    }

    // Keep framing stable: only slow, deterministic distance adjustment for body growth.
    const wantedDistance = 3.45 + 0.32 * clamp(sim.k, 0, 2);
    this.dist += (wantedDistance - this.dist) * (1 - Math.exp(-1.5 * dt));

    // Fixed FOV prevents acceleration/strike zoom pulses that can look like camera shake.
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

    // Keep the camera boom outside terrain and tree trunks.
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
      // Same damping on every axis avoids abrupt camera snaps during normal following.
      this.pos.lerp(this.desired, 1 - Math.exp(-5.5 * dt));
      const cameraGround = world.groundHeight(this.pos.x, this.pos.z);
      if (this.pos.y < cameraGround + 0.5) this.pos.y = cameraGround + 0.5;
      this.look.lerp(t, 1 - Math.exp(-9 * dt));
    }

    // Final obstacle correction; normal follow remains smoothly damped.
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
