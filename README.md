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
| `node tests/e2e/shot.mjs tests/e2e/<scenario>.mjs` | headless-Chromium scenarios, see below | **7/7 scenarios pass** |

e2e scenarios (`tests/e2e/`): `boot` (clicks BEGIN THE HUNT at paint time under CPU throttle and
asserts gameplay is reached without bouncing to the menu), `play`, `rules` (eat/grow/hunger/bulge/
pause/resume/death/restart/water), `nan` (no NaN geometry across ~1.4 k meshes), `touch` (Android UA,
real touch events, joystick + look + strike), `regions` (settings apply live, world map locks,
pause/resume, objective advances on kill), `save` (kill → death → banked score → restart → reload keeps
progression), `menu`, `hud`. The Playwright/Chromium binary is installed
outside the repo (`PW_CHROMIUM`, `LD_LIBRARY_PATH`); see `tests/e2e/lib.mjs`.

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
* **Systems**: hunting/feeding, growth ladder, objective chain, pause/settings/death/restart,
  save/load (localStorage `serpent-realms/save/v1`), quality tiers Low/Medium/High with adaptive
  resolution and a 30 FPS fallback.

## Performance (measured, SwiftShader software raster, 1280×720, desktop tier)

| metric | value |
|---|---|
| draw calls / triangles, gameplay view | **274 / 867 k** |
| same without vegetation | 185 / 250 k |
| forest InstancedMeshes in scene / visible | 345 / ~230 (was 1071 / 428) |
| geometries / textures resident | ~190 / 31 |
| mobile "low" tier (Android UA) | 195 calls / 236 k tris, pixelRatio ≤1.25, 1024 shadow map, density 0.45 |

SwiftShader is CPU-only, so these are *relative* costs, not device frame rates. No physical Android
device was available; frame-time claims for real hardware are untested.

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

* **No physical Android device or emulator was available.** Touch, layout and rotation are verified
  with an Android user agent and real `TouchEvent`s in headless Chromium; no native orientation lock,
  no Capacitor packaging, no device-specific frame-rate measurement.
* Chapter I is the only playable realm; the other four are data + locked region cards, not worlds.
* Prey are procedural meshes with flee/glide AI — no skeletal animation.
* Audio is procedural WebAudio ambience, not recorded assets; no music track yet.
* Shadows are a single cascaded-less directional map; distant shadow quality drops off with the
  frustum extent.

## Next priorities

1. Device QA on real Android (Chrome + TWA), orientation lock, and a measured frame budget per tier.
2. Snake animation polish: coil-rest pose, climbing over logs/rocks, per-scale micro-detail LOD.
3. Chapter II Mountain Kingdom using the existing region generator contract.
4. Imported audio and a music layer with ducking.
