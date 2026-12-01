import { waitMenu } from "./lib.mjs";
export default {
  touch: true,
  viewport: { width: 844, height: 390 },
  ua: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
  async run(page) {
    await waitMenu(page);
    await page.screenshot({ path: "/tmp/shots/ui_menu.png", timeout: 180000 });
    console.log("menu ui shot");
    await page.evaluate(() => { const e = window.__serpent; e.startGame(); e.input.moveY = 1; for (let i = 0; i < 200; i++) e.step(1 / 60, 1 / 60, false); e.input.senseHeld = true; e.step(1 / 60); });
    await page.waitForTimeout(500);
    await page.screenshot({ path: "/tmp/shots/ui_play.png", timeout: 180000 });
    console.log("play ui shot");
  },
};
