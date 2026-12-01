#!/usr/bin/env node
/**
 * Rebuild the web bundle and copy it into the Android project, then verify the copy.
 *
 * Why this exists instead of a bare `vite build && cap sync && verify` shell chain: the copy in
 * `android/app/src/main/assets/public` is what actually goes into the APK, and it can silently go
 * stale — editing an asset and rebuilding `dist/` without re-syncing leaves the APK shipping the
 * old file. This ran into exactly that during development (a manifest added after `cap sync` was
 * missing from the APK payload while `dist/` looked fine).
 *
 * Order matters: build, sync, verify. The verify step exits non-zero on any drift.
 */
import { execFileSync } from "node:child_process";

const run = (cmd, args) => {
  execFileSync(cmd, args, { stdio: "inherit" });
};

run("npx", ["vite", "build"]);
run("npx", ["cap", "sync", "android"]);
run(process.execPath, ["scripts/verify-build.mjs", "--apk"]);
