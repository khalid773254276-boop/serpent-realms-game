// Store / settings / objectives / quality unit tests. Run: npx tsx tests/state.test.ts
import assert from "node:assert/strict";
import { GameStore, DEFAULT_SAVE, normalizeSave, normalizeSettings, loadSave } from "../src/game/state";
import { Objectives, OBJECTIVE_DEFS } from "../src/game/objectives";
import { detectDevice, qualityFor, resolveTier } from "../src/game/quality";
import { REGIONS, World, PLAY_RADIUS } from "../src/game/world";

let passed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    passed++;
    console.log("  ✓", name);
  } catch (e) {
    console.error("  ✗", name, "\n   ", (e as Error).message);
    process.exitCode = 1;
  }
};

// minimal localStorage so the store's persistence path is exercised in Node
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage;

test("boot starts in boot phase, not ready, no error", () => {
  const s = new GameStore(DEFAULT_SAVE);
  const snap = s.getSnapshot();
  assert.equal(snap.phase, "boot");
  assert.equal(snap.ready, false);
  assert.equal(snap.error, null);
});

test("phase transitions follow the documented sequence and notify once each", () => {
  const s = new GameStore(DEFAULT_SAVE);
  const seen: string[] = [];
  s.subscribe(() => seen.push(s.getSnapshot().phase));
  s.setLoading(0.5, "Weaving scales", 4, 8);
  s.setReady();
  s.setPhase("menu");
  s.setPhase("playing");
  s.setPhase("paused");
  s.setPhase("paused"); // duplicate must not notify
  s.setPhase("playing");
  s.setPhase("dead");
  // setReady() also notifies once (phase is still "boot" at that moment)
  assert.deepEqual(seen, ["boot", "boot", "menu", "playing", "paused", "playing", "dead"]);
  assert.equal(s.getSnapshot().ready, true);
});

test("pending start is remembered before the world is ready", () => {
  const s = new GameStore(DEFAULT_SAVE);
  s.setPendingStart(true);
  assert.equal(s.getSnapshot().pendingStart, true);
  // finishing boot must NOT overwrite a queued start
  s.setReady();
  assert.equal(s.getSnapshot().pendingStart, true);
});

test("loading progress is clamped and labelled", () => {
  const s = new GameStore(DEFAULT_SAVE);
  s.setLoading(2, "Ready", 8, 8);
  assert.equal(s.getSnapshot().loading.progress, 1);
  s.setLoading(-1, "Start", 0, 8);
  assert.equal(s.getSnapshot().loading.progress, 0);
});

test("settings are normalised (bad input cannot poison the renderer)", () => {
  const n = normalizeSettings({ quality: "ultra" as never, sensitivity: 99, volume: -3, cameraMode: "nope" as never });
  assert.equal(n.quality, "auto");
  assert.equal(n.sensitivity, 2.5);
  assert.equal(n.volume, 0);
  assert.equal(n.cameraMode, "follow");
});

test("save data survives a round trip and rejects corrupt values", () => {
  const store = new GameStore({ ...DEFAULT_SAVE, settings: normalizeSettings({}) });
  store.setSave({ ...DEFAULT_SAVE, bestLength: 4.4, bestScore: 120, hunts: 2, settings: normalizeSettings({}) });
  const loaded = loadSave();
  assert.equal(loaded.bestLength, 4.4);
  assert.equal(loaded.bestScore, 120);
  assert.equal(loaded.hunts, 2);
  const bad = normalizeSave({ bestLength: NaN as never, bestScore: -50, hunts: Infinity as never });
  assert.equal(bad.bestLength, 0);
  assert.equal(bad.bestScore, 0);
  assert.equal(bad.hunts, 0);
});

test("objectives advance exactly once and expose progress", () => {
  const o = new Objectives();
  assert.equal(o.current.text, "Devour your first prey");
  o.onEat("mouse", 2.6, 0, 100);
  assert.equal(o.current.id, OBJECTIVE_DEFS[1].id);
  assert.equal(o.completedCount(), 1);
  // eating again must not re-complete the same objective
  o.onEat("mouse", 2.7, 0, 100);
  assert.equal(o.completedCount(), 1);
  assert.ok(o.current.progress >= 1);
});

test("objectives can run to completion without throwing", () => {
  const o = new Objectives();
  for (let i = 0; i < 40; i++) o.onEat(i % 3 === 0 ? "rabbit" : "mouse", 8, 0, 100);
  // the score objective is fed from the engine's score, which the eat hook does not own
  o.tick(400, 8);
  o.update(0, { length: 8 }, 40, 0);
  assert.ok(o.allDone, `all objectives should complete for a maxed snake (stopped at ${o.current.id})`);
});

test("quality tiers are ordered and respect device memory", () => {
  const weak = { memory: 2, cores: 4, mobile: true, coarsePointer: true, dpr: 2, screenPixels: 400000 };
  const strong = { memory: 8, cores: 8, mobile: true, coarsePointer: true, dpr: 3, screenPixels: 900000 };
  const desktop = { memory: 16, cores: 8, mobile: false, coarsePointer: false, dpr: 1, screenPixels: 2000000 };
  assert.equal(resolveTier(normalizeSettings({ quality: "auto" }), weak), "low");
  assert.equal(resolveTier(normalizeSettings({ quality: "auto" }), strong), "medium");
  assert.equal(resolveTier(normalizeSettings({ quality: "auto" }), desktop), "high");
  const lo = qualityFor("low", weak);
  const hi = qualityFor("high", desktop);
  assert.ok(lo.worldDensity < hi.worldDensity);
  assert.ok(lo.snakeRadial < hi.snakeRadial);
  assert.ok(lo.pixelRatioCap <= hi.pixelRatioCap);
  assert.ok(detectDevice().cores >= 1);
});

test("region architecture: five realms, distinct generators, one playable", () => {
  assert.equal(REGIONS.length, 5);
  const ids = new Set(REGIONS.map((r) => r.id));
  assert.equal(ids.size, 5);
  const forest = new World(0.15, 1337, REGIONS[0]);
  const mountain = new World(0.15, 1337, REGIONS[1]);
  // the same seed with a different region config must produce different terrain amplitude
  let fMax = -99, mMax = -99;
  for (let i = 0; i < 400; i++) {
    const x = (i * 37) % 200 - 100, z = (i * 71) % 200 - 100;
    fMax = Math.max(fMax, forest.terrainAt(x, z));
    mMax = Math.max(mMax, mountain.terrainAt(x, z));
  }
  assert.ok(mMax > fMax, `mountain relief (${mMax.toFixed(1)}) should exceed forest (${fMax.toFixed(1)})`);
  // region generation must still respect the play radius for props
  for (const t of forest.trees) assert.ok(Math.hypot(t.x, t.z) < PLAY_RADIUS + 20);
});

test("resetProgress keeps settings and clears progression", () => {
  const s = new GameStore(DEFAULT_SAVE);
  s.setSettings(normalizeSettings({ quality: "high", volume: 0.2 }));
  s.setSave({ ...s.getSnapshot().save, bestLength: 9, bestScore: 9, hunts: 9 });
  s.resetProgress();
  const snap = s.getSnapshot();
  assert.equal(snap.save.bestLength, 0);
  assert.equal(snap.save.hunts, 0);
  assert.equal(snap.settings.quality, "high");
  assert.equal(snap.settings.volume, 0.2);
});

console.log(`\n${passed} store/quality/objective tests passed${process.exitCode ? " (WITH FAILURES)" : ""}`);
