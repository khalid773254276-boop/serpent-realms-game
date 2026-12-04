# SERPENT REALMS

3D open-world snake adventure — Three.js + TypeScript + React 19 + Vite/WebGL.
Android-first (landscape primary, portrait secondary), playable in desktop browsers.

Play as a young emerald serpent: hunt prey through a living forest, grow, and follow the
chapter objectives. Chapter I *Emerald Forest* is playable; four further realms are modelled
in the region architecture and locked in the world map.

## Run

```bash
npm install
npm run dev      # dev server
npm run build    # single-file build -> dist/index.html
npm run preview  # serve the build
```

Debug hooks (used by the tests, harmless in production): `window.__serpent` (engine:
`startGame/setPaused/returnToMenu/step/input/sim/camera/renderer/scene/forest/snakeMesh/prey`),
`window.__serpentStore.getSnapshot()` (phase, ready, loading, error, settings, save, hud) and
`window.__serpentInstances` (React StrictMode duplication guard). `?manual=1` disables the
internal rAF loop so tests can step the simulation deterministically.

## Tests — all executed in this repo

| command | what it proves | last result |
|---|---|---|
| `npx tsc --noEmit` | type safety of every source file | clean |
| `npx vite build` | production bundle builds | ok (single `dist/index.html`) |
| `npx tsx tests/sim.test.ts` | 15 headless sim tests: terrain determinism/relief, water, spawn clearing, height field, trunk collision, snake anatomy, ground contact, locomotion, lateral undulation, hill penetration, head-vs-trunk, strike, growth, camera collision, prey species table | **15 passed** |
| `npx tsx tests/state.test.ts` | 11 store tests: boot phase, transition sequence + notify-once, pendingStart, loading clamp, settings normalisation, save round-trip/corruption, objectives, quality tiers, region data, reset | **11 passed** |
| `npx tsx tests/preySpawn.test.ts` | 8 prey lifecycle tests: species counts, spawn-point identity, reset restores animals exactly, swallowed prey are recycled, 12 hunt/quit/restart cycles, habitat mix, idempotent reset | **8 passed** |
| `node scripts/verify-build.mjs --apk` | every asset `index.html`/the manifest reference resolves, no root-absolute URLs, and the APK asset copy matches `dist/` byte for byte | **21 checks, 0 problems** |
| `node tests/e2e/shot.mjs tests/e2e/<scenario>.mjs` | headless-Chromium scenarios, see below | **11/11 scenarios pass** |

e2e scenarios (`tests/e2e/`): `boot` (clicks BEGIN THE HUNT at paint time under CPU throttle and
asserts gameplay is reached without bouncing to the menu), `play`, `rules` (eat/grow/hunger/bulge/
pause/resume/death/restart/water), `nan` (no NaN geometry across ~1.4 k meshes), `touch` (Android UA,
real touch events, joystick + look + strike), `regions` (settings apply live, world map locks,
pause/resume, objective advances on kill), `save` (kill → death → banked score → restart → reload keeps
progression), `prey` (five hunt → quit-to-menu → restart cycles never shrink the population, and every
animal returns to its spawn point), `menu`, `hud`, `capacitor` (the packaged APK bundle is
byte-identical to `dist/` with no root-absolute or remote URLs, and rotating
landscape → portrait → landscape keeps the canvas, camera aspect and run progress intact). The
Playwright/Chromium binary is installed outside the repo (`PW_CHROMIUM`, `LD_LIBRARY_PATH`); see
`tests/e2e/lib.mjs`.

Note on the `capacitor` scenario: the headless renderer here is SwiftShader, which draws roughly one
frame every few seconds. Rotation is therefore asserted by waiting for the canvas to actually take
the new shape, not by sleeping — a wall-clock wait would be a race.

## Verified behaviour

* **Boot**: MAIN MENU → LOADING (8 real steps) → WORLD INIT → SNAKE INIT → gameplay. The phase is
  owned by a single store; a StrictMode double-mount cannot reset it. WebGL failure surfaces a real
  fatal screen, never a fake success. Regression-tested by clicking the start button on the frame it
  paints (8× CPU throttle) — it still reaches `playing`.
* **Snake**: one continuous deformable tube (146 rings), superellipse cross-section (keeled crown,
  round flanks, flat belly), head = 10 % of length with brow ridges, jaw muscle, mouth crease,
  nostrils, orbital rims, clearcoat eyes with slit pupils and blink membranes, forked tongue,
  ventral scutes in their own UV space, lateral undulation propagating head→tail, per-ring bend
  taper, ground contact + slope roll, swallow bulge, tail taper.
