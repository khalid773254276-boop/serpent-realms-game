// Game engine: renderer, scene assembly, main loop, rules, adaptive quality.
//
// Lifecycle contract (this is what fixes the "returns to the main menu" startup failure):
//   1. `new GameEngine(...)` performs NO work. Construction is side-effect free.
//   2. `init()` is called once from React *after* the effect that owns the canvas is committed.
//      It runs the boot sequence, reports progress, and only at the very end marks the store ready.
//   3. Every async step checks `this.alive` after its `await`; a disposed engine can never write to
//      the store, so a StrictMode double-mount cannot resurrect a dead engine's phase.
//   4. `startGame()` is idempotent and safe at any time: before the world is ready it is queued in
//      the store (`pendingStart`) and replayed by `init()`; after it is a plain phase transition.
//      Nothing outside this class may move the phase back to "menu".
import * as THREE from "three";
import { World, WATER_LEVEL, SPAWN, terrainHeight } from "./world";
import { SnakeSim } from "./snakeSim";
import { SnakeMesh } from "./snakeMesh";
import { TerrainMesh } from "./terrainMesh";
import { Forest } from "./forest";
import { PreyManager, Prey } from "./prey";
import { FoodManager } from "./food";
import { CameraRig } from "./cameraRig";
import { Ambience } from "./ambience";
import { createSky, createEnvironment, SUN_DIR, FOG_COLOR } from "./sky";
import { InputState, createInput, bindKeyboard } from "./input";
import { clamp } from "./noise";
import { GameStore, HudState, Settings, SaveData, normalizeSettings } from "./state";
import { Quality, detectDevice, qualityFor, resolveTier } from "./quality";
import { Objectives, OBJECTIVE_DEFS } from "./objectives";
export type { HudState } from "./state";

export type { Quality } from "./quality";
/** @deprecated kept for older test harnesses; use resolveTier/qualityFor */
export function detectQuality(): Quality {
  const device = detectDevice();
  return qualityFor(resolveTier({ quality: "auto" } as Settings, device), device);
}

export interface EngineHooks {
  store: GameStore;
  /** called when the renderer cannot be created (no WebGL2/1 context) */
  onFatal?: (message: string) => void;
}

export interface EngineOptions {
  store?: GameStore;
  manual?: boolean;
}

const nextFrame = () =>
  new Promise<void>((r) =>
    typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => r()) : setTimeout(r, 0)
  );

/** Steps of the boot sequence, used for the loading bar labels. */
export const BOOT_STEPS = [
  "Preparing renderer",
  "Shaping the land",
  "Raising terrain",
  "Growing the forest",
  "Weaving scales",
  "Releasing wildlife",
  "Warming up shaders",
  "Ready",
] as const;

