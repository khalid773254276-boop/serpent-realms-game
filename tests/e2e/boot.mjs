// Boot-sequence regression: the exact failure the player reported.
// Pressing BEGIN THE HUNT must always end in gameplay — never back at the main menu.
import { canvasShot } from "./lib.mjs";

export default {
  viewport: { width: 1024, height: 576 },
  async run(page) {
    // click the instant React paints the button, i.e. before any human could read it
    const clicked = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const iv = setInterval(() => {
            const b = document.querySelector('[data-testid="start-btn"]');
            if (!b) return;
            clearInterval(iv);
            const snap = window.__serpentStore.getSnapshot();
            b.click();
            resolve({ ready: snap.ready, phase: snap.phase });
          }, 8);
        })
    );
    console.log("clicked while store was", JSON.stringify(clicked));
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 60000 });
    const state = await page.evaluate(() => {
      const e = window.__serpent;
      const s = window.__serpentStore.getSnapshot();
      e.input.moveY = 1;
      for (let i = 0; i < 120; i++) e.step(1 / 60, 1 / 60, false);
      e.input.moveY = 0;
      return {
        phase: s.phase,
        ready: s.ready,
        travelled: e.sim.travelled,
        hasHud: !!document.querySelector('[data-testid="stick-zone"]'),
        menuVisible: !!document.querySelector('[data-testid="start-btn"]'),
        errors: s.error,
      };
    });
    console.log("after start:", JSON.stringify(state));
    if (state.phase !== "playing") throw new Error("did not enter gameplay");
    if (state.menuVisible) throw new Error("bounced back to the main menu");
    if (state.travelled <= 0.5) throw new Error("snake did not move");
    await canvasShot(page, "boot_ok", 1);
  },
};