* **World**: 256 m Emerald Forest, LOD terrain chunks, 1 200 trees, instanced bushes/ferns/grass/
  flowers/mushrooms/rocks/logs with wind animation, pond with fresnel water, canopy light shafts,
  volumetric-ish fog, ambience audio (wind, birds, insects, footsteps).
* **Camera**: smoothed third-person boom, adjustable distance/height, orbit, trunk+terrain collision
  with boom shrink, speed FOV. Proven over 6 000 frames: never below terrain, never inside a trunk.
* **Controls**: landscape-primary HUD, portrait re-layout, bottom-left joystick, right-side look drag,
  simultaneous move+look, sprint, recenter, strike, pause; no page scroll; state survives rotation.
* **Prey lifecycle**: animals are recycled rather than destroyed when swallowed. Quitting to the menu
  or restarting returns every animal — hunted or living — to its designated spawn point, so repeated
  sessions never drain the forest. Species counts and habitat rules are preserved across resets.
* **Systems**: hunting/feeding, growth ladder, objective chain, pause/settings/death/restart,
  save/load (localStorage `serpent-realms/save/v1`), quality tiers Low/Medium/High with runtime
  adaptive resolution (Low tier targets a 1/30 s budget).

## Performance

> **Read this before quoting any number below.** Every measurement here was taken in headless
> Chromium using the **SwiftShader software rasteriser** (no GPU). SwiftShader renders on the CPU, so
> its frame times are 1–2 orders of magnitude slower than a real GPU and say **nothing** about frame
> rates on a phone. No physical Android device or emulator was available during development.
> **No real-device FPS has been measured or verified, and no "60 FPS capable" claim is made.**

### What was actually measured (SwiftShader, 1280×720, desktop quality tier)

These are *scene complexity* figures. They are meaningful because draw calls and triangle counts are
what determine GPU cost — they are the numbers to compare between builds, not the wall-clock times.

| metric | value |
|---|---|
| draw calls / triangles, gameplay view | **274 / 867 k** |
| same scene with vegetation hidden | 185 / 250 k |
| forest InstancedMeshes in scene / visible | 345 / ~230 (before the scatter refactor: 1071 / 428) |
| geometries / textures resident | ~190 / 31 |
| low tier under an Android user agent | 195 calls / 236 k tris, pixelRatio ≤1.25, 1024 shadow map, density 0.45 |

The scatter refactor (bucketing ground cover into larger instanced blocks) is the reason draw calls
fell from **470 to 274** with no visible change — that reduction is real and GPU-relevant.

### CPU simulation cost (measured, but on this sandbox's CPU)

Measured by directly invoking `engine.step()` in a loop with rendering excluded, so these *are*
CPU times and are independent of the rasteriser — though the absolute numbers depend on this
machine's CPU, not a phone's.

| tier | total step | snake rebuild | of which `computeVertexNormals` |
|---|---|---|---|
| desktop | 6.08 ms | 5.4 ms (89 %) | 2.0 ms |
| low | 3.42 ms | 2.67 ms (78 %) | 1.76 ms |

The snake mesh is rebuilt every frame and dominates simulation CPU time. On a mid-range phone this
would be a meaningful share of a 16.7 ms budget. **This is a known open issue, not a solved one** —
see "Next priorities".

### Quality tiers and adaptive resolution

The tiers are real and configurable: Low / Medium / High set pixel-ratio cap, shadow-map size,
world density and view distance, and Low targets a 1/30 s frame budget. The engine also adjusts the
pixel ratio at runtime based on a rolling average of frame times. That the *mechanism* exists and is
unit-tested is verifiable; that it achieves 60 FPS on any specific device is **not** — it has never
been run on real hardware.


## Icons and install metadata

All icons come from **one approved master image**, kept verbatim at
`assets/icon-source/serpent-realms-icon-master.png` (1254×1254). Nothing is redrawn or cropped:
every output is a proportional downscale, and where a platform applies a shaped mask the artwork
is inset on its own black surround instead of being cut.

```bash
npm run icons          # regenerate every asset from the master
npm run icons:verify   # prove nothing is clipped by any platform mask
```

`npm run icons:verify` rasterises each icon in a real browser, applies the mask its consumer uses,
and exits non-zero if a single artwork pixel falls outside the safe area. It currently reports
**28 icons checked, 0 problems**.

