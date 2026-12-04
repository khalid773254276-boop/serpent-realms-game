export default {
  async run(page) {
    await page.waitForFunction(() => window.__serpentStore && window.__serpentStore.getSnapshot().ready, null, { timeout: 150000 });
    const res = await page.evaluate(() => {
      let bad = 0, meshes = 0, tris = 0;
      window.__serpent.scene.traverse((o) => {
        if (!o.geometry) return;
        meshes++;
        const p = o.geometry.getAttribute("position");
        if (!p) return;
        for (let i = 0; i < p.array.length; i++) if (!Number.isFinite(p.array[i])) { bad++; break; }
        if (o.instanceMatrix) for (let i = 0; i < o.instanceMatrix.array.length; i++) if (!Number.isFinite(o.instanceMatrix.array[i])) { bad++; break; }
      });
      return { meshes, geometriesWithNaN: bad };
    });
    console.log("NaN scan:", JSON.stringify(res));
  },
};
