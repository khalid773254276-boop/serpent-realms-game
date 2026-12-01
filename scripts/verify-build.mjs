#!/usr/bin/env node
/**
 * Verify the production build is complete and self-contained.
 *
 * This exists because a missing asset is easy to ship: the PWA manifest was once referenced by
 * index.html but absent from the build, and nothing failed. Here we check, against `dist/`:
 *
 *   1. index.html exists
 *   2. every relative asset it references (links, scripts, images) is present on disk
 *   3. the web manifest parses and each of its icons resolves
 *   4. no reference is root-absolute ("/foo"), which breaks inside the Capacitor WebView
 *
 * With `--apk`, it additionally checks android/app/src/main/assets/public — the copy that
 * `npx cap sync` bakes into the APK — is complete and byte-identical to dist/.
 *
 * Usage: node scripts/verify-build.mjs [--apk]   (exits non-zero on any problem)
 */
import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve("dist");
const problems = [];
const checks = [];

const exists = (p) => fs.existsSync(p) && fs.statSync(p).isFile();

if (!exists(path.join(DIST, "index.html"))) {
  console.error("dist/index.html is missing — run `npm run build` first");
  process.exit(1);
}

const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

// 1. every local reference from index.html
const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((u) => !/^(https?:|data:|blob:|#|mailto:)/.test(u) && !u.includes("${") && !u.includes("'+"));
const unique = [...new Set(refs)];
for (const ref of unique) {
  if (ref.startsWith("/")) {
    problems.push(`root-absolute reference "${ref}" breaks in the Capacitor WebView (use "./")`);
    continue;
  }
  const rel = ref.replace(/^\.\//, "").split("?")[0].split("#")[0];
  if (!rel) continue;
  const abs = path.join(DIST, rel);
  const ok = exists(abs);
  checks.push({ what: `index.html -> ${ref}`, ok });
  if (!ok) problems.push(`index.html references "${ref}" but dist/${rel} does not exist`);
}

// 2. the web manifest and its icons
const manifestPath = path.join(DIST, "manifest.webmanifest");
checks.push({ what: "dist/manifest.webmanifest", ok: exists(manifestPath) });
if (!exists(manifestPath)) {
  problems.push("dist/manifest.webmanifest is missing");
} else {
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    problems.push(`manifest is not valid JSON: ${e.message}`);
  }
  if (manifest) {
    if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
      problems.push("manifest declares no icons");
    }
    for (const icon of manifest.icons ?? []) {
      const rel = String(icon.src).replace(/^\.\//, "").replace(/^\//, "");
      const ok = exists(path.join(DIST, rel));
      checks.push({ what: `manifest icon ${icon.src} (${icon.sizes} ${icon.purpose ?? "any"})`, ok });
      if (!ok) problems.push(`manifest icon "${icon.src}" is missing from dist/`);
    }
    const purposes = new Set((manifest.icons ?? []).map((i) => i.purpose ?? "any"));
    const hasMaskable = [...purposes].some((p) => String(p).includes("maskable"));
    checks.push({ what: "manifest has a maskable icon", ok: hasMaskable });
    if (!hasMaskable) problems.push("manifest has no maskable icon");
  }
}

// 3. assets that must exist regardless of what the HTML happens to mention
const required = [
  "favicon.ico",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-192.png",
  "icon-maskable-512.png",
];
for (const r of required) {
  const ok = exists(path.join(DIST, r));
  checks.push({ what: `required asset ${r}`, ok });
  if (!ok) problems.push(`required asset ${r} is missing from dist/`);
}

// 4. optional: the copy Capacitor bakes into the APK
if (process.argv.includes("--apk")) {
  const apkRoot = path.resolve("android/app/src/main/assets/public");
  const walk = (d) => {
    const out = [];
    const rec = (dir, prefix) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.isDirectory()) rec(path.join(dir, e.name), rel);
        else out.push(rel);
      }
    };
    rec(d, "");
    return out;
  };
  if (!fs.existsSync(path.join(apkRoot, "index.html"))) {
    problems.push("APK asset bundle is missing — run `npx cap sync android`");
  } else {
    // `cap sync` adds two zero-byte Cordova shims that are not part of dist/.
    const shims = new Set(["cordova.js", "cordova_plugins.js"]);
    const distFiles = new Set(walk(DIST));
    const apkFiles = new Set(walk(apkRoot));
    const missing = [...distFiles].filter((f) => !apkFiles.has(f));
    const extra = [...apkFiles].filter((f) => !distFiles.has(f) && !shims.has(f));
    const drifted = [...distFiles].filter(
      (f) => apkFiles.has(f) && !fs.readFileSync(path.join(DIST, f)).equals(fs.readFileSync(path.join(apkRoot, f)))
    );
    for (const [label, list] of [["missing from APK bundle", missing], ["unexpected in APK bundle", extra], ["differs in APK bundle", drifted]]) {
      const ok = list.length === 0;
      checks.push({ what: `APK assets: none ${label}`, ok });
      if (!ok) problems.push(`${label}: ${list.join(", ")}`);
    }
  }
}

const width = Math.max(...checks.map((c) => c.what.length));
console.log("build contents".padEnd(width) + "  result");
console.log("-".repeat(width + 10));
for (const c of checks) console.log(c.what.padEnd(width) + (c.ok ? "  PASS" : "  FAIL"));

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error("  - " + p);
}
console.log(`\n${checks.length} checks, ${problems.length} problem(s)`);
process.exit(problems.length ? 1 : 0);