| family | files | mask model / inset |
|---|---|---|
| browser | `favicon.ico` (16/32/48), `favicon-16/32/48x*.png` | none, full bleed |
| apple | `apple-touch-icon.png` (180) | rounded-rect, inset to 74 % |
| PWA `any` | `icon-192.png`, `icon-512.png` | none, full bleed |
| PWA `maskable` | `icon-maskable-192.png`, `icon-maskable-512.png` | 80 % circle, inset to 64 % |
| Android legacy | `android/mipmap-*/ic_launcher.png` | square / rounded square, inset to 72 % |
| Android round | `android/mipmap-*/ic_launcher_round.png` | full circle, inset to 60 % |
| Android adaptive | `ic_launcher_foreground.png` (transparent) + `ic_launcher_background.png` (flat) | 66.7 % and 61.1 % circles, inset to 48 % |
| Android themed | `ic_launcher_monochrome.png` | silhouette of the foreground |

`index.html` declares the favicons, the apple-touch icon and `manifest.webmanifest`; the manifest
declares the `any` and `maskable` PWA icons. Verified in a browser: every declared path returns 200
and decodes at its stated dimensions, with zero network failures.

The Android launcher icons are wired into the native project, not just provided as loose files:
`android/app/src/main/res/mipmap-*` holds the five densities and `mipmap-anydpi-v26/ic_launcher.xml`
is a real adaptive icon (background + foreground + a `<monochrome>` layer for Android 13+ themed
icons). `AndroidManifest.xml` declares both `android:icon` and `android:roundIcon`. All 25 packaged
density icons are byte-identical to the verified set. See **Android** below.

**Known limitation:** at 16×16 the illustration is only a green badge with a suggestion of gold —
a detailed painting cannot stay legible at 16 px without a simplified variant, and redrawing one
would violate the "use the exact approved artwork" requirement. The 32 px and larger icons read
correctly. Browsers use the 32 px asset in tabs.

## Android (Capacitor)

The game ships as a native Android project via **Capacitor 7.6.11**. The same `dist/` bundle the
browser uses is the APK payload, so there is one build artefact and one code path.

```
capacitor.config.ts              appId com.serpentrealms.game, appName SERPENT REALMS, webDir dist
android/                         generated by `npx cap add android`
android/app/src/main/assets/public   the web bundle copied in by `npx cap sync`
android/app/src/main/res/mipmap-*    the approved launcher icons, all five densities
android/app/src/main/AndroidManifest.xml  orientation, icon, roundIcon, hardware acceleration
```

```bash
npm run android:sync   # build, cap sync, then verify the packaged bundle (in that order)
npm run android:apk    # ...then ./gradlew assembleDebug
npm run android:test   # APK-bundle integrity + rotation regression (Chromium)
```

### What is configured

- **App identity** — `com.serpentrealms.game`, label `SERPENT REALMS`, versionCode 1 / versionName 1.0.
- **Offline** — the bundle is fully self-contained (single inlined HTML, no CDN, no runtime
  network). `base: "./"` in `vite.config.ts` and relative paths everywhere, because the WebView
  serves the bundle from `https://localhost`, where root-absolute `/` URLs do not resolve.
- **Orientation** — landscape-first but **not locked**. The activity keeps the sensor orientation,
  and `android:configChanges` includes `orientation|screenSize|screenLayout|smallestScreenSize`, so
  rotating does not recreate the activity. The game then gets a `resize`, the renderer and camera
  aspect follow, and gameplay/save state are untouched. Portrait is a supported layout (the camera
  boom is aspect-aware and `src/index.css` has a `@media (orientation: portrait)` block).
- **Icons** — adaptive icon with background, foreground and monochrome layers; all 25 density PNGs
  byte-identical to the verified set; `roundIcon` declared.
- **Rendering** — `android:hardwareAccelerated="true"` (WebGL needs it); dark window background on
  the launch theme so boot does not flash white.
- **Persistence** — the game saves through `localStorage`, which the WebView persists per app.

### Build status — the APK is NOT built in this environment

`./gradlew assembleDebug` fails here at the first step, before compiling anything:

```
ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.
```

The complete list of missing pieces, all verified by probe:

| required | status in this sandbox |
|---|---|
| JDK 17+ (`java`, `javac`, `keytool`) | **absent** — no JDK anywhere on the filesystem |
| Gradle 8.11.1 distribution | **not fetchable** — `services.gradle.org` unreachable |
| Android SDK platform 35 + build-tools (`aapt2`, `d8`, `apksigner`, `zipalign`) | **absent**, and `dl.google.com` unreachable |
| Android Gradle Plugin / AndroidX / Capacitor AARs | **not fetchable** — `dl.google.com`, `maven.google.com`, `repo1.maven.org` unreachable |

`apt-get` cannot install a JDK either (`deb.debian.org` unreachable), and the Temurin release on
GitHub redirects to `release-assets.githubusercontent.com`, which is blocked. So this is not a
configuration problem in the repository — the build toolchain and its dependencies cannot be
obtained in this sandbox at all.

