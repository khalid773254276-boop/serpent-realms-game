/**
 * Prey spawn/respawn regression tests.
 *
 * The bug these lock down: eaten prey were discarded (mesh detached, object dropped) while
 * `reset()` only cleared the respawn queue, so every "hunt -> quit to menu -> start again" cycle
 * permanently removed animals from the forest (measured 67 -> 62 over three cycles).
 *
 * These tests run headless in Node against the real `PreyManager`, so they catch the regression
 * without needing a browser. `PreyManager` only builds three.js objects (no DOM/WebGL), so a
 * synthetic `world` stub is enough.
 */
import assert from "node:assert/strict";
import { PREY_KINDS, type PreyKind } from "../src/game/preyKinds";

// PreyManager builds one small canvas for the "scent" marker texture. Stub the few 2D calls it
// uses so the real manager can run headless in Node. (No other DOM API is touched.)
const gradient = { addColorStop() {} };
const ctx2d = {
  createRadialGradient: () => gradient,
  createLinearGradient: () => gradient,
  fillRect() {},
  set fillStyle(_v: unknown) {},
  get fillStyle() {
    return "";
  },
};
const fakeCanvas = { width: 1, height: 1, getContext: () => ctx2d };
(globalThis as unknown as { document: unknown }).document = {
  createElement: () => fakeCanvas,
};

const passed = { n: 0 };
function test(name: string, fn: () => void) {
  try {
    fn();
    passed.n++;
    console.log("  ✓ " + name);
  } catch (e) {
    console.error("  ✗ " + name + "\n    " + (e as Error).message);
    process.exitCode = 1;
  }
}

/**
 * Minimal stand-in for World: flat dry ground above the water line. `treeNearish` must vary across
 * the map, because cover species (mice, skinks) only spawn near trunks while open-ground species
 * (rabbits, quail) only spawn away from them — a constant answer would starve one of the two.
 */
const world = {
  groundHeight: () => 1,
  treeNearish: (x: number, z: number) => Math.sin(x * 0.7 + z * 1.3) > 0,
  resolveTrees: () => false,
} as unknown as ConstructorParameters<typeof import("../src/game/prey").PreyManager>[0];

const kinds = Object.keys(PREY_KINDS) as PreyKind[];
const expectedTotal = kinds.reduce((n, k) => n + PREY_KINDS[k].count, 0);

