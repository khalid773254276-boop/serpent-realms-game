# SERPENT REALMS

3D open-world snake adventure (Three.js + TypeScript + React/Vite). Runs in desktop browsers and Android Chrome / WebView.

## Run
- `npm run dev` – dev server, `npm run build` – single-file build in `dist/index.html`.

## Tests (all verified in this repo)
- `npx tsx tests/sim.test.ts` – 14 headless tests: terrain, colliders, snake anatomy/locomotion/strike/growth, camera collision.
- `node tests/e2e/shot.mjs tests/e2e/<scenario>.mjs` – headless-Chromium scenarios (Playwright installed outside the repo, see `tests/e2e/lib.mjs`):
  `rules.mjs` (eat/pause/death/restart), `touch.mjs` (Android UA + real touch events), `play.mjs`, `hud.mjs`, `menu.mjs`, `nan.mjs`.
  The game exposes `window.__serpent` and honours `?manual=1` (no internal rAF loop) for deterministic testing.

## Architecture (`src/game`)
| file | role |
|---|---|
| `world.ts` | analytic terrain height field, rocks/logs as climbable height bumps, tree colliders, prop placement |
| `snakeSim.ts` | follow-the-leader body on the head's sinuous path, gait, ground contact + slope roll, strike pose, growth, swallow bulges |
| `snakeMesh.ts` | ONE continuous deformable tube (146 rings × 28), head details, eyes, tongue, PBR skin |
| `textures.ts` | procedural PBR textures (scale albedo/normal/roughness, bark, rock, litter, foliage cards…) |
| `terrainMesh.ts`, `forest.ts` | LOD terrain chunks + instanced, distance-culled, wind-animated forest |
| `cameraRig.ts` | orbit/auto-follow, terrain + trunk collision, speed FOV |
| `prey.ts` | mouse / frog / rabbit with flee AI |
| `engine.ts` | renderer, loop, rules, adaptive resolution, quality tiers |

## Android packaging
The build is a single static `dist/index.html`; wrap with Capacitor (`npx cap add android`) or a Trusted Web Activity. **Not done / not tested here** – no Android SDK or device in this environment.
