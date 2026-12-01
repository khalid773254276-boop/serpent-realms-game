// Capacitor/Android regression: prove the asset bundle that ships inside the APK is a complete,
// byte-identical, offline-capable copy of the built game, and that the game survives a screen
// rotation without losing gameplay.
//
// The harness (tests/e2e/shot.mjs) serves `dist/` and loads it in Chromium with WebGL. This
// scenario therefore does two things:
//
//   1. integrity — compares android/app/src/main/assets/public (what `npx cap sync` copied into the
//      APK) against dist/ file by file, and rejects any root-absolute URL in index.html (those
//      break on the WebView's https://localhost origin).
//   2. behaviour — boots, starts the hunt, then flips landscape -> portrait -> landscape and checks
//      that the WebGL canvas follows the viewport and the run keeps progressing.
//
// This is a browser test standing in for a device test. It does NOT prove how a physical phone
// behaves; see README "Android build" for what remains untested.
import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve("dist");
const APK_ASSETS = path.resolve("android/app/src/main/assets/public");

/** Every file under `dir`, as paths relative to `dir`. */
function walk(dir) {
  const out = [];
  const rec = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) rec(path.join(d, e.name), rel);
      else out.push(rel);
    }
  };
  rec(dir, "");
  return out.sort();
}

export default {
  viewport: { width: 915, height: 412 }, // typical landscape phone CSS viewport
  async run(page, ctx) {
    // ---------------------------------------------------------------- 1. bundle integrity
    if (!fs.existsSync(path.join(APK_ASSETS, "index.html"))) {
      throw new Error(`${APK_ASSETS}/index.html is missing — run \`npx cap sync android\``);
    }
    const distFiles = walk(DIST);
    const apkFiles = walk(APK_ASSETS);
    const distSet = new Set(distFiles);
    const apkSet = new Set(apkFiles);
    // `cap sync` always writes these two zero-byte Cordova compatibility shims next to the copied
    // web assets. They are expected additions, not drift.
    const CAPACITOR_SHIMS = new Set(["cordova.js", "cordova_plugins.js"]);
    const notInApk = distFiles.filter((f) => !apkSet.has(f));
    const extraInApk = apkFiles.filter((f) => !distSet.has(f) && !CAPACITOR_SHIMS.has(f));
    if (notInApk.length) throw new Error(`dist/ files missing from the APK bundle: ${notInApk.join(", ")}`);
    if (extraInApk.length) throw new Error(`APK bundle has files not in dist/: ${extraInApk.join(", ")}`);

    const mismatched = [];
    for (const f of distFiles) {
      const a = fs.readFileSync(path.join(DIST, f));
      const b = fs.readFileSync(path.join(APK_ASSETS, f));
      if (!a.equals(b)) mismatched.push(f);
    }
    if (mismatched.length) throw new Error(`APK bundle differs from dist/: ${mismatched.join(", ")}`);

    // Root-absolute references break on https://localhost, where the bundle is not at "/".
    const html = fs.readFileSync(path.join(APK_ASSETS, "index.html"), "utf8");
    const rootAbsolute = [...html.matchAll(/(?:href|src)="(\/[^/][^"]*)"/g)].map((m) => m[1]);
    if (rootAbsolute.length) {
      throw new Error(`root-absolute URLs would break in the WebView: ${rootAbsolute.join(", ")}`);
    }

    // The game must not require the network at runtime.
    const remoteRefs = [...html.matchAll(/(?:href|src)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
    if (remoteRefs.length) throw new Error(`the bundle loads remote assets: ${remoteRefs.join(", ")}`);

    // Icons are packaged as real Android launcher resources, not just web icons.
    const res = path.resolve("android/app/src/main/res");
    const densityIcons = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"].every((d) =>
      fs.existsSync(path.join(res, `mipmap-${d}`, "ic_launcher_foreground.png"))
    );
    if (!densityIcons) throw new Error("Android launcher icon densities are incomplete");
    const adaptive = path.join(res, "mipmap-anydpi-v26", "ic_launcher.xml");
    if (!fs.existsSync(adaptive)) throw new Error("adaptive icon XML missing from the Android project");
    const adaptiveXml = fs.readFileSync(adaptive, "utf8");
    if (!adaptiveXml.includes("<monochrome")) throw new Error("adaptive icon has no monochrome layer");

    console.log(
      `APK bundle integrity: ${distFiles.length} files, all byte-identical to dist/, ` +
        `0 root-absolute URLs, 0 remote URLs, launcher icons complete`
    );

    // ---------------------------------------------------------------- 2. rotation behaviour
    await page.waitForFunction(() => window.__serpentStore?.getSnapshot().ready, null, { timeout: 200000 });
    await page.click('[data-testid="start-btn"]');
    await page.waitForFunction(() => window.__serpentStore.getSnapshot().phase === "playing", null, { timeout: 60000 });

    const advance = (frames) =>
      page.evaluate((n) => {
        const e = window.__serpent;
        e.input.moveY = 1;
        for (let i = 0; i < n; i++) e.step(1 / 60, 1 / 60, false);
        e.input.moveY = 0;
        return { travelled: e.sim.travelled, phase: window.__serpentStore.getSnapshot().phase };
      }, frames);

    const landscape = await advance(120);
    if (landscape.phase !== "playing") throw new Error("could not enter gameplay");

    // Rotate to portrait. The engine listens for `resize`/`orientationchange` and resizes the
    // renderer; gameplay state must be untouched.
    //
    // The browser only dispatches `resize` on a rendering opportunity, and this headless
    // software renderer (SwiftShader) draws a frame every few SECONDS, so a fixed sleep is
    // useless here. Wait for the canvas to actually take the new shape instead. If the listener
    // were broken this still fails — it just fails on a real timeout rather than a race.
    await page.setViewportSize({ width: 412, height: 915 });
    await page.waitForFunction(
      () => {
        const c = document.querySelector("canvas");
        return !!c && c.width > 0 && c.height > c.width;
      },
      null,
      { polling: 250, timeout: 180000 }
    );
    const portrait = await page.evaluate(() => {
      const e = window.__serpent;
      const c = document.querySelector("canvas");
      e.step(1 / 60);
      return {
        phase: window.__serpentStore.getSnapshot().phase,
        travelled: e.sim.travelled,
        canvas: [c.width, c.height],
        aspect: e.camera.aspect,
        stick: !!document.querySelector('[data-testid="stick-zone"]'),
      };
    });
    if (portrait.phase !== "playing") throw new Error(`portrait dropped gameplay (phase=${portrait.phase})`);
    if (!(portrait.travelled >= landscape.travelled)) {
      throw new Error(`rotation reset progress (${landscape.travelled} -> ${portrait.travelled})`);
    }
    if (!(portrait.canvas[1] > portrait.canvas[0])) {
      throw new Error(`canvas did not follow rotation: ${portrait.canvas}`);
    }
    if (Math.abs(portrait.aspect - portrait.canvas[0] / portrait.canvas[1]) > 0.02) {
      throw new Error(`camera aspect ${portrait.aspect} does not match canvas ${portrait.canvas}`);
    }

    // And back to landscape.
    await page.setViewportSize({ width: 915, height: 412 });
    await page.waitForFunction(
      () => {
        const c = document.querySelector("canvas");
        return !!c && c.width > c.height;
      },
      null,
      { polling: 250, timeout: 180000 }
    );
    const back = await advance(60);
    if (back.phase !== "playing") throw new Error("rotating back dropped gameplay");
    if (!(back.travelled > portrait.travelled)) throw new Error("snake stopped advancing after rotating back");

    console.log(
      JSON.stringify(
        {
          landscape,
          portrait,
          rotatedBack: back,
          touchControlsInPortrait: portrait.stick,
        },
        null,
        2
      )
    );
  },
};