async function main() {
  const { PreyManager } = await import("../src/game/prey");

  test("a fresh world has exactly the declared species counts", () => {
    const pm = new PreyManager(world);
    assert.equal(pm.list.length, expectedTotal, `expected ${expectedTotal} animals`);
    for (const k of kinds) {
      const n = pm.list.filter((p) => p.kind === k).length;
      assert.equal(n, PREY_KINDS[k].count, `${k}: expected ${PREY_KINDS[k].count}, got ${n}`);
    }
    assert.equal(pm.recycled, 0, "nothing should be in the recycle bin on boot");
  });

  test("every animal records a distinct home point", () => {
    const pm = new PreyManager(world);
    const seen = new Set<string>();
    for (const p of pm.list) {
      assert.ok(Number.isFinite(p.spawnX) && Number.isFinite(p.spawnZ), `${p.kind} has no home point`);
      const key = `${p.kind}:${p.spawnX.toFixed(6)}:${p.spawnZ.toFixed(6)}`;
      assert.ok(!seen.has(key), `duplicate home point for ${p.kind}`);
      seen.add(key);
    }
    assert.equal(seen.size, pm.list.length);
  });

  test("reset() restores every animal exactly to its designated spawn point", () => {
    const pm = new PreyManager(world);
    // scatter the whole population, as if the player had been driving them around
    for (const p of pm.list) {
      p.x += 37.5;
      p.z -= 21.25;
      p.state = "flee";
      p.speed = 4;
    }
    pm.reset();
    assert.equal(pm.list.length, expectedTotal);
    for (const p of pm.list) {
      assert.equal(p.x, p.spawnX, `${p.kind} x not restored`);
      assert.equal(p.z, p.spawnZ, `${p.kind} z not restored`);
      assert.equal(p.state, "graze", "restored animals should be calm, not fleeing");
      assert.equal(p.speed, 0);
      assert.equal(p.alive, true);
    }
  });

  test("swallowed prey are recycled, not lost (the original bug)", () => {
    const pm = new PreyManager(world);
    const target = pm.list[0];
    const kind = target.kind;
    const home = { x: target.spawnX, z: target.spawnZ };

    // swallow it exactly as the engine does, then let the animation finish
    target.swallow(new (target.swallowTo.constructor as new () => typeof target.swallowTo)());
    target.eatenT = 2;
    target.alive = false;
    pm.update(1 / 60, 0, 0, 0, 0, false, { x: 0, y: 0, z: 0 } as never);

    assert.equal(pm.list.length, expectedTotal - 1, "the eaten animal leaves the live list");
    assert.equal(pm.recycled, 1, "but must be kept for recycling");
    assert.equal(pm.recycledKind(kind), 1, "and it must remember its species");

    pm.reset();
    assert.equal(pm.list.length, expectedTotal, "population must be whole again after reset");
    assert.equal(pm.recycled, 0, "recycle bin must be emptied");
    const restored = pm.list.find((p) => p.kind === kind && p.spawnX === home.x && p.spawnZ === home.z);
    assert.ok(restored, `${kind} should return to its home point`);
    assert.equal(restored.alive, true);
    assert.equal(restored.mesh.scale.x, 1, "restored animal must not stay shrunk by the swallow animation");
  });

  test("repeated hunt/quit/restart cycles never shrink the population", () => {
    const pm = new PreyManager(world);
    const starting = pm.list.length;
    for (let cycle = 1; cycle <= 12; cycle++) {
      // eat a handful, exactly like short sessions
      for (let n = 0; n < 5; n++) {
        const p = pm.list.find((q) => q.state !== "eaten");
        if (!p) break;
        p.state = "eaten";
        p.eatenT = 2;
        p.alive = false;
        pm.update(1 / 60, 0, 0, 0, 0, false, { x: 0, y: 0, z: 0 } as never);
      }
      pm.reset();
      assert.equal(pm.list.length, starting, `population shrank on cycle ${cycle}`);
    }
    assert.equal(pm.list.length, starting);
    assert.equal(pm.recycled, 0);
  });

  test("species mix and habitat rules survive many resets", () => {
    const pm = new PreyManager(world);
    for (let cycle = 0; cycle < 8; cycle++) {
      // eat the first animal of every species
      for (const k of kinds) {
        const p = pm.list.find((q) => q.kind === k && q.state !== "eaten");
        if (!p) continue;
        p.alive = false;
        p.eatenT = 2;
        pm.update(1 / 60, 0, 0, 0, 0, false, { x: 0, y: 0, z: 0 } as never);
      }
      pm.reset();
      for (const k of kinds) {
        const n = pm.list.filter((p) => p.kind === k).length;
        assert.equal(n, PREY_KINDS[k].count, `${k} lost after cycle ${cycle}`);
      }
    }
  });

  test("reset() never exceeds the declared population", () => {
    const pm = new PreyManager(world);
    for (let i = 0; i < 30; i++) pm.reset();
    assert.equal(pm.list.length, expectedTotal, "reset must be idempotent, not additive");
    for (const k of kinds) {
      const n = pm.list.filter((p) => p.kind === k).length;
      assert.equal(n, PREY_KINDS[k].count, `${k} duplicated by repeated resets`);
    }
  });

  test("every restored animal stands on valid, dry ground", () => {
    const pm = new PreyManager(world);
    pm.reset();
    for (const p of pm.list) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z), "non-finite position");
      assert.equal(p.mesh.visible, true, "restored animal must be visible");
      assert.ok(Math.abs(p.y - 1) < 1e-6, `animal not snapped to the ground (y=${p.y})`);
    }
  });
}

main().then(() => {
  console.log(`\n${passed.n} prey spawn tests passed${process.exitCode ? " (WITH FAILURES)" : ""}`);
});