**Nothing here claims an APK exists.** To produce `android/app/build/outputs/apk/debug/app-debug.apk`
on a machine with the toolchain:

```bash
# prerequisites: JDK 17+ (21 recommended) and the Android SDK with platform 35 + build-tools
export JAVA_HOME=/path/to/jdk21
export ANDROID_HOME=/path/to/android-sdk
npm ci
npm run android:sync
cd android && ./gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

Install with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`, or open the
`android/` folder in Android Studio. The Gradle daemon also accepts `--offline` once
its dependency cache is warm.

`npm run android:test` verifies what can be verified without a device: that the packaged bundle is
byte-identical to `dist/` (36 files), contains no root-absolute or remote URLs, that launcher icons
are complete, and that rotating landscape → portrait → landscape keeps the WebView canvas in sync
(`915×412` → `412×915`), preserves camera aspect and does not reset the run's progress.

**Not tested (no device or emulator available):** installation on a physical phone, frames per
second on real mobile GPUs, real touch-input latency, behaviour of the Android back button under
Capacitor, and `localStorage` persistence across an actual app restart. These need a physical
device; the browser harness cannot stand in for them.

## Architecture (`src/game`)

| file | role |
|---|---|
| `state.ts`, `store.ts` | authoritative `GameStore` (phase, loading, settings, save, error, pendingStart) + normalisation |
| `world.ts` | analytic terrain height field, rocks/logs as climbable bumps, tree colliders, prop placement, `REGIONS` data |
| `snakeSim.ts` | follow-the-leader body on the head's sinuous path, gait, ground contact, strike, growth, bulges |
| `snakeMesh.ts` | the single continuous deformable tube + head details, eyes, tongue, PBR skin |
| `textures.ts` | procedural PBR textures (scales, ventral scutes, bark, rock, litter, foliage…) |
| `terrainMesh.ts`, `forest.ts` | LOD terrain chunks + instanced, distance-culled, wind-animated vegetation |
| `cameraRig.ts` | orbit/auto-follow, terrain + trunk collision, speed FOV |
| `prey.ts`, `preyKinds.ts` | mouse / frog / rabbit / quail / skink, flee AI, habitats (species data is DOM-free) |
| `objectives.ts`, `quality.ts` | objective chain, device tier detection and resolution policy |
| `engine.ts` | renderer, loop, rules, adaptive resolution, quality tiers, input |
| `src/ui/` | Menu, Loading, HUD, TouchControls, Pause, Settings, RegionMap, Death, FatalScreen, ErrorBoundary |

## Limitations / not done

* **No physical Android device or emulator was available, so no APK was built here.** The Capacitor
  project, the packaged bundle and rotation behaviour are verified in headless Chromium against the
  exact asset copy that goes into the APK, but the Gradle build cannot run in this sandbox (no JDK,
  no Android SDK, and the artifact hosts are unreachable — see **Android** above). Installation,
  real-device frame rate, touch latency and save persistence across an app restart remain untested.
  Orientation is deliberately *not* locked: the game supports portrait as well as landscape.
* Chapter I is the only playable realm; the other four are data + locked region cards, not worlds.
* Prey are procedural meshes with flee/glide AI — no skeletal animation.
* Audio is procedural WebAudio ambience, not recorded assets; no music track yet.
* Shadows are a single cascaded-less directional map; distant shadow quality drops off with the
  frustum extent.
* **The snake mesh is rebuilt every frame and dominates CPU simulation cost** (~5.4 ms of a 6.1 ms
  step on the desktop tier, ~2.7 ms of 3.4 ms on low). It also allocates a `Float32Array` per frame.
  This is a known open performance issue; it has not been optimised yet and has never been profiled
  on real hardware.
* No mouse-wheel/keyboard camera zoom: distance is adjustable by pinch on touch devices only.
* **The APK has never been produced in this environment.** The native project and its launcher
  icons are in place and verified, but `assembleDebug` has not run successfully anywhere yet, so no
  one has installed this build on a phone.

## Next priorities

1. **Cut per-frame snake CPU cost** (the largest known perf risk): rebuild the mesh only when the
   pose actually changes, replace the manual `computeVertexNormals` pass, and reuse the per-frame
   `Float32Array` instead of allocating.
2. **Build and install the APK on a real device** (`npm run android:apk` with a JDK + Android SDK),
   then measure the frame budget per tier and confirm save persistence across a restart — nothing
   about real-device FPS is known yet.
3. Mouse-wheel / keyboard camera zoom for desktop (pinch-only today).
4. Snake animation polish: coil-rest pose, climbing over logs/rocks, per-scale micro-detail LOD.
5. Chapter II Mountain Kingdom using the existing region generator contract.
6. Imported audio and a music layer with ducking.