export class GameEngine {
  renderer!: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.05, 700);
  world!: World;
  sim!: SnakeSim;
  snakeMesh!: SnakeMesh;
  terrain!: TerrainMesh;
  forest!: Forest;
  prey!: PreyManager;
  food!: FoodManager;
  rig!: CameraRig;
  ambience!: Ambience;
  objectives = new Objectives();
  sun!: THREE.DirectionalLight;
  fillLight!: THREE.PointLight;
  sky!: THREE.Mesh;
  input: InputState = createInput();
  touch = { moveX: 0, moveY: 0, sprint: false, sense: false };
  quality!: Quality;
  readonly store: GameStore;
  settings: Settings;
  /** true once the renderer + world + snake exist */
  ready = false;

  private alive = true;
  private initialised = false;
  private initPromise: Promise<void> | null = null;
  private kb!: ReturnType<typeof bindKeyboard>;
  private raf = 0;
  private last = 0;
  private time = 0;
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private fps = 60;
  private hudTimer = 0;
  private diagTimer = 0;
  private manual = false;
  private perfAccum = { frames: 0, ms: 0 };
  private uprCooldown = 0;

  // rules
  hunger = 100;
  health = 100;
  score = 0;
  eaten = 0;
  timeAlive = 0;
  private message = "";
  private messageId = 0;
  private menuYaw = 0.6;
  private baseFog = 0.0105;
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private sunBasis: { x: THREE.Vector3; y: THREE.Vector3 } | null = null;
  private walkTimer = 0;

  constructor(private canvas: HTMLCanvasElement, private hooks: EngineHooks) {
    this.store = hooks.store;
    this.settings = { ...hooks.store.getSnapshot().settings };
    const device = detectDevice();
    this.quality = qualityFor(resolveTier(this.settings, device), device);
    this.manual = /[?&]manual=1/.test(location.search);
    // construction must not touch WebGL: init() does all of the work (see lifecycle contract)
  }

  __refreshInput() {
    this.kb?.recompute();
  }

  /** Boot the game. Safe to await from React; never rejects after the layout is committed. */
  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.boot();
    return this.initPromise;
  }

  private progress(step: number, label?: string) {
    if (!this.alive) return;
    const p = step / BOOT_STEPS.length;
    this.store.setLoading(p, label ?? BOOT_STEPS[Math.min(step, BOOT_STEPS.length - 1)], step, BOOT_STEPS.length);
  }

  private async boot() {
    const q = this.quality;
    try {
      this.progress(0);
      await nextFrame();
      if (!this.alive) return;
      if (!this.createRenderer()) return;

      this.progress(1);
      await nextFrame();
      if (!this.alive) return;
      this.buildLightsAndSky();
      this.scene.environment = createEnvironment(this.renderer);
      this.scene.environmentIntensity = 1.35;

      this.progress(1, "Shaping the land");
      await nextFrame();
      if (!this.alive) return;
      this.world = new World(q.worldDensity);

      this.progress(2);
      await nextFrame();
      if (!this.alive) return;
      this.terrain = new TerrainMesh(this.world, { tex: q.groundTex, aniso: q.aniso });
      this.scene.add(this.terrain.group);

      this.progress(3);
      await nextFrame();
      if (!this.alive) return;
      this.forest = new Forest(this.world, { tex: q.groundTex, aniso: q.aniso, shadows: q.shadows, view: q.view });
      this.scene.add(this.forest.group);

      this.progress(4);
      await nextFrame();
      if (!this.alive) return;
      this.sim = new SnakeSim(this.world, SPAWN.x, SPAWN.z, -0.9);
      this.sim.speedMultiplier = this.settings.speedMultiplier;
      this.snakeMesh = new SnakeMesh({ tex: q.snakeTex, aniso: q.aniso, radial: q.snakeRadial, rich: q.richMaterials });
      this.scene.add(this.snakeMesh.group);
      this.snakeMesh.update(this.sim, 0.016);

      this.progress(5);
      await nextFrame();
      if (!this.alive) return;
      this.prey = new PreyManager(this.world);
      this.scene.add(this.prey.group);
      this.food = new FoodManager(this.world);
      this.scene.add(this.food.group);
      this.ambience = new Ambience(this.settings.volume, this.settings.mute);
      this.rig = new CameraRig(this.camera, this.world, this.settings);
      this.rig.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.rig.snap(this.sim);
      this.onResize();

      this.kb = bindKeyboard(this.input, this.touch);
      window.addEventListener("resize", this.onResize);
      window.addEventListener("orientationchange", this.onResize);
      document.addEventListener("visibilitychange", this.onVis);

      this.progress(6);
      await nextFrame();
      if (!this.alive) return;
      this.updateWorldVisuals(0.016);
      // compile + first render so shader compilation cannot stall the first gameplay frame
      this.renderer.compile(this.scene, this.camera);
      this.renderer.render(this.scene, this.camera);
      if (!this.alive) return;

      this.configureShadows();
      this.progress(7, "Ready");
      this.ready = true;
      this.initialised = true;
      this.pushHud(true);
      this.store.patchDiag({
        quality: q.tier,
        pixelRatio: this.pixelRatio,
        webgl: this.describeRenderer(),
      });
      this.store.setReady();

      // honour a start that was requested while we were still loading
      const snap = this.store.getSnapshot();
      if (snap.pendingStart) {
        this.store.setPendingStart(false);
        this.startGame();
      } else if (snap.phase === "boot") {
        this.store.setPhase("menu");
      }

      this.last = performance.now();
      if (!this.manual) this.raf = requestAnimationFrame(this.loop);
    } catch (err) {
      this.handleBootError(err);
    }
  }

  private handleBootError(err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[serpent] boot failed", err);
    if (!this.alive) return;
    this.store.setError(`The realm could not be woven: ${message}`);
    this.hooks.onFatal?.(message);
  }

  private createRenderer(): boolean {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !this.quality.mobile || this.quality.tier !== "low",
        powerPreference: "high-performance",
        alpha: false,
        stencil: false,
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      this.handleBootError(
        new Error(
          "WebGL is not available in this browser. Enable hardware acceleration or try a recent Chrome / Android WebView."
        )
      );
      console.error(err);
      return false;
    }
    this.renderer = renderer;
    const device = detectDevice();
    this.pixelRatio = Math.min(device.dpr || 1, this.quality.pixelRatioCap);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.65;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.canvas.addEventListener("webglcontextlost", this.onContextLost, false);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored, false);
    return true;
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    if (!this.alive) return;
    this.store.setError("The graphics context was lost. Reload the page to continue your hunt.");
  };
  private onContextRestored = () => {
    if (!this.alive) return;
    this.store.setError(null);
    this.store.setPhase("menu");
  };

  private buildLightsAndSky() {
    const q = this.quality;
    this.scene.background = FOG_COLOR.clone();
    this.baseFog = q.mobile ? 0.0142 : 0.0105;
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, this.baseFog);
    this.sky = createSky();
    this.scene.add(this.sky);
    const hemi = new THREE.HemisphereLight(0xdaf0ff, 0x82945a, 2.55);
    this.scene.add(hemi);
    const ambientFill = new THREE.AmbientLight(0xffffff, 0.55);
    this.scene.add(ambientFill);
    const sun = new THREE.DirectionalLight(0xfff5df, 3.6);
    sun.castShadow = q.shadows;
    sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
    const e = q.shadowExtent;
    Object.assign(sun.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 20, far: 190 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.camera.layers.enableAll();
    sun.shadow.bias = -0.00018;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    // Soft player-following fill keeps the snake and nearby ground readable beneath dense canopy.
    this.fillLight = new THREE.PointLight(0xd8edc5, 24, 18, 2);
    this.fillLight.castShadow = false;
    this.scene.add(this.fillLight);
    const lz = SUN_DIR.clone();
    const lx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lz).normalize();
    const ly = new THREE.Vector3().crossVectors(lz, lx);
    this.sunBasis = { x: lx, y: ly };
  }

  /** Explicit cast/receive flags: a single missed flag silently removes the snake's contact shadow. */
  private configureShadows() {
    const cast = [this.snakeMesh.group, this.forest.group];
    for (const root of cast) {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if ((m as THREE.InstancedMesh).isInstancedMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
    }
    this.terrain.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = true;
    });
  }

  private describeRenderer() {
    try {
      const gl = this.renderer.getContext();
      const is2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
      return is2 ? "WebGL2" : "WebGL1";
    } catch {
      return "unknown";
    }
  }

  private onResize = () => {
    if (!this.alive || !this.renderer) return;
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rig?.setAspect(w / h);
  };

  private onVis = () => {
    if (!this.alive) return;
    if (document.hidden && this.store.getSnapshot().phase === "playing") this.setPaused(true);
    this.last = performance.now();
  };

  // ------------------------------------------------------------------ phase transitions
  startGame() {
    if (!this.initialised) {
      // The world is still being woven. Remember the request instead of dropping it; this is the
      // exact case that used to bounce the player back to the menu on slow devices.
      this.store.setPendingStart(true);
      this.store.setLoading(this.store.getSnapshot().loading.progress, "Readying the hunt", 7, BOOT_STEPS.length);
      return;
    }
    this.store.setError(null);
    this.resetRun();
    this.store.setPhase("playing");
    this.rig.snap(this.sim);
    this.pushHud(true);
  }

  resetRun() {
    this.hunger = 100;
    this.health = 100;
    this.score = 0;
    this.eaten = 0;
    this.timeAlive = 0;
    this.message = "";
    this.objectives.reset();
    this.sim.reset(SPAWN.x, SPAWN.z, -0.9);
    this.prey.reset?.();
    this.food?.reset();
    this.rig.yaw = Math.atan2(this.sim.fwdZ, this.sim.fwdX);
    this.rig.pitch = 0.34;
  }

  restart() {
    if (!this.initialised) {
      this.startGame();
      return;
    }
    this.resetRun();
    this.store.setPhase("playing");
    this.rig.snap(this.sim);
    this.pushHud(true);
  }

  setPaused(p: boolean) {
    const phase = this.store.getSnapshot().phase;
    if (p && phase === "playing") {
      this.store.setPhase("paused");
      this.input.moveX = 0;
      this.input.moveY = 0;
      this.touch.moveX = 0;
      this.touch.moveY = 0;
    } else if (!p && phase === "paused") {
      this.store.setPhase("playing");
      this.last = performance.now();
    }
    this.pushHud(true);
  }

  returnToMenu() {
    if (!this.initialised) return;
    this.setPaused(false);
    this.resetRun();
    this.store.setPhase("menu");
    this.pushHud(true);
  }

  togglePause() {
    const phase = this.store.getSnapshot().phase;
    if (phase === "playing") this.setPaused(true);
    else if (phase === "paused") this.setPaused(false);
  }

  // ------------------------------------------------------------------ settings
  applySettings(settings: Settings) {
    this.settings = normalizeSettings(settings);
    this.ambience?.setVolume(this.settings.volume, this.settings.mute);
    this.rig?.applySettings(this.settings);
    if (this.sim) this.sim.speedMultiplier = this.settings.speedMultiplier;
    const device = detectDevice();
    const tier = resolveTier(this.settings, device);
    if (tier !== this.quality.tier && this.initialised) {
      // A tier change reshapes the world, so we persist the choice and reload the run deterministically.
      this.quality = qualityFor(tier, device);
      this.store.patchDiag({ quality: tier });
      this.rebuildForQuality();
    }
  }

  private rebuildForQuality() {
    // Recreate the graphics pipeline only, keeping the run's progression: used when the player
    // picks a different graphics tier on a live device.
    this.rebuildCount++;
    if (this.rebuildCount > 1) {
      this.store.setError("Change graphics settings from the main menu to apply them on this device.");
      return;
    }
    const scene = new THREE.Scene();
    const prev = this.scene;
    // detach gameplay objects, rebuild terrain/forest/snake with the new density
    this.scene = scene;
    scene.background = prev.background;
    scene.fog = prev.fog;
    scene.environment = prev.environment;
    scene.environmentIntensity = prev.environmentIntensity;
    if (this.sun) scene.add(this.sun, this.sun.target);
    if (this.sky) scene.add(this.sky);
    this.terrain?.dispose?.();
    this.forest?.dispose?.();
    this.snakeMesh?.dispose?.();
    this.terrain = new TerrainMesh(this.world, { tex: this.quality.groundTex, aniso: this.quality.aniso });
    this.forest = new Forest(this.world, { tex: this.quality.groundTex, aniso: this.quality.aniso, shadows: this.quality.shadows, view: this.quality.view });
    this.snakeMesh = new SnakeMesh({ tex: this.quality.snakeTex, aniso: this.quality.aniso, radial: this.quality.snakeRadial, rich: this.quality.richMaterials });
    this.snakeMesh.update(this.sim, 0.016);
    scene.add(this.terrain.group, this.forest.group, this.snakeMesh.group);
    if (this.prey) scene.add(this.prey.group);
    this.store.patchDiag({ quality: this.quality.tier });
  }
  private rebuildCount = 0;

  // ------------------------------------------------------------------ main loop
  private loop = (now: number) => {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    // a tab that was backgrounded can hand us a multi-second dt; clamp before it reaches the sim
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    this.step(dt, rawDt);
  };

  /** One simulation + render step. Public so automated tests can drive the game deterministically. */
  step(dt: number, rawDt = dt, render = true) {
    if (!this.alive || !this.initialised) return;
    const phase = this.store.getSnapshot().phase;
    this.time += dt;
    const input = this.input;
    if (input.pausePressed) {
      input.pausePressed = false;
      if (phase === "playing") this.setPaused(true);
      else if (phase === "paused") this.setPaused(false);
    }
    let sensing = false;
    if (phase === "playing") {
      this.timeAlive += dt;
      const yaw = this.rig.yaw;
      const fx = Math.cos(yaw), fz = Math.sin(yaw);
      const rx = -Math.sin(yaw), rz = Math.cos(yaw);
      let mx = input.moveX, my = input.moveY;
      if (this.settings.invertStick) my = -my;
      const mag = Math.hypot(mx, my);
      if (mag > 1) {
        mx /= mag;
        my /= mag;
      }
      const moveF = my;
      const strike = input.strikePressed;
      input.strikePressed = false;
      const wasStriking = this.sim.strikeT >= 0;
      this.sim.update(dt, { dirX: fx * my + rx * mx, dirZ: fz * my + rz * mx, sprint: input.sprint, strike });
      if (!wasStriking && this.sim.strikeT >= 0) this.rig.strikePunch();
      sensing = input.senseHeld;
      this.handleEating();
      const drain = (input.sprint && this.sim.speed > 2 ? 1.85 : 1.1) * (sensing ? 1.1 : 1);
      this.hunger = Math.max(0, this.hunger - drain * dt);
      if (this.hunger <= 0) this.health = Math.max(0, this.health - 4 * dt);
      else if (this.hunger > 45) this.health = Math.min(100, this.health + 2.5 * dt);
      this.objectives.update(dt, this.sim, this.eaten, this.timeAlive);
      if (this.health <= 0) {
        this.finishRun();
        return;
      }
      this.rig.update(dt, this.sim, input.lookDX * this.settings.sensitivity, input.lookDY * this.settings.sensitivity * (this.settings.invertY ? -1 : 1), moveF, this.time);
      // footstep-ish tail drag audio pulse while moving
      this.walkTimer -= dt;
      if (this.sim.speed > 0.8 && this.walkTimer <= 0) {
        this.walkTimer = 0.34 / Math.max(0.6, this.sim.speed / 2);
        this.ambience.rustle(this.sim.speed / this.sim.maxSpeed);
      }
    } else if (phase === "menu" || phase === "dead") {
      this.sim.update(dt, { dirX: 0, dirZ: 0, sprint: false, strike: false });
      this.menuCamera(dt);
    } else if (phase === "paused") {
      // frozen world: nothing advances except camera smoothing for resize events
    }
    input.lookDX = 0;
    input.lookDY = 0;

    if (phase !== "paused") this.updateWorldVisuals(dt, sensing);
    if (render) {
      this.renderer.render(this.scene, this.camera);
      this.adaptResolution(rawDt);
    }
    this.hudTimer += rawDt;
    if (this.hudTimer > 0.1) {
      this.hudTimer = 0;
      this.pushHud(false, sensing);
    }
    this.diagTimer += rawDt;
    if (this.diagTimer > 0.5) {
      this.diagTimer = 0;
      const info = this.renderer.info.render;
      this.store.patchDiag(
        {
          fps: Math.round(this.fps || 60),
          pixelRatio: Number(this.pixelRatio.toFixed(2)),
          drawCalls: info.calls,
          triangles: info.triangles,
        },
        false
      );
    }
  }

  private finishRun() {
    const snap = this.store.getSnapshot();
    const save: SaveData = {
      ...snap.save,
      bestLength: Math.max(snap.save.bestLength, this.sim.length),
      bestScore: Math.max(snap.save.bestScore, this.score),
      totalEaten: snap.save.totalEaten + this.eaten,
      hunts: snap.save.hunts + 1,
      objectivesCompleted: snap.save.objectivesCompleted + this.objectives.completedCount(),
    };
    this.store.setSave(save);
    this.store.setPhase("dead");
    this.store.setPendingStart(false);
    this.pushHud(true);
    this.ambience?.deathCue();
  }

  private adaptResolution(rawDt: number) {
    this.frameTimes.push(rawDt);
    this.perfAccum.frames++;
    this.perfAccum.ms += rawDt * 1000;
    if (this.perfAccum.frames >= 40) {
      this.fps = 1000 / (this.perfAccum.ms / this.perfAccum.frames);
      this.perfAccum.frames = 0;
      this.perfAccum.ms = 0;
    }
    if (this.frameTimes.length < 45) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const cap = this.quality.pixelRatioCap;
    const dpr = window.devicePixelRatio || 1;
    this.uprCooldown = Math.max(0, this.uprCooldown - 1);
    // NOTE: the previous build compared against 1/fps-style thresholds that were inverted, so the
    // controller fought itself and oscillated. Compare raw frame times against the tier budget.
    const budget = this.quality.targetFrame;
    if (avg > budget * 1.55 && this.pixelRatio > 0.7 && this.uprCooldown === 0) {
      this.setRatio(this.pixelRatio - 0.15);
      this.uprCooldown = 3;
    } else if (avg < budget * 0.7 && this.pixelRatio < Math.min(cap, dpr) && this.uprCooldown === 0) {
      this.setRatio(Math.min(Math.min(cap, dpr), this.pixelRatio + 0.1));
      this.uprCooldown = 6;
    }
  }

  private setRatio(r: number) {
    this.pixelRatio = clamp(r, 0.6, 3);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private menuCamera(dt: number) {
    const s = this.sim;
    if (!s || !this.rig) return;
    this.menuYaw += dt * 0.18;
    const k = s.k;
    const tx = s.cx[0] + s.tx[0] * 0.12, ty = s.cy[0] + 0.03, tz = s.cz[0] + s.tz[0] * 0.12;
    const d = 1.55 * k;
    const h = 0.62 * k + Math.sin(this.time * 0.3) * 0.08;
    const cx = tx + Math.cos(this.menuYaw) * d;
    const cz = tz + Math.sin(this.menuYaw) * d;
    const g = this.world.groundHeight(cx, cz);
    this.camera.position.set(cx, Math.max(ty + h, g + 0.35), cz);
    this.camera.lookAt(tx, ty - 0.06 * k, tz);
    if (Math.abs(this.camera.fov - 46) > 0.01) {
      this.camera.fov = 46;
      this.camera.updateProjectionMatrix();
    }
    this.rig.yaw = Math.atan2(s.fwdZ, s.fwdX);
    this.rig.syncFromCamera(this.camera.position, this.tmpV2.set(tx, ty, tz));
  }

  private handleEating() {
    const s = this.sim;
    let prey: Prey | null = null;
    if (s.strikeT >= 0.28 && s.strikeT < 0.68) prey = this.prey.hitTest(s.tipX, s.tipY, s.tipZ, 0.3 * s.k + 0.12);
    else if (s.speed > 0.2) prey = this.prey.hitTest(s.tipX, s.tipY, s.tipZ, 0.045);
    if (!prey) {
      const food = this.food?.tryCollect(s.tipX, s.tipY, s.tipZ);
      if (!food) return;
      s.grow(food.grow, 0.18);
      this.hunger = Math.min(100, this.hunger + food.hunger);
      this.health = Math.min(100, this.health + food.health);
      this.score += food.points;
      const label = food.kind === "golden" ? "Golden fruit" : food.kind === "berry" ? "Forest berries" : "Wild apple";
      this.message = `+${food.points}  ${label}`;
      this.messageId++;
      this.ambience.gulp();
      return;
    }
    prey.swallow(this.tmpV.set(s.tipX, s.tipY, s.tipZ));
    this.ambience.gulp();
    s.grow(prey.def.grow, prey.def.hitR * 3);
    this.hunger = Math.min(100, this.hunger + prey.def.food);
    this.health = Math.min(100, this.health + 8);
    this.score += prey.def.points;
    this.eaten++;
    const names: Record<string, string> = { mouse: "Field mouse", frog: "Tree frog", rabbit: "Wild rabbit", quail: "Quail", lizard: "Skink" };
    this.message = `+${prey.def.points}  ${names[prey.kind]} devoured`;
    this.messageId++;
    this.objectives.onEat(prey.kind, this.sim.length, this.timeAlive, this.health, this.score);
    if (this.objectives.justCompleted) {
      this.message = `Objective complete — ${this.objectives.justCompleted}`;
      this.messageId++;
      this.score += 50;
    }
  }

  private updateWorldVisuals(dt: number, sensing = false) {
    const s = this.sim;
    const px = s.cx[0], pz = s.cz[0];
    this.snakeMesh.update(s, dt);
    if (this.fillLight) this.fillLight.position.set(px, s.cy[0] + 4.2, pz);
    this.prey.update(this.store.getSnapshot().phase === "paused" ? 0 : dt, px, pz, s.speed, this.time, sensing || this.input.senseHeld, this.camera.position, 85 * this.quality.view);
    this.food?.update(this.store.getSnapshot().phase === "playing" ? dt : 0, px, pz, 85 * this.quality.view);
    this.terrain.update(px, pz, this.time);
    this.forest.update(px, pz, this.time);
    this.ambience.update(dt, px, s.cy[0], pz, this.time);

    this.sky.position.copy(this.camera.position);
    const target = this.tmpV.set(px, s.cy[0], pz);
    if (this.sunBasis) {
      const { x: lx, y: ly } = this.sunBasis;
      const texel = (2 * this.quality.shadowExtent) / this.quality.shadowMap;
      const ax = target.dot(lx), ay = target.dot(ly);
      target.addScaledVector(lx, Math.round(ax / texel) * texel - ax).addScaledVector(ly, Math.round(ay / texel) * texel - ay);
      this.sun.target.position.copy(target);
      this.sun.position.copy(target).addScaledVector(SUN_DIR, 95);
      this.sun.target.updateMatrixWorld();
    }
    const underwater = this.camera.position.y < WATER_LEVEL && terrainHeight(this.camera.position.x, this.camera.position.z) < WATER_LEVEL;
    (this.scene.fog as THREE.FogExp2).density = underwater ? 0.09 : this.baseFog;
  }

  private pushHud(force: boolean, sensing = false) {
    if (!this.alive) return;
    void force;
    const s = this.sim;
    const phase = this.store.getSnapshot().phase;
    let bearing: number | null = null;
    let dist = 0;
    if (sensing && phase === "playing") {
      const n = this.prey.nearest(s.cx[0], s.cz[0]);
      if (n) {
        const ang = Math.atan2(n.p.z - s.cz[0], n.p.x - s.cx[0]);
        let d = ang - this.rig.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        bearing = d;
        dist = n.d;
      }
    }
    const heading = Math.atan2(s.fwdZ, s.fwdX);
    let compass = heading - this.rig.yaw;
    compass = Math.atan2(Math.sin(compass), Math.cos(compass));
    const growth = growthFor(s.length);
    const obj = this.objectives.current;
    const snap = this.store.getSnapshot();
    const hud: HudState = {
      phase,
      hunger: this.hunger,
      health: this.health,
      stamina: s.stamina,
      length: s.length,
      score: this.score,
      eaten: this.eaten,
      speed: s.speed,
      maxSpeed: s.maxSpeed,
      sensing,
      preyBearing: bearing,
      preyDist: dist,
      message: this.message,
      messageId: this.messageId,
      fps: this.fps,
      inWater: s.inWater,
      timeAlive: this.timeAlive,
      growth,
      objective: obj,
      region: snap.region,
      compass,
      bestLength: snap.save.bestLength,
      bestScore: snap.save.bestScore,
      strikeReady: s.strikeCooldown <= 0.02,
      lookActive: this.rig.lookActive,
      savedAt: snap.save.totalEaten,
    };
    this.store.setHud(hud);
  }

  // ------------------------------------------------------------------ teardown
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    document.removeEventListener("visibilitychange", this.onVis);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.kb?.dispose();
    this.ambience?.dispose?.();
    this.prey?.dispose?.();
    this.food?.dispose?.();
    this.forest?.dispose?.();
    this.terrain?.dispose?.();
    this.snakeMesh?.dispose?.();
    this.rig?.dispose?.();
    if (this.fillLight) this.scene.remove(this.fillLight);
    this.renderer?.dispose();
    this.scene.clear();
  }
}

/** Growth ladder shared by the HUD and the rules (metres of body length). */
export const GROWTH_STAGES = [
  { at: 0, title: "Hatchling" },
  { at: 3.2, title: "Juvenile" },
  { at: 4.0, title: "Young Constrictor" },
  { at: 5.0, title: "Huntress" },
  { at: 6.0, title: "Apex Predator" },
  { at: 7.0, title: "Realm Serpent" },
] as const;

export function growthFor(length: number) {
  let level = 0;
  for (let i = 0; i < GROWTH_STAGES.length; i++) if (length >= GROWTH_STAGES[i].at) level = i;
  const next = GROWTH_STAGES[Math.min(level + 1, GROWTH_STAGES.length - 1)];
  const cur = GROWTH_STAGES[level];
  const span = Math.max(0.001, next.at - cur.at);
  const progress = level >= GROWTH_STAGES.length - 1 ? 1 : clamp((length - cur.at) / span, 0, 1);
  return { level, title: cur.title, progress, remaining: Math.max(0, next.at - length) };
}

export { OBJECTIVE_DEFS };
