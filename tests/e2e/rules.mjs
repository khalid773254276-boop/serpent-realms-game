import { waitMenu } from "./lib.mjs";
export default {
  viewport: { width: 640, height: 360 },
  async run(page) {
    await waitMenu(page);
    const out = await page.evaluate(() => {
      const e = window.__serpent; const store = window.__serpentStore; const r = {}; const S = (n = 1) => { for (let i = 0; i < n; i++) e.step(1 / 60, 1 / 60, false); };
      e.startGame(); S(4);
      // --- eating: freeze one mouse right in front of the snout, then strike
      const mouse = e.prey.list.find((p) => p.kind === "mouse");
      mouse.def = { ...mouse.def, speed: 0, notice: 0 };
      const s = e.sim; const L0 = s.targetLength, hunger0 = (e.hunger = 50);
      mouse.x = s.tipX + s.fwdX * 0.75; mouse.z = s.tipZ + s.fwdZ * 0.75; mouse.y = e.world.groundHeight(mouse.x, mouse.z);
      e.input.strikePressed = true; S(45);
      r.eat = { eaten: e.eaten, score: e.score, grew: +(s.targetLength - L0).toFixed(2), hungerGain: +(e.hunger - hunger0).toFixed(1), bulges: s.bulges.length, preyStillAlive: e.prey.list.includes(mouse) && mouse.state !== "eaten" };
      // --- strike with nothing in reach must not eat
      S(80); const eaten0 = e.eaten; e.input.strikePressed = true; S(45); r.missEats = e.eaten - eaten0;
      // --- pause freezes the simulation
      e.input.moveY = 1; S(30); const x1 = s.hx; e.input.pausePressed = true; S(1); const ph = store.getSnapshot().phase; S(60); r.pause = { phase: ph, moved: +Math.abs(s.hx - x1).toFixed(3) };
      e.input.pausePressed = true; S(1); r.resumed = store.getSnapshot().phase; e.input.moveY = 0;
      // --- starvation -> death -> restart
      e.hunger = 0; S(60 * 30); r.deadPhase = store.getSnapshot().phase; r.healthAtDeath = +e.health.toFixed(1);
      e.restart(); r.restart = { phase: store.getSnapshot().phase, hunger: e.hunger, health: e.health, length: s.length };
      // --- water slows the snake
      const pond = { x: 38, z: -34 };
      s.reset(pond.x, pond.z, 0); e.input.moveY = 0; S(10); r.waterAtPond = s.inWater;
      return r;
    });
    console.log(JSON.stringify(out, null, 1));
  },
};
