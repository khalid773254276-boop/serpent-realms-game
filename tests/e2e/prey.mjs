// Regression: the forest must never be emptied by hunting.
//
// Original bug: eaten prey were discarded, so each "hunt a few -> quit to the main menu -> start
// again" cycle permanently removed animals (measured 67 -> 62 over three cycles). This drives the
// real engine through that exact flow and asserts the population and species mix are restored,
// and that every animal is back on its designated spawn point.
export default {
  viewport: { width: 900, height: 520 },
  async run(page) {
    await page.click('[data-testid="start-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 30000 });

    const snapshot = () =>
      page.evaluate(() => {
        const pm = window.__serpent.prey;
        const species = {};
        for (const p of pm.list) species[p.kind] = (species[p.kind] ?? 0) + 1;
        return {
          live: pm.list.length,
          recycled: pm.recycled,
          species,
          homes: pm.list.map((p) => [p.kind, p.spawnX, p.spawnZ]),
        };
      });

    const baseline = await snapshot();
    console.log("baseline:", JSON.stringify({ live: baseline.live, species: baseline.species }));
    if (baseline.live !== 67) throw new Error(`expected 67 animals at start, got ${baseline.live}`);

    for (let cycle = 1; cycle <= 5; cycle++) {
      const killed = await page.evaluate(() => {
        const e = window.__serpent;
        let n = 0;
        for (let k = 0; k < 4; k++) {
          const s = e.sim;
          const p = e.prey.list.find((q) => q.state !== "eaten");
          if (!p) break;
          p.x = s.tipX + s.fwdX * 0.5;
          p.z = s.tipZ + s.fwdZ * 0.5;
          e.input.strikePressed = true;
          for (let i = 0; i < 20; i++) e.step(1 / 60, 1 / 60, false);
          n++;
        }
        return n;
      });
      if (killed === 0) throw new Error(`cycle ${cycle}: no prey available to hunt`);

      // quit to the main menu mid-hunt, then start a fresh run (both paths call resetRun)
      await page.evaluate(() => window.__serpent.returnToMenu());
      await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "menu", null, { timeout: 15000 });
      await page.click('[data-testid="start-btn"]');
      await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 30000 });

      const after = await snapshot();
      // measured at the instant of reset, before any AI can wander
      const drift = await page.evaluate(() =>
        Math.max(...window.__serpent.prey.list.map((p) => Math.hypot(p.x - p.spawnX, p.z - p.spawnZ)))
      );
      console.log(`cycle ${cycle}: killed ${killed} -> live ${after.live}, recycled ${after.recycled}, drift ${drift}`);
      if (after.live !== baseline.live) throw new Error(`cycle ${cycle}: population ${after.live} != ${baseline.live}`);
      if (after.recycled !== 0) throw new Error(`cycle ${cycle}: recycle bin not drained (${after.recycled})`);
      if (drift > 1e-6) throw new Error(`cycle ${cycle}: animals not returned home (drift ${drift})`);
      for (const [kind, n] of Object.entries(baseline.species)) {
        if (after.species[kind] !== n) throw new Error(`cycle ${cycle}: ${kind} ${after.species[kind]} != ${n}`);
      }
    }

    // the forest must still be fully populated after a long session, not slowly drained
    const final = await snapshot();
    console.log("final:", JSON.stringify({ live: final.live, species: final.species }));
    if (final.live !== 67) throw new Error("population drained after 5 cycles");
  },
};
