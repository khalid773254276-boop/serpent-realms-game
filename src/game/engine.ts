// Game engine: renderer, scene assembly, main loop, game rules, adaptive quality. Android-WebView friendly.
import * as THREE from "three";
import { World, WATER_LEVEL, SPAWN, terrainHeight } from "./world";
import { SnakeSim } from "./snakeSim";
import { SnakeMesh } from "./snakeMesh";
import { TerrainMesh } from "./terrainMesh";
import { Forest } from "./forest";
import { PreyManager, Prey } from "./prey";
import { CameraRig } from "./cameraRig";
import { Ambience } from "./ambience";
import { createSky, createEnvironment, SUN_DIR, FOG_COLOR } from "./sky";
import { InputState, createInput, bindKeyboard } from "./input";
import { clamp } from "./noise";

export type Phase = "loading" | "menu" | "playing" | "paused" | "dead";

export interface HudState {
  phase: Phase;
  hunger: number;
  health: number;
  stamina: number;
  length: number;
  score: number;
  eaten: number;
  speed: number;
  sensing: boolean;
  preyBearing: number | null; // radians relative to camera forward (0 = ahead, + = right)
  preyDist: number;
  message: string;
  messageId: number;
  fps: number;
  inWater: boolean;
  timeAlive: number;
}

export interface EngineHooks {
  onProgress: (p: number, label: string) => void;
  onHud: (s: HudState) => void;
  onError: (msg: string) => void;
}

export interface Quality {
  mobile: boolean;
  pixelRatioCap: number;
  shadowMap: number;
  shadowExtent: number;
  snakeTex: number;
  groundTex: number;
  worldDensity: number;
  aniso: number;
  view: number; // view-distance scale for vegetation
}

export function detectQuality(): Quality {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(ua) || (matchMedia && matchMedia("(pointer: coarse)").matches);
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8;
  const low = mobile && mem <= 4;
  if (!mobile) return { mobile, pixelRatioCap: 2, shadowMap: 2048, shadowExtent: 30, snakeTex: 1024, groundTex: 512, worldDensity: 1, aniso: 8, view: 1 };
  if (low) return { mobile, pixelRatioCap: 1.25, shadowMap: 1024, shadowExtent: 22, snakeTex: 768, groundTex: 256, worldDensity: 0.5, aniso: 2, view: 0.6 };
  return { mobile, pixelRatioCap: 1.5, shadowMap: 1024, shadowExtent: 26, snakeTex: 1024, groundTex: 512, worldDensity: 0.7, aniso: 4, view: 0.72 };
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 16));

