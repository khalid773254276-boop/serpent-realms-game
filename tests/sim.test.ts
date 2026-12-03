// Run with: npx tsx tests/sim.test.ts
import assert from "node:assert/strict";
import { World, terrainHeight, WATER_LEVEL, PLAY_RADIUS } from "../src/game/world";
import { SnakeSim, RINGS, profileAt } from "../src/game/snakeSim";
import * as THREE from "three";
import { CameraRig } from "../src/game/cameraRig";

let passed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log("  ✓", name); }
  catch (e) { console.error("  ✗", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

const t0 = Date.now();
const world = new World(1);
console.log(`World generated in ${Date.now() - t0} ms: trees=${world.trees.length} rocks=${world.rocks.length} logs=${world.logs.length} bushes=${world.bushes.length} ferns=${world.ferns.length} grass=${world.grass.length}`);

test("terrain is deterministic & finite", () => {
  assert.equal(terrainHeight(10, 20), terrainHeight(10, 20));
  for (let i = 0; i < 500; i++) assert.ok(Number.isFinite(terrainHeight(i - 250, i * 0.3)));
});

test("terrain has relief and a pond below water level", () => {
  let mn = 1e9, mx = -1e9, wet = 0, n = 0;
  for (let x = -120; x <= 120; x += 4) for (let z = -120; z <= 120; z += 4) {
    const h = terrainHeight(x, z); mn = Math.min(mn, h); mx = Math.max(mx, h); n++; if (h < WATER_LEVEL) wet++;
  }
  console.log(`    relief ${mn.toFixed(1)}..${mx.toFixed(1)} m, water coverage ${(100 * wet / n).toFixed(1)}%`);
  assert.ok(mx - mn > 8);
  assert.ok(wet / n > 0.003 && wet / n < 0.3);
});

test("spawn area is dry and tree-free", () => {
  assert.ok(terrainHeight(0, 0) > WATER_LEVEL + 0.5);
  for (const t of world.trees) assert.ok(Math.hypot(t.x, t.z) > 13);
});

test("groundHeight >= terrainHeight, logs/rocks add bumps", () => {
  const rock = world.rocks[0];
  assert.ok(world.groundHeight(rock.x, rock.z) > terrainHeight(rock.x, rock.z));
  const log = world.logs[0];
  assert.ok(world.groundHeight(log.x, log.z) > terrainHeight(log.x, log.z));
});

test("tree trunk collision pushes points out", () => {
  const t = world.trees[0];
  const p = { x: t.x + 0.01, z: t.z };
  assert.ok(world.resolveTrees(p, 0.1));
  assert.ok(Math.hypot(p.x - t.x, p.z - t.z) >= t.r + 0.1 - 1e-6);
});

const sim = new SnakeSim(world, 0, 0, 0);

test("anatomy profile: tapered tail, neck narrower than head and body", () => {
  const o = { w: 0, h: 0 };
  const k = sim.k;
  profileAt(0, k, sim.length, o); assert.equal(o.w, 0);
  profileAt(0.215 * k, k, sim.length, o); const head = o.w;
  profileAt(0.5 * k, k, sim.length, o); const neck = o.w;
  profileAt(sim.length * 0.4, k, sim.length, o); const body = o.w;
  profileAt(sim.length, k, sim.length, o); const tail = o.w;
  console.log(`    half-widths head=${head.toFixed(3)} neck=${neck.toFixed(3)} body=${body.toFixed(3)} tail=${tail.toFixed(4)}`);
  assert.ok(neck < head && head < body && tail < 0.1 * body);
});

test("idle snake rests on ground (no ring below terrain)", () => {
  for (let f = 0; f < 30; f++) sim.update(0.016, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  for (let i = 0; i < RINGS; i++) {
    const g = world.groundHeight(sim.cx[i], sim.cz[i]);
    assert.ok(sim.cy[i] - sim.h[i] >= g - 0.03, `ring ${i} below ground by ${(g - (sim.cy[i] - sim.h[i])).toFixed(3)}`);
  }
});

test("moving: speed ramps up, body follows head path, spacing preserved", () => {
  let maxSpeed = 0;
  for (let f = 0; f < 400; f++) {
    sim.update(0.016, { dirX: 1, dirZ: 0.3, sprint: false, strike: false });
    maxSpeed = Math.max(maxSpeed, sim.speed);
  }
  console.log(`    top speed ${maxSpeed.toFixed(2)} m/s, head at (${sim.cx[0].toFixed(1)}, ${sim.cz[0].toFixed(1)})`);
  assert.ok(maxSpeed > 1.5 && maxSpeed < 3.5);
  // neighbouring rings roughly arc-length apart (no stretching/teleporting)
  for (let i = 1; i < RINGS; i++) {
    const d = Math.hypot(sim.cx[i] - sim.cx[i - 1], sim.cy[i] - sim.cy[i - 1], sim.cz[i] - sim.cz[i - 1]);
    assert.ok(d < 0.2, `ring gap ${i}: ${d}`);
  }
});

test("serpentine gait produces lateral undulation", () => {
  // measure lateral deviation of the body from its chord when moving straight
  const s2 = new SnakeSim(world, 0, 0, 0);
  for (let f = 0; f < 600; f++) s2.update(0.016, { dirX: 1, dirZ: 0, sprint: false, strike: false });
  let minZ = 1e9, maxZ = -1e9;
  for (let i = 0; i < RINGS; i++) { minZ = Math.min(minZ, s2.cz[i]); maxZ = Math.max(maxZ, s2.cz[i]); }
  console.log(`    lateral span of body ${(maxZ - minZ).toFixed(2)} m (length ${s2.length} m)`);
  assert.ok(maxZ - minZ > 0.15);
});

test("body never sinks under terrain while crossing hilly ground", () => {
  const s3 = new SnakeSim(world, 0, 0, 0.5);
  let worst = 0;
  for (let f = 0; f < 3000; f++) {
    const a = f * 0.004;
    s3.update(0.016, { dirX: Math.cos(a), dirZ: Math.sin(a * 1.3), sprint: f % 400 > 300, strike: f % 500 === 0 });
    for (let i = 0; i < RINGS; i++) {
      const g = world.groundHeight(s3.cx[i], s3.cz[i]);
      worst = Math.max(worst, g - (s3.cy[i] - s3.h[i]));
    }
  }
  console.log(`    worst penetration ${worst.toFixed(3)} m`);
  assert.ok(worst < 0.06);
});

test("head never ends up inside a tree trunk; stays in play area", () => {
  const s4 = new SnakeSim(world, 0, 0, 0);
  const tr = world.trees.reduce((b, t) => (Math.hypot(t.x, t.z) < Math.hypot(b.x, b.z) ? t : b));
  // aim straight at nearest tree
  let minClear = 1e9;
  for (let f = 0; f < 2500; f++) {
    const dx = tr.x - s4.hx, dz = tr.z - s4.hz;
    s4.update(0.016, { dirX: dx, dirZ: dz, sprint: true, strike: false });
    for (const t of world.trees) {
      const d = Math.hypot(t.x - s4.hx, t.z - s4.hz) - t.r;
      if (d < minClear && d > -5) minClear = d;
    }
  }
  console.log(`    min head-to-trunk clearance ${minClear.toFixed(3)} m`);
  assert.ok(minClear > -0.02);
  const s5 = new SnakeSim(world, 0, 0, 0);
  for (let f = 0; f < 6000; f++) s5.update(0.016, { dirX: 1, dirZ: 0, sprint: true, strike: false });
  assert.ok(Math.hypot(s5.gx, s5.gz) <= PLAY_RADIUS + 0.01);
});

test("strike extends the head forward then recovers; has cooldown", () => {
  const s6 = new SnakeSim(world, 0, 0, 0);
  for (let f = 0; f < 60; f++) s6.update(0.016, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  const x0 = s6.tipX;
  let maxExt = 0;
  for (let f = 0; f < 60; f++) { s6.update(0.016, { dirX: 0, dirZ: 0, sprint: false, strike: f === 0 }); maxExt = Math.max(maxExt, s6.tipX - x0); }
  console.log(`    strike reach ${maxExt.toFixed(2)} m`);
  assert.ok(maxExt > 0.6);
  assert.ok(Math.abs(s6.tipX - x0) < 0.3);
});

test("eating grows the snake", () => {
  const s7 = new SnakeSim(world, 0, 0, 0);
  const L0 = s7.length;
  s7.grow(0.3, 0.5);
  s7.update(0.016, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  assert.ok(s7.length > L0 && s7.bulges.length === 1);
});

test("camera: yaw stays locked while stationary despite residual speed", () => {
  const s = new SnakeSim(world, 0, 0, 0);
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.08, 600);
  const rig = new CameraRig(cam, world);
  rig.snap(s);
  // Simulate residual movement speed after releasing the joystick.
  s.speed = s.maxSpeed * 0.45;
  const yaw0 = rig.yaw;
  for (let i = 0; i < 180; i++) rig.update(1 / 60, s, 0, 0, 0, i / 60);
  assert.equal(rig.yaw, yaw0);
});

test("idle snake head does not drift after controls are released", () => {
  const s = new SnakeSim(world, 0, 0, 0.4);
  for (let i = 0; i < 180; i++) s.update(1 / 60, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  const x = s.hx, z = s.hz;
  for (let i = 0; i < 120; i++) s.update(1 / 60, { dirX: 0, dirZ: 0, sprint: false, strike: false });
  assert.ok(Math.hypot(s.hx - x, s.hz - z) < 1e-6, "idle head should remain stationary");
});

test("camera: stationary camera has no procedural shake or bob", () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.08, 600);
  const s = new SnakeSim(world, 0, 0, 0.2);
  const rig = new CameraRig(cam, world);
  rig.snap(s);
  for (let i = 0; i < 240; i++) {
    s.update(1 / 60, { dirX: 0, dirZ: 0, sprint: false, strike: false });
    rig.update(1 / 60, s, 0, 0, 0, i / 60);
  }
  const p = cam.position.clone();
  for (let i = 240; i < 360; i++) {
    s.update(1 / 60, { dirX: 0, dirZ: 0, sprint: false, strike: false });
    rig.update(1 / 60, s, 0, 0, 0, i / 60);
  }
  assert.ok(cam.position.distanceTo(p) < 1e-5, "camera should remain still when snake is idle");
});

test("camera: never below terrain, never inside a trunk, shrinks boom near obstacles", () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.08, 600);
  const s8 = new SnakeSim(world, 0, 0, 0);
  const rig = new CameraRig(cam, world);
  rig.snap(s8);
  let minClear = 1e9, minTrunk = 1e9, maxShrink = 0, frames = 0;
  for (let f = 0; f < 6000; f++) {
    const a = f * 0.0035;
    s8.update(0.016, { dirX: Math.cos(a * 2.1), dirZ: Math.sin(a * 1.7), sprint: f % 500 > 380, strike: false });
    rig.update(0.016, s8, f % 300 < 20 ? 6 : 0, 0, 1, f * 0.016);
    const p = cam.position;
    minClear = Math.min(minClear, p.y - world.groundHeight(p.x, p.z));
    for (const t of world.nearbyTrees(p.x, p.z, 3)) minTrunk = Math.min(minTrunk, Math.hypot(t.x - p.x, t.z - p.z) - t.r);
    maxShrink = Math.max(maxShrink, rig.collisionShrink);
    frames++;
  }
  console.log(`    ${frames} frames: min camera ground clearance ${minClear.toFixed(2)} m, min trunk distance ${minTrunk.toFixed(2)} m, max boom shrink ${maxShrink.toFixed(2)} m`);
  assert.ok(minClear > 0.3);
  assert.ok(minTrunk > 0.05);
  assert.ok(maxShrink > 0, "boom shrink should engage at least once in a forest");
});

console.log(`\n${passed} tests passed${process.exitCode ? " (WITH FAILURES)" : ""}`);
