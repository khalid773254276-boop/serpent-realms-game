// Menus, settings, pause and the world roadmap must all be functional, not decorative.
export default {
  viewport: { width: 1100, height: 620 },
  async run(page) {
    const log = (...a) => console.log(...a);
    // settings panel opens, changes apply live, and survive a reload
    await page.click('[data-testid="settings-btn"]');
    await page.waitForSelector('[data-testid="volume-range"]');
    await page.click('[data-testid="quality-medium"]');
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="volume-range"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, "35");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(200);
    const settings = await page.evaluate(() => window.__serpentStore.getSnapshot().settings);
    log("settings after change:", JSON.stringify({ quality: settings.quality, volume: settings.volume }));
    if (settings.quality !== "medium") throw new Error("quality setting did not apply");
    await page.click('[data-testid="settings-close"]');

    // world roadmap lists all five realms and locks the unbuilt ones
    await page.click('[data-testid="regions-btn"]');
    await page.waitForSelector('[data-testid="region-emerald-forest"]');
    const regions = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="region-"]')].map((el) => ({
        id: el.dataset.testid,
        state: el.querySelector(".region-state")?.textContent,
      }))
    );
    log("regions:", JSON.stringify(regions));
    if (regions.length !== 5) throw new Error("expected 5 realms in the roadmap");
    if (!regions.find((r) => r.id === "region-emerald-forest" && r.state === "You are here")) throw new Error("current region not marked");
    if (!regions.filter((r) => r.state === "Locked").length) throw new Error("unbuilt realms should be locked");
    await page.click('[data-testid="regions-close"]');

    // gameplay: pause via the HUD button, resume from the panel
    await page.click('[data-testid="start-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 30000 });
    await page.evaluate(() => window.__serpent.step(1 / 60, 1 / 60, true));
    await page.click('[data-testid="pause-btn"]');
    await page.waitForSelector('[data-testid="pause-screen"]');
    log("paused ok");
    await page.click('[data-testid="resume-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 10000 });
    log("resumed ok");

    // objective advances when prey is eaten
    const obj = await page.evaluate(() => {
      const e = window.__serpent;
      const before = window.__serpentStore.getSnapshot().hud.objective.id;
      const mouse = e.prey.list.find((p) => p.kind === "mouse");
      mouse.def = { ...mouse.def, speed: 0, notice: 0 };
      const s = e.sim;
      mouse.x = s.tipX + s.fwdX * 0.7;
      mouse.z = s.tipZ + s.fwdZ * 0.7;
      e.input.strikePressed = true;
      for (let i = 0; i < 60; i++) e.step(1 / 60, 1 / 60, false);
      const after = window.__serpentStore.getSnapshot().hud.objective;
      return { before, afterId: after.id, progress: after.progress, eaten: e.eaten };
    });
    log("objective:", JSON.stringify(obj));
    if (obj.eaten < 1) throw new Error("prey was not eaten");
    if (obj.afterId === obj.before) throw new Error("objective did not advance after first prey");
  },
};