export class GameEngine {
  renderer!: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.08, 600);
  world!: World;
  sim!: SnakeSim;
  snakeMesh!: SnakeMesh;
  terrain!: TerrainMesh;
  forest!: Forest;
  prey!: PreyManager;
  rig!: CameraRig;
  ambience!: Ambience;
  sun!: THREE.DirectionalLight;
  sky!: THREE.Mesh;
  input: InputState = createInput();
  touch = { moveX: 0, moveY: 0, sprint: false, sense: false };
  quality: Quality;
  phase: Phase = "loading";
  private kb!: ReturnType<typeof bindKeyboard>;
  private raf = 0;
  private last = 0;
  private time = 0;
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private fps = 60;
  private hudTimer = 0;
  private disposed = false;

  // rules
  hunger = 100;
  health = 100;
  score = 0;
  eaten = 0;
  timeAlive = 0;
  __refreshInput() { this.kb?.recompute(); }
  private message = "";
  private messageId = 0;
  private menuYaw = 0.6;
  private baseFog = 0.0105;

  constructor(private canvas: HTMLCanvasElement, private hooks: EngineHooks) {
    this.quality = detectQuality();
  }

  async init() {
    const q = this.quality;
    const { onProgress } = this.hooks;
    onProgress(0.02, "Preparing renderer");
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: !q.mobile || q.pixelRatioCap < 2, powerPreference: "high-performance", alpha: false, stencil: false });
    this.renderer = renderer;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, q.pixelRatioCap);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.52;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.hooks.onError("Graphics context lost. Please reload."); });

    this.scene.background = FOG_COLOR.clone();
    this.baseFog = q.mobile ? 0.0072 : 0.0062;
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, this.baseFog);
    this.sky = createSky();
    this.scene.add(this.sky);
    this.scene.environment = createEnvironment(renderer);
    this.scene.environmentIntensity = 1.1;

    const hemi = new THREE.HemisphereLight(0xd9edff, 0x82945b, 2.05);
    this.scene.add(hemi);
    // Low-cost ambient fill keeps the snake readable under dense canopy shadows.
    this.scene.add(new THREE.AmbientLight(0xb8c9a4, 0.42));
    const sun = new THREE.DirectionalLight(0xfff3dc, 3.8);
    sun.castShadow = true;
    // Lift shadowed forest detail without removing contact shadows.
    sun.shadow.intensity = 0.68;
    sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
    const e = q.shadowExtent;
    Object.assign(sun.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 1, far: 220 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    await nextFrame();

    onProgress(0.1, "Shaping the land");
    await nextFrame();
    this.world = new World(q.worldDensity);
    onProgress(0.2, "Raising terrain");
    await nextFrame();
    this.terrain = new TerrainMesh(this.world, { tex: q.groundTex, aniso: q.aniso });
    this.scene.add(this.terrain.group);
    onProgress(0.4, "Growing the forest");
    await nextFrame();
    this.forest = new Forest(this.world, { tex: q.groundTex, aniso: q.aniso, shadows: true, view: q.view });
    this.scene.add(this.forest.group);
    onProgress(0.7, "Weaving scales");
    await nextFrame();
    this.sim = new SnakeSim(this.world, SPAWN.x, SPAWN.z, -0.9);
    this.snakeMesh = new SnakeMesh({ tex: q.snakeTex, aniso: q.aniso });
    this.scene.add(this.snakeMesh.group);
    this.snakeMesh.update(this.sim, 0.016);
    onProgress(0.85, "Releasing wildlife");
    await nextFrame();
    this.prey = new PreyManager(this.world);
    this.scene.add(this.prey.group);
    this.ambience = new Ambience(this.world, q.mobile ? 0.5 : 1);
    this.scene.add(this.ambience.group);
    this.rig = new CameraRig(this.camera, this.world);
    this.rig.snap(this.sim);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.kb = bindKeyboard(this.input, this.touch);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVis);
    onProgress(0.95, "Warming up shaders");
    await nextFrame();
    this.updateWorldVisuals(0.016);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    onProgress(1, "Ready");
    this.phase = "menu";
    this.pushHud(true);
    this.last = performance.now();
    // ?manual=1 disables the internal rAF loop so automated tests can call step() deterministically
    if (!/[?&]manual=1/.test(location.search)) this.raf = requestAnimationFrame(this.loop);
  }

  private onResize = () => {
    if (!this.renderer) return;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  };
  private onVis = () => {
    if (document.hidden && this.phase === "playing") this.setPaused(true);
    this.last = performance.now();
  };

  startGame() {
    this.resetRun();
    this.phase = "playing";
    this.rig.snap(this.sim);
    this.pushHud(true);
  }

  resetRun() {
    this.hunger = 100;
    this.health = 100;
    this.score = 0;
    this.eaten = 0;
    this.timeAlive = 0;
    this.sim.reset(SPAWN.x, SPAWN.z, -0.9);
    this.rig.yaw = Math.atan2(this.sim.fwdZ, this.sim.fwdX);
  }

  restart() {
    this.resetRun();
    this.phase = "playing";
    this.rig.snap(this.sim);
    this.pushHud(true);
  }

  setPaused(p: boolean) {
    if (p && this.phase === "playing") this.phase = "paused";
    else if (!p && this.phase === "paused") this.phase = "playing";
    this.pushHud(true);
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(rawDt, 0.05);
    this.step(dt, rawDt);
  };

  /** One simulation + render step. Public so automated tests can drive the game deterministically. */
  step(dt: number, rawDt = dt, render = true) {
    this.time += dt;
    const input = this.input;
    if (input.pausePressed) {
      input.pausePressed = false;
      if (this.phase === "playing") this.setPaused(true);
      else if (this.phase === "paused") this.setPaused(false);
    }
    let sensing = false;
    let moveF = 0;
    if (this.phase === "playing") {
      this.timeAlive += dt;
      // Movement is relative to the serpent's own heading, not the freely orbiting camera.
      // This keeps manual camera look independent from steering and prevents follow feedback.
      const yaw = this.sim.heading;
      const fx = Math.cos(yaw), fz = Math.sin(yaw);
      const rx = -Math.sin(yaw), rz = Math.cos(yaw);
      // keep the stick magnitude (clamped), allow analogue speed
      let mx = input.moveX, my = input.moveY;
      const mag = Math.hypot(mx, my);
      if (mag > 1) { mx /= mag; my /= mag; }
      moveF = my;
      const strike = input.strikePressed;
      input.strikePressed = false;
      const wasStriking = this.sim.strikeT >= 0;
      this.sim.update(dt, { dirX: fx * my + rx * mx, dirZ: fz * my + rz * mx, sprint: input.sprint, strike });
      if (!wasStriking && this.sim.strikeT >= 0) this.rig.strikePunch();
      sensing = input.senseHeld;
      this.handleEating();
      // survival
      const drain = (input.sprint && this.sim.speed > 2 ? 1.9 : 1.15) * (sensing ? 1.1 : 1);
      this.hunger = Math.max(0, this.hunger - drain * dt);
      // Hunger is a resource meter only; starvation never damages health or ends a run.
      if (this.hunger > 45) this.health = Math.min(100, this.health + 2.5 * dt);
      this.rig.update(dt, this.sim, input.lookDX, input.lookDY, moveF, this.time);
    } else if (this.phase === "menu" || this.phase === "dead") {
      this.sim.update(dt, { dirX: 0, dirZ: 0, sprint: false, strike: false });
      this.menuCamera(dt);
    } else if (this.phase === "paused") {
      // frozen world
    }
    input.lookDX = 0;
    input.lookDY = 0;

    if (this.phase !== "paused") this.updateWorldVisuals(dt, sensing);
    if (render) this.renderer.render(this.scene, this.camera);
    else return;

    // adaptive resolution (keeps Android devices smooth)
    this.frameTimes.push(rawDt);
    if (this.frameTimes.length >= 45) {
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      this.fps = 1 / avg;
      this.frameTimes.length = 0;
      const cap = this.quality.pixelRatioCap;
      const dpr = window.devicePixelRatio || 1;
      if (avg > 0.026 && this.pixelRatio > 0.7) this.setRatio(this.pixelRatio - 0.15);
      else if (avg < 0.0145 && this.pixelRatio < Math.min(cap, dpr)) this.setRatio(Math.min(Math.min(cap, dpr), this.pixelRatio + 0.1));
    }
    this.hudTimer += rawDt;
    if (this.hudTimer > 0.1) { this.hudTimer = 0; this.pushHud(false, sensing); }
  }

  private setRatio(r: number) {
    this.pixelRatio = clamp(r, 0.6, 3);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private menuCamera(dt: number) {
    const s = this.sim;
    this.menuYaw += dt * 0.22;
    const k = s.k;
    const tx = s.cx[0] + s.tx[0] * 0.15, ty = s.cy[0] + 0.02, tz = s.cz[0] + s.tz[0] * 0.15;
    const d = 1.7 * k;
    const h = 0.8 * k + Math.sin(this.time * 0.3) * 0.1;
    const cx = tx + Math.cos(this.menuYaw) * d;
    const cz = tz + Math.sin(this.menuYaw) * d;
    const g = this.world.groundHeight(cx, cz);
    this.camera.position.set(cx, Math.max(ty + h, g + 0.35), cz);
    this.camera.lookAt(tx, ty - 0.12 * k, tz);
    if (this.camera.fov !== 42) { this.camera.fov = 42; this.camera.updateProjectionMatrix(); }
    this.rig.yaw = Math.atan2(s.fwdZ, s.fwdX);
  }

  private handleEating() {
    const s = this.sim;
    let prey: Prey | null = null;
    if (s.strikeT >= 0.3 && s.strikeT < 0.66) prey = this.prey.hitTest(s.tipX, s.tipY, s.tipZ, 0.3 * s.k + 0.1);
    else if (s.speed > 0.2) prey = this.prey.hitTest(s.tipX, s.tipY, s.tipZ, 0.04); // brushing past prey also catches it
    if (!prey) return;
    prey.swallow(new THREE.Vector3(s.tipX, s.tipY, s.tipZ));
    this.ambience.emit(s.tipX, s.tipY, s.tipZ);
    s.grow(prey.def.grow, prey.def.hitR * 3);
    this.hunger = Math.min(100, this.hunger + prey.def.food);
    this.health = Math.min(100, this.health + 8);
    this.score += prey.def.points;
    this.eaten++;
    const names = { mouse: "Field mouse", frog: "Tree frog", rabbit: "Wild rabbit", apple: "Wild apple" } as const;
    this.message = `+${prey.def.points}  ${names[prey.kind]} devoured`;
    this.messageId++;
  }

  private tmpV = new THREE.Vector3();
  private updateWorldVisuals(dt: number, sensing = false) {
    const s = this.sim;
    const px = s.cx[0], pz = s.cz[0];
    this.snakeMesh.update(s, dt);
    this.prey.update(this.phase === "paused" ? 0 : dt, px, pz, s.speed, this.time, sensing || this.input.senseHeld, this.camera.position, 85 * this.quality.view);
    this.terrain.update(px, pz, this.time);
    this.forest.update(px, pz, this.time);
    this.ambience.update(dt, px, s.cy[0], pz, this.time);

    // sky follows camera
    this.sky.position.copy(this.camera.position);
    // sun shadow frustum follows the snake with texel snapping to remove shimmer
    const target = this.tmpV.set(px, s.cy[0], pz);
    const lz = SUN_DIR;
    const lx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lz).normalize();
    const ly = new THREE.Vector3().crossVectors(lz, lx);
    const texel = (2 * this.quality.shadowExtent) / this.quality.shadowMap;
    const ax = target.dot(lx), ay = target.dot(ly);
    target.addScaledVector(lx, Math.round(ax / texel) * texel - ax).addScaledVector(ly, Math.round(ay / texel) * texel - ay);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(lz, 100);
    this.sun.target.updateMatrixWorld();

    // underwater tint when the camera dips below the water line
    const underwater = this.camera.position.y < WATER_LEVEL && terrainHeight(this.camera.position.x, this.camera.position.z) < WATER_LEVEL;
    (this.scene.fog as THREE.FogExp2).density = underwater ? 0.014 : this.baseFog;
  }

  private pushHud(force: boolean, sensing = false) {
    void force;
    const s = this.sim;
    let bearing: number | null = null;
    let dist = 0;
    if (sensing && this.phase === "playing") {
      const n = this.prey.nearest(s.cx[0], s.cz[0]);
      if (n) {
        const ang = Math.atan2(n.p.z - s.cz[0], n.p.x - s.cx[0]);
        let d = ang - this.rig.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        bearing = d;
        dist = n.d;
      }
    }
    this.hooks.onHud({
      phase: this.phase,
      hunger: this.hunger,
      health: this.health,
      stamina: s.stamina,
      length: s.length,
      score: this.score,
      eaten: this.eaten,
      speed: s.speed,
      sensing,
      preyBearing: bearing,
      preyDist: dist,
      message: this.message,
      messageId: this.messageId,
      fps: this.fps,
      inWater: s.inWater,
      timeAlive: this.timeAlive,
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVis);
    this.kb?.dispose();
    this.renderer?.dispose();
  }
}
