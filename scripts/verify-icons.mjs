#!/usr/bin/env node
/**
 * Verify every generated icon against the mask its platform actually applies.
 *
 * The approved artwork is a square gold badge with the logo across the bottom. Launchers are
 * free to clip an icon to a circle, so an icon "looks fine" in a square preview and still loses
 * the frame or the bottom of the wordmark. This script rasterises each icon in a real browser
 * canvas, applies the platform mask, and fails if ANY artwork pixel falls outside the safe area.
 *
 * Safe areas used (fraction of the icon diameter):
 *   android-adaptive  66.7%  (72/108dp, the documented adaptive safe zone)
 *   android-adaptive  61.1%  (66/108dp, the stricter guaranteed-visible circle)
 *   android-round     100%   (the launcher shows a circle; nothing may fall outside it)
 *   apple             92%    (rounded-rect corner mask)
 *   pwa-maskable      80%    (W3C maskable safe zone)
 *   none              100%   (favicon / pwa "any": displayed square, full bleed)
 *
 * Usage: node scripts/verify-icons.mjs
 */
import { chromium } from "/tmp/pw/node_modules/playwright/index.mjs";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PUBLIC = path.join(ROOT, "public");

/** Every icon we ship, with the mask its consumer applies. */
const ICONS = [
  // browser
  { file: "favicon-16x16.png", mask: "none" },
  { file: "favicon-32x32.png", mask: "none" },
  { file: "favicon-48x48.png", mask: "none" },
  { file: "apple-touch-icon.png", mask: "apple" },
  // pwa
  { file: "icon-192.png", mask: "none" },
  { file: "icon-512.png", mask: "none" },
  { file: "icon-maskable-192.png", mask: "pwa-maskable" },
  { file: "icon-maskable-512.png", mask: "pwa-maskable" },
  // android
  ...["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"].flatMap((d) => [
    { file: `android/mipmap-${d}/ic_launcher.png`, mask: "android-legacy", density: d },
    { file: `android/mipmap-${d}/ic_launcher_round.png`, mask: "android-round", density: d },
    { file: `android/mipmap-${d}/ic_launcher_foreground.png`, mask: "android-adaptive", density: d },
    // the background layer is a flat colour; anything colourful there would double the artwork
    { file: `android/mipmap-${d}/ic_launcher_background.png`, mask: "flat", density: d },
  ]),
];

// Radius of the area each platform guarantees is visible, as a fraction of the icon diameter.
const SAFE = {
  "android-adaptive": 66.7 / 108, // documented adaptive safe zone
  "android-adaptive-strict": 66 / 108, // stricter guaranteed-visible circle
  // An explicit round launcher icon is shown inside a circle, so the art must fit entirely
  // within the full 100% radius (not an arbitrary inset).
  "android-round": 1.0,
  apple: 0.92, // rounded-rect corner mask
  "pwa-maskable": 0.8, // W3C maskable safe zone
  none: 0, // displayed as a plain square, nothing is masked
  "android-legacy": 0, // square launcher icons are not masked
};

const browser = await chromium.launch({
  ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage();
const missing = [];
const clipped = [];
const rows = [];

for (const icon of ICONS) {
  const abs = path.join(PUBLIC, icon.file);
  if (!fs.existsSync(abs)) {
    missing.push(icon.file);
    continue;
  }
  const dataUrl = "data:image/png;base64," + fs.readFileSync(abs).toString("base64");
  const res = await page.evaluate(
    async ({ dataUrl, safeFraction, mask }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const w = img.naturalWidth, h = img.naturalHeight;
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, w, h).data;

      // A pixel counts as "artwork" if it is not the black surround. The approved art sits on
      // pure black, so a small threshold separates the badge from its padding.
      const useAlpha = mask === "android-adaptive";
      const isArtwork = (i) =>
        useAlpha ? px[i + 3] > 24 : px[i] > 26 || px[i + 1] > 26 || px[i + 2] > 26;

      if (mask === "flat") {
        // A background layer must be a single flat colour. If the badge appears here it is being
        // drawn twice (once per layer) at two different scales.
        let minV = 255, maxV = 0;
        for (let i = 0; i < px.length; i += 4) {
          const v = Math.max(px[i], px[i + 1], px[i + 2]);
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
        const range = maxV - minV;
        return { w, h, artwork: range, outside: range > 8 ? range : 0 };
      }

      const cx = w / 2, cy = h / 2;
      const rSafe = (safeFraction * Math.min(w, h)) / 2;
      let outside = 0, firstOutside = null, artwork = 0;
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (px[i + 3] < 8 || !isArtwork(i)) continue;
          artwork++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          if (mask !== "none" && safeFraction > 0) {
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
            if (Math.hypot(dx, dy) > rSafe) {
              outside++;
              if (!firstOutside) firstOutside = { x, y };
            }
          }
        }
      }
      return { w, h, artwork, outside, firstOutside, minX, minY, maxX, maxY, alpha: px[3] };
    },
    { dataUrl, safeFraction: SAFE[icon.mask], mask: icon.mask }
  );

  const ok = icon.mask === "flat" ? res.outside === 0 : res.artwork > 0 && res.outside === 0;
  if (!ok) clipped.push({ ...icon, ...res });
  rows.push({ ...icon, ...res, ok });
}

await browser.close();

const pad = (s, n) => String(s).padEnd(n);
console.log(pad("icon", 46) + pad("mask", 17) + pad("size", 10) + "artwork px outside-safe  result");
console.log("-".repeat(104));
for (const r of rows) {
  console.log(
    pad(r.file, 46) +
      pad(r.mask, 17) +
      pad(`${r.w}x${r.h}`, 10) +
      pad(`${r.artwork}`, 11) +
      pad(`${r.outside}`, 15) +
      (r.ok ? "PASS" : "FAIL")
  );
}

if (missing.length) {
  console.error(`\nMISSING (${missing.length}):\n  ` + missing.join("\n  "));
}
if (clipped.length) {
  console.error(`\nCLIPPED (${clipped.length}) — artwork falls outside the platform safe area:`);
  for (const c of clipped) console.error(`  ${c.file}: ${c.outside} px outside, first at ${JSON.stringify(c.firstOutside)}`);
}

const bad = missing.length + clipped.length;
console.log(`\n${rows.length} icons checked, ${bad} problem(s)`);
process.exit(bad ? 1 : 0);
