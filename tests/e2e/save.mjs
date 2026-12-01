// Progression integrity: a hunted kill must bank score/length/hunts/objectives on death and
// survive a full page reload. This is the player's only persistent state, so it is regression-tested.
export default {
  viewport: { width: 900, height: 520 },
  async run(page) {
    await page.click('[data-testid="start-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 30000 });

    const hunted = await page.evaluate(() => {
      const e = window.__serpent, s = e.sim;
      // force one genuine kill through the real strike path
      const p = e.prey.list.find((q) => q.kind === "mouse");
      p.def = { ...p.def, speed: 0, notice: 0 };
      p.x = s.tipX + s.fwdX * 0.5;
      p.z = s.tipZ + s.fwdZ * 0.5;
      e.input.strikePressed = true;
      for (let i = 0; i < 40; i++) e.step(1 / 60, 1 / 60, false);
      return { score: e.score, eaten: e.eaten, length: +e.sim.length.toFixed(3) };
    });
    console.log("hunted:", JSON.stringify(hunted));
    if (hunted.eaten !== 1 || hunted.score <= 0) throw new Error("kill did not award score");

    const banked = await page.evaluate(() => {
      const e = window.__serpent, S = () => window.__serpentStore.getSnapshot();
      e.prey.list.forEach((q) => { q.x = 1e4; q.z = 1e4; });
      for (let i = 0; i < 900; i++) {
        e.health = Math.min(e.health, 0.25); // cap, don't overwrite the starvation drain
        e.hunger = 0;
        e.step(1 / 60, 1 / 60, false);
        if (S().phase === "dead") break;
      }
      if (S().phase !== "dead") throw new Error("snake never died");
      return S().save;
    });
    console.log("banked:", JSON.stringify({ bestScore: banked.bestScore, bestLength: +banked.bestLength.toFixed(2), totalEaten: banked.totalEaten, hunts: banked.hunts, objectives: banked.objectivesCompleted }));
    if (banked.bestScore !== hunted.score) throw new Error(`bestScore ${banked.bestScore} != earned ${hunted.score}`);
    if (banked.hunts !== 1) throw new Error("hunt count not banked");
    if (banked.totalEaten !== 1) throw new Error("totalEaten not banked");

    // the death screen must be the real one, and restart must reset the run but keep the save
    if (!(await page.$('[data-testid="death-screen"]'))) throw new Error("death screen missing");
    await page.click('[data-testid="restart-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 20000 });
    const fresh = await page.evaluate(() => ({ len: window.__serpent.sim.length, eaten: window.__serpent.eaten, best: window.__serpentStore.getSnapshot().save.bestScore }));
    console.log("restarted:", JSON.stringify(fresh));
    if (fresh.eaten !== 0) throw new Error("restart did not reset the run");
    if (fresh.best !== hunted.score) throw new Error("restart wiped the banked best score");

    await page.reload();
    await page.waitForFunction(() => window.__serpentStore?.getSnapshot().ready, null, { timeout: 120000 });
    const after = await page.evaluate(() => window.__serpentStore.getSnapshot());
    console.log("after reload:", JSON.stringify({ phase: after.phase, bestScore: after.save.bestScore, hunts: after.save.hunts, totalEaten: after.save.totalEaten }));
    if (after.phase !== "menu") throw new Error("reload should land on the main menu");
    if (after.save.bestScore !== hunted.score) throw new Error("bestScore lost on reload");
    if (after.save.hunts !== 1 || after.save.totalEaten !== 1) throw new Error("lifetime stats lost on reload");
  },
};
