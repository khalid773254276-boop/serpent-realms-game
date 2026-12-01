import { waitMenu, canvasShot } from "./lib.mjs";
const stats = `const r = e.renderer.info.render; return JSON.stringify({ drawCalls: r.calls, tris: r.triangles })`;
export default {
  viewport: { width: 800, height: 450 },
  async run(page) {
    await waitMenu(page);
    await page.evaluate(() => { const e = window.__serpent; e.startGame(); e.input.moveY = 1; e.input.moveX = 0.25; for (let i = 0; i < 360; i++) e.step(1 / 60, 1 / 60, false); });
    await canvasShot(page, "play3", 1, 1 / 60);
    console.log("play render stats", await page.evaluate(`(() => { const e = window.__serpent; ${stats} })()`));
    // regression: the chunk containing the player must have visible instanced vegetation
    const near = await page.evaluate(() => {
      const e = window.__serpent; let n = 0;
      for (const en of e.forest.entries) if (en.visible !== false && en.mesh.visible && Math.hypot(en.mx - e.sim.hx, en.mz - e.sim.hz) < 24) n++;
      return n;
    });
    console.log("visible instanced meshes near player:", near);
    // overhead-ish look at the chase camera for a close-up of the body
    await canvasShot(page, "close", 1, 1 / 60, `e.rig.dist = 1.7; e.rig.pitch = 0.22; e.rig.lastLookInput = 0;`);
  },
};
