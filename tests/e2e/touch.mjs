import { waitMenu, canvasShot } from "./lib.mjs";
export default {
  touch: true,
  viewport: { width: 844, height: 390 },
  ua: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
  async run(page) {
    await waitMenu(page);
    const q = await page.evaluate(() => window.__serpent.quality);
    console.log("quality tier:", JSON.stringify(q));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
    // tap Start
    const b = await page.locator('[data-testid="start-btn"]').boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing");
    console.log("phase after tap Start:", await page.evaluate(() => window.__serpentStore.getSnapshot().phase));
    // joystick: touch down left, drag up (forward)
    const before = await page.evaluate(() => ({ x: window.__serpent.sim.hx, z: window.__serpent.sim.hz }));
    await touch("touchStart", [{ x: 120, y: 300, id: 1 }]);
    await touch("touchMove", [{ x: 120, y: 240, id: 1 }]);
    await page.evaluate(() => { const e = window.__serpent; console.log("touch input:", e.input.moveX.toFixed(2), e.input.moveY.toFixed(2)); for (let i = 0; i < 180; i++) e.step(1 / 60, 1 / 60, false); });
    const mid = await page.evaluate(() => ({ x: window.__serpent.sim.hx, z: window.__serpent.sim.hz, speed: window.__serpent.sim.speed }));
    console.log("joystick moved snake by", Math.hypot(mid.x - before.x, mid.z - before.z).toFixed(2), "m, speed", mid.speed.toFixed(2));
    await touch("touchEnd", []);
    await page.evaluate(() => console.log("after release:", window.__serpent.input.moveX, window.__serpent.input.moveY));
    // look drag on right side
    const yaw0 = await page.evaluate(() => window.__serpent.rig.yaw);
    await touch("touchStart", [{ x: 600, y: 200, id: 2 }]);
    await touch("touchMove", [{ x: 680, y: 200, id: 2 }]);
    await touch("touchEnd", []);
    await page.evaluate(() => { const e = window.__serpent; e.step(1 / 60, 1 / 60, false); });
    console.log("look-drag changed camera yaw by", ((await page.evaluate(() => window.__serpent.rig.yaw)) - yaw0).toFixed(3), "rad");
    // Strike button
    const sb = await page.locator('[data-testid="strike-btn"]').boundingBox();
    await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.evaluate(() => { const e = window.__serpent; for (let i = 0; i < 12; i++) e.step(1 / 60, 1 / 60, false); console.log("strikeT after Strike tap:", e.sim.strikeT.toFixed(2), "reach ext", e.sim.strikeExt.toFixed(2)); });
    await canvasShot(page, "mobile", 1, 1 / 60);
    console.log("visible-mesh breakdown (indexCount x instances):", await page.evaluate(() => {
      const g = {}; const e = window.__serpent;
      e.scene.traverse((o) => { if (!o.isMesh || !o.visible) return; let p = o; let vis = true; while (p) { if (!p.visible) vis = false; p = p.parent; } if (!vis) return;
        const key = (o.material.map ? "tex" : "plain") + ":" + (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) + (o.isInstancedMesh ? "i" : "");
        g[key] = (g[key] || 0) + 1; });
      return JSON.stringify(Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 10));
    }));
    console.log("mobile render stats", await page.evaluate(() => JSON.stringify({ calls: window.__serpent.renderer.info.render.calls, tris: window.__serpent.renderer.info.render.triangles })));
  },
};
