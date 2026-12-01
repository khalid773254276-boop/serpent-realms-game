import fs from "node:fs";
export async function waitMenu(page) {
  // The engine phase now lives in a single authoritative store (see src/game/state.ts).
  await page.waitForFunction(
    () => window.__serpentStore && window.__serpentStore.getSnapshot().ready && window.__serpentStore.getSnapshot().phase === "menu",
    null,
    { timeout: 200000 }
  );
}
/** Render N steps then grab the WebGL canvas in the same task (no preserveDrawingBuffer needed) */
export async function canvasShot(page, name, steps = 1, dt = 0.033, setup = "") {
  const t0 = Date.now();
  const data = await page.evaluate(({ steps, dt, setup }) => {
    const e = window.__serpent;
    if (setup) new Function("e", setup)(e);
    for (let i = 0; i < steps; i++) e.step(dt);
    return document.querySelector("canvas").toDataURL("image/png");
  }, { steps, dt, setup });
  fs.writeFileSync(`/tmp/shots/${name}.png`, Buffer.from(data.split(",")[1], "base64"));
  console.log(`shot ${name} (${steps} steps, ${Date.now() - t0} ms)`);
}
