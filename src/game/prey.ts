// Prey animals (field mouse, tree frog, rabbit): procedural meshes, flee/wander AI, ground-following.
import * as THREE from "three";
import { World, PLAY_RADIUS, POND, WATER_LEVEL } from "./world";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { tileFbm, tileNoise, clamp } from "./noise";

import { PREY_KINDS as KINDS, type PreyKind, type KindDef } from "./preyKinds";

export type { PreyKind, KindDef } from "./preyKinds";
export { PREY_KINDS as KINDS, preyValueTable } from "./preyKinds";

function dataTexture(w: number, h: number, fn: (u: number, v: number) => [number, number, number]) {
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x / w, y / h);
    const i = (y * w + x) * 4;
    d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let shared: {
  sphere: THREE.SphereGeometry; cone: THREE.ConeGeometry;
  mouseMat: THREE.MeshStandardMaterial; rabbitMat: THREE.MeshStandardMaterial; frogMat: THREE.MeshStandardMaterial;
  pinkMat: THREE.MeshStandardMaterial; eyeMat: THREE.MeshStandardMaterial; goldEye: THREE.MeshStandardMaterial; whiteMat: THREE.MeshStandardMaterial; bellyMat: THREE.MeshStandardMaterial;
  ringTex: THREE.CanvasTexture;
} | null = null;

function getShared() {
  if (shared) return shared;
  const fur = (r: number, g: number, b: number, seed: number) =>
    dataTexture(128, 128, (u, v) => {
      const n = tileFbm(u * 6, v * 6, 6, 3, seed);
      const strand = tileNoise(u * 90, v * 16, 90, seed + 3, 16);
      const k = 0.65 + n * 0.5 + (strand - 0.5) * 0.35;
      return [r * k, g * k, b * k];
    });
  const frogSkin = dataTexture(128, 128, (u, v) => {
    const n = tileFbm(u * 5, v * 5, 5, 3, 91);
    const spot = tileNoise(u * 9, v * 9, 9, 7) > 0.72 ? 0.45 : 1;
    const k = (0.75 + n * 0.5) * spot;
    return [0.2 * k, 0.5 * k, 0.15 * k];
  });
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const c = cv.getContext("2d")!;
  const g = c.createRadialGradient(64, 64, 20, 64, 64, 62);
  g.addColorStop(0, "rgba(255,230,140,0)");
  g.addColorStop(0.6, "rgba(255,225,120,0.15)");
  g.addColorStop(0.85, "rgba(255,230,140,0.95)");
  g.addColorStop(1, "rgba(255,230,140,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const ringTex = new THREE.CanvasTexture(cv);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  shared = {
    sphere: new THREE.SphereGeometry(1, 16, 12),
    cone: new THREE.ConeGeometry(1, 1, 10),
    mouseMat: new THREE.MeshStandardMaterial({ map: fur(0.52, 0.42, 0.32, 3), roughness: 0.95 }),
    rabbitMat: new THREE.MeshStandardMaterial({ map: fur(0.62, 0.5, 0.36, 8), roughness: 0.97 }),
    frogMat: new THREE.MeshStandardMaterial({ map: frogSkin, roughness: 0.32, metalness: 0 }),
    pinkMat: new THREE.MeshStandardMaterial({ color: 0xc98b86, roughness: 0.7 }),
    eyeMat: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.1, metalness: 0.2 }),
    goldEye: new THREE.MeshStandardMaterial({ color: 0xd8a020, roughness: 0.2 }),
    whiteMat: new THREE.MeshStandardMaterial({ color: 0xf2eee6, roughness: 1 }),
    bellyMat: new THREE.MeshStandardMaterial({ color: 0xcfd8a8, roughness: 0.4 }),
    ringTex,
  };
  return shared;
}

function ell(parent: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(getShared().sphere, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  parent.add(m);
  return m;
}

function buildMesh(kind: PreyKind): THREE.Group {
  const s = getShared();
  const g = new THREE.Group();
  if (kind === "mouse") {
    ell(g, s.mouseMat, 0.045, 0.04, 0.085, 0, 0.045, 0);
    ell(g, s.mouseMat, 0.032, 0.03, 0.045, 0, 0.05, 0.085); // head
    const nose = new THREE.Mesh(s.cone, s.mouseMat);
    nose.scale.set(0.02, 0.05, 0.02); nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.046, 0.14); nose.castShadow = true;
    g.add(nose);
    ell(g, s.pinkMat, 0.012, 0.012, 0.01, 0, 0.048, 0.168);
    for (const sd of [-1, 1]) {
      ell(g, s.pinkMat, 0.022, 0.024, 0.005, sd * 0.03, 0.082, 0.07, 0, sd * 0.5, 0);
      ell(g, s.eyeMat, 0.007, 0.007, 0.007, sd * 0.025, 0.06, 0.105);
      ell(g, s.mouseMat, 0.012, 0.016, 0.03, sd * 0.032, 0.012, 0.04);
    }
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.009, 0.14, 6), s.pinkMat);
    tail.rotation.x = Math.PI / 2 - 0.3; tail.position.set(0, 0.04, -0.15); tail.castShadow = true;
    g.add(tail);
  } else if (kind === "frog") {
    ell(g, s.frogMat, 0.05, 0.04, 0.065, 0, 0.045, 0);
    ell(g, s.bellyMat, 0.04, 0.025, 0.05, 0, 0.025, 0.005);
    ell(g, s.frogMat, 0.035, 0.028, 0.04, 0, 0.055, 0.055);
    for (const sd of [-1, 1]) {
      ell(g, s.goldEye, 0.013, 0.013, 0.013, sd * 0.026, 0.085, 0.06);
      ell(g, s.eyeMat, 0.006, 0.01, 0.006, sd * 0.026, 0.087, 0.071);
      ell(g, s.frogMat, 0.016, 0.022, 0.05, sd * 0.055, 0.03, -0.02, 0, sd * 0.2, 0);
      ell(g, s.frogMat, 0.01, 0.01, 0.04, sd * 0.065, 0.012, 0.03);
    }
  } else if (kind === "quail") {
    // plump body, small head, short tail, folded wing suggestion
    ell(g, s.rabbitMat, 0.075, 0.075, 0.11, 0, 0.11, 0);
    ell(g, s.whiteMat, 0.05, 0.045, 0.06, 0, 0.1, -0.02);
    ell(g, s.mouseMat, 0.042, 0.042, 0.042, 0, 0.185, 0.085);
    const beak = new THREE.Mesh(s.cone, s.goldEye);
    beak.scale.set(0.018, 0.045, 0.018); beak.rotation.x = Math.PI / 2; beak.position.set(0, 0.18, 0.13); g.add(beak);
    for (const sd of [-1, 1]) {
      ell(g, s.eyeMat, 0.011, 0.011, 0.011, sd * 0.028, 0.195, 0.1);
      ell(g, s.mouseMat, 0.03, 0.06, 0.11, sd * 0.062, 0.115, -0.005, 0.1, 0, sd * 0.2);
      ell(g, s.pinkMat, 0.006, 0.03, 0.006, sd * 0.012, 0.02, 0.02);
    }
    for (let i = 0; i < 3; i++) ell(g, s.mouseMat, 0.03, 0.006, 0.05, (i - 1) * 0.018, 0.16, -0.14 + i * 0.01, 0.5);
  } else if (kind === "lizard") {
    ell(g, s.frogMat, 0.035, 0.022, 0.075, 0, 0.026, 0);
    ell(g, s.frogMat, 0.026, 0.02, 0.034, 0, 0.032, 0.082);
    for (const sd of [-1, 1]) {
      ell(g, s.goldEye, 0.009, 0.009, 0.009, sd * 0.019, 0.044, 0.09);
      ell(g, s.frogMat, 0.03, 0.008, 0.02, sd * 0.045, 0.014, 0.03, 0, sd * 0.5, 0);
      ell(g, s.frogMat, 0.034, 0.009, 0.022, sd * 0.05, 0.014, -0.03, 0, sd * 0.9, 0);
    }
    const tail = new THREE.Mesh(s.cone, s.frogMat);
    tail.scale.set(0.014, 0.14, 0.014); tail.rotation.x = -Math.PI / 2; tail.position.set(0, 0.022, -0.14); g.add(tail);
  } else {
    ell(g, s.rabbitMat, 0.085, 0.08, 0.15, 0, 0.1, 0);
    ell(g, s.rabbitMat, 0.055, 0.052, 0.07, 0, 0.14, 0.15);
    ell(g, s.whiteMat, 0.04, 0.04, 0.04, 0, 0.12, -0.16);
    ell(g, s.rabbitMat, 0.034, 0.03, 0.04, 0, 0.12, 0.215);
    for (const sd of [-1, 1]) {
      ell(g, s.rabbitMat, 0.02, 0.1, 0.012, sd * 0.03, 0.24, 0.12, -0.2, 0, sd * 0.15);
      ell(g, s.pinkMat, 0.011, 0.08, 0.004, sd * 0.03, 0.24, 0.128, -0.2, 0, sd * 0.15);
      ell(g, s.eyeMat, 0.01, 0.012, 0.01, sd * 0.045, 0.155, 0.18);
      ell(g, s.rabbitMat, 0.04, 0.06, 0.1, sd * 0.07, 0.05, -0.06);
    }
  }
  return bake(g);
}

/** Merge all parts of an animal into one mesh per material (≈3 draw calls instead of ≈10) */
function bake(g: THREE.Group): THREE.Group {
  g.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  g.children.forEach((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrix);
    const arr = byMat.get(m.material as THREE.Material) ?? [];
    arr.push(geo);
    byMat.set(m.material as THREE.Material, arr);
  });
  const out = new THREE.Group();
  byMat.forEach((geos, mat) => {
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    out.add(mesh);
  });
  return out;
}

type AIState = "graze" | "wander" | "flee" | "eaten";

export class Prey {
  mesh: THREE.Group;
  x = 0; z = 0; y = 0;
  heading = Math.random() * Math.PI * 2;
  state: AIState = "graze";
  stateT = 1 + Math.random() * 3;
  speed = 0;
  hopPhase = Math.random() * 6;
  wanderTarget = new THREE.Vector2();
  eatenT = 0;
  swallowTo = new THREE.Vector3();
  marker: THREE.Sprite;
  def: KindDef;
  alive = true;
  /** the point this animal was placed at when the world was built: reset() returns it here */
  readonly spawnX: number;
  readonly spawnZ: number;

  constructor(public kind: PreyKind, x: number, z: number, world: World) {
    this.def = KINDS[kind];
    this.mesh = buildMesh(kind);
    this.x = x; this.z = z;
    this.spawnX = x; this.spawnZ = z;
    this.y = world.groundHeight(x, z);
    this.mesh.position.set(x, this.y, z);
    const mat = new THREE.SpriteMaterial({ map: getShared().ringTex, transparent: true, depthTest: false, depthWrite: false, opacity: 0, color: 0xffe28a, fog: false });
    this.marker = new THREE.Sprite(mat);
    this.marker.renderOrder = 20;
    this.marker.visible = false;
    this.mesh.add(this.marker);
  }

  update(dt: number, world: World, snakeX: number, snakeZ: number, snakeSpeed: number, time: number) {
    if (this.state === "eaten") {
      this.eatenT += dt / 0.22;
      const k = clamp(1 - this.eatenT, 0, 1);
      this.mesh.scale.setScalar(Math.max(0.001, k));
      this.mesh.position.lerp(this.swallowTo, 0.5);
      if (this.eatenT >= 1) this.alive = false;
      return;
    }
    const def = this.def;
    const dx = this.x - snakeX;
    const dz = this.z - snakeZ;
    const d = Math.hypot(dx, dz);
    const notice = def.notice * (snakeSpeed > 0.6 ? 1 : 0.55);
    if (d < notice && this.state !== "flee") { this.state = "flee"; this.stateT = 2.5; }
    this.stateT -= dt;

    let target = 0;
    if (this.state === "flee") {
      const away = Math.atan2(dz, dx);
      let diff = away - this.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += clamp(diff, -7 * dt, 7 * dt) + Math.sin(time * 5 + this.hopPhase) * 0.8 * dt;
      // Keep fleeing animals catchable: a modest advantage over the snake's current pace.
      // Sprint remains useful, while each species retains its own speed ceiling.
      target = Math.min(def.speed, Math.max(1.45, snakeSpeed * 1.12));
      if (d > notice * 1.8 && this.stateT < 0) { this.state = "graze"; this.stateT = 1.5 + Math.random() * 2; }
    } else if (this.state === "graze") {
      target = 0;
      if (this.stateT < 0) {
        this.state = "wander";
        this.stateT = 2 + Math.random() * 3;
        this.heading += (Math.random() - 0.5) * 3;
      }
    } else {
      target = def.speed * 0.2;
      this.heading += Math.sin(time * 0.7 + this.hopPhase) * 0.5 * dt;
      if (this.stateT < 0) { this.state = "graze"; this.stateT = 1 + Math.random() * 3; }
    }
    this.speed += (target - this.speed) * (1 - Math.exp(-8 * dt));

    // movement with hop gait
    let step = this.speed * dt;
    if (def.hop && this.speed > 0.1) {
      this.hopPhase += dt * (this.state === "flee" ? 5.5 : 3);
      const hop = Math.max(0, Math.sin(this.hopPhase));
      step *= 0.35 + hop * 1.3;
    } else this.hopPhase += dt * 0.5;
    const nx = this.x + Math.cos(this.heading) * step;
    const nz = this.z + Math.sin(this.heading) * step;
    const gh = world.groundHeight(nx, nz);
    const grade = (gh - this.y) / Math.max(step, 1e-4);
    const wet = gh < WATER_LEVEL + 0.15 && this.kind !== "frog";
    const frogDeep = this.kind === "frog" && gh < WATER_LEVEL - 0.3;
    if (step > 0 && (wet || frogDeep || grade > 1.4 || Math.hypot(nx, nz) > PLAY_RADIUS)) {
      this.heading += Math.PI * (0.5 + Math.random() * 0.5) * (Math.random() < 0.5 ? 1 : -1);
    } else {
      this.x = nx; this.z = nz;
    }
    const p = { x: this.x, z: this.z };
    if (world.resolveTrees(p, 0.1)) { this.x = p.x; this.z = p.z; this.heading += 0.8; }
    const g = world.groundHeight(this.x, this.z);
    let lift = 0;
    if (def.hop && this.speed > 0.1) lift = Math.max(0, Math.sin(this.hopPhase)) * (this.kind === "rabbit" ? 0.28 : 0.14);
    // quail burst into a short low flight when fleeing, which makes them a genuinely different catch
    if (def.flies && this.state === "flee" && this.speed > 0.5) {
      this.hopPhase += dt * 9;
      lift += Math.max(0, Math.sin(this.hopPhase)) * 0.85;
    }
    if (this.kind === "lizard" && this.speed < 0.05) {
      // lizards flatten out and bask, making them harder to spot against the litter
      this.hopPhase += dt * 0.6;
      lift += Math.abs(Math.sin(this.hopPhase * 0.4)) * 0.004;
    }
    this.y += (g + lift - this.y) * Math.min(1, dt * 25);
    this.mesh.position.set(this.x, this.y, this.z);
    this.mesh.rotation.y = -this.heading + Math.PI / 2;
    // pitch to follow terrain slope
    const ah = world.groundHeight(this.x + Math.cos(this.heading) * 0.15, this.z + Math.sin(this.heading) * 0.15);
    const bh = world.groundHeight(this.x - Math.cos(this.heading) * 0.15, this.z - Math.sin(this.heading) * 0.15);
    this.mesh.rotation.x = -Math.atan2(ah - bh, 0.3) + (def.hop ? Math.cos(this.hopPhase) * 0.2 * (this.speed > 0.1 ? 1 : 0) : 0);
    if (!def.hop && this.speed > 0.2) this.mesh.position.y += Math.abs(Math.sin(time * 18 + this.hopPhase)) * 0.008;
  }

  swallow(tip: THREE.Vector3) {
    this.state = "eaten";
    this.eatenT = 0;
    this.swallowTo.copy(tip);
    this.marker.visible = false;
  }
}

export class PreyManager {
  readonly group = new THREE.Group();
  list: Prey[] = [];
  /** animals that have been swallowed: recycled by reset() instead of being destroyed */
  private eaten: Prey[] = [];
  private respawnQueue: { t: number; kind: PreyKind }[] = [];

  constructor(private world: World) {
    (Object.keys(KINDS) as PreyKind[]).forEach((kind) => {
      for (let i = 0; i < KINDS[kind].count; i++) this.spawn(kind, 0, 0, kind === "mouse" ? 12 : 8, 100);
    });
  }

  private spawn(kind: PreyKind, cx: number, cz: number, minD: number, maxD: number) {
    const def = KINDS[kind];
    for (let tries = 0; tries < 60; tries++) {
      let x: number, z: number;
      if (kind === "frog") {
        const a = Math.random() * Math.PI * 2;
        const r = POND.r * (0.6 + Math.random() * 0.9);
        x = POND.x + Math.cos(a) * r; z = POND.z + Math.sin(a) * r;
      } else {
        const a = Math.random() * Math.PI * 2;
        const r = minD + Math.random() * (maxD - minD);
        x = cx + Math.cos(a) * r; z = cz + Math.sin(a) * r;
      }
      if (Math.hypot(x, z) > PLAY_RADIUS - 4) continue;
      const h = this.world.groundHeight(x, z);
      if (h < WATER_LEVEL + 0.2) continue;
      // habitat preference: open-ground animals spawn in glades, cover animals among trunks
      if (def.habitat === "open" && this.world.treeNearish(x, z, 2.2)) continue;
      if (def.habitat === "cover" && !this.world.treeNearish(x, z, 9)) continue;
      const pr = new Prey(kind, x, z, this.world);
      this.list.push(pr);
      this.group.add(pr.mesh);
      return pr;
    }
    return null;
  }

  update(dt: number, sx: number, sz: number, sSpeed: number, time: number, sensing: boolean, camPos: THREE.Vector3, viewDist = 80) {
    for (const p of this.list) {
      p.update(dt, this.world, sx, sz, sSpeed, time);
      const d = Math.hypot(p.x - camPos.x, p.z - camPos.z);
      p.mesh.visible = d < viewDist || p.state === "eaten";
      const mk = p.marker;
      if (sensing && p.state !== "eaten" && d < 60) {
        mk.visible = true;
        const pulse = 0.5 + 0.5 * Math.sin(time * 5 + p.hopPhase);
        (mk.material as THREE.SpriteMaterial).opacity = 0.35 + pulse * 0.5;
        const sc = 0.5 + d * 0.025 + pulse * 0.12;
        mk.scale.set(sc, sc, 1);
        mk.position.set(0, 0.35 + d * 0.01, 0);
      } else mk.visible = false;
    }
    // Swallowed animals are moved to `eaten` and recycled, never discarded: the object (and its
    // mesh) is the animal's identity, so reset() can put the same animal back at its home point.
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (!p.alive) {
        this.group.remove(p.mesh);
        this.list.splice(i, 1);
        this.eaten.push(p);
        this.respawnQueue.push({ t: 8 + Math.random() * 8, kind: p.kind });
      }
    }
    for (let i = this.respawnQueue.length - 1; i >= 0; i--) {
      this.respawnQueue[i].t -= dt;
      if (this.respawnQueue[i].t <= 0) {
        const kind = this.respawnQueue[i].kind;
        // only recycle when that species is genuinely below its population target
        const live = this.countKind(kind);
        const revived = live < KINDS[kind].count ? this.eaten.find((p) => p.kind === kind) : undefined;
        this.respawnQueue.splice(i, 1);
        if (revived) {
          // a previously eaten animal returns somewhere out of sight rather than popping in
          this.eaten.splice(this.eaten.indexOf(revived), 1);
          this.reuse(revived, sx + (Math.random() - 0.5) * 40, sz + (Math.random() - 0.5) * 40, true);
        } else {
          this.spawn(kind, sx, sz, 35, 70);
        }
      }
    }
  }

  /** Put an animal back in the world at a valid, dry, habitat-correct point near (x, z). */
  private reuse(p: Prey, x: number, z: number, scatter: boolean) {
    const def = KINDS[p.kind];
    let px = x, pz = z;
    if (scatter) {
      for (let tries = 0; tries < 40; tries++) {
        const a = Math.random() * Math.PI * 2;
        const r = 30 + Math.random() * 30;
        const cx = clamp(x + Math.cos(a) * r, -PLAY_RADIUS + 6, PLAY_RADIUS - 6);
        const cz = clamp(z + Math.sin(a) * r, -PLAY_RADIUS + 6, PLAY_RADIUS - 6);
        if (Math.hypot(cx, cz) > PLAY_RADIUS - 6) continue;
        if (this.world.groundHeight(cx, cz) < WATER_LEVEL + 0.2) continue;
        if (def.habitat === "open" && this.world.treeNearish(cx, cz, 2.2)) continue;
        if (def.habitat === "cover" && !this.world.treeNearish(cx, cz, 9)) continue;
        px = cx; pz = cz;
        break;
      }
    }
    p.x = px;
    p.z = pz;
    p.y = this.world.groundHeight(px, pz);
    p.heading = Math.random() * Math.PI * 2;
    p.state = "graze";
    p.stateT = 1 + Math.random() * 3;
    p.speed = 0;
    p.alive = true;
    p.eatenT = 0;
    p.mesh.scale.setScalar(1);
    p.mesh.visible = true;
    p.mesh.position.set(p.x, p.y, p.z);
    p.marker.visible = false;
    if (!this.list.includes(p)) this.list.push(p);
    if (!p.mesh.parent) this.group.add(p.mesh);
  }

  /**
   * Re-seed the population for a fresh hunt.
   *
   * Everything the player hunted comes back to its designated spawn point, plus any animals that
   * were already eaten (they are recycled rather than deleted), so the forest is never emptied by
   * repeated runs. Species, habitat rules and the original per-species counts are preserved.
   */
  reset() {
    this.respawnQueue.length = 0;
    // 1. living animals go home
    for (const p of this.list) {
      this.reuse(p, p.spawnX, p.spawnZ, false);
    }
    // 2. every animal the player swallowed comes back too. Terrain is static, so the home point
    //    recorded at construction is still a valid, dry, habitat-correct spot.
    for (const p of this.eaten) {
      this.reuse(p, p.spawnX, p.spawnZ, false);
    }
    this.eaten.length = 0;
    // 3. last resort: if the world ever failed to place an animal, restore the species count.
    //    (Cannot trigger with the current static world; kept so a future dynamic world self-heals.)
    for (const kind of Object.keys(KINDS) as PreyKind[]) {
      const want = KINDS[kind].count;
      for (let i = this.countKind(kind); i < want; i++) {
        this.spawn(kind, 0, 0, kind === "mouse" ? 12 : 8, 100);
      }
    }
  }

  private countKind(kind: PreyKind) {
    let n = 0;
    for (const p of this.list) if (p.kind === kind) n++;
    return n;
  }

  dispose() {
    for (const p of [...this.list, ...this.eaten]) {
      p.mesh.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) mat.dispose();
        }
      });
    }
    this.list.length = 0;
    this.eaten.length = 0;
    this.respawnQueue.length = 0;
    this.group.clear();
  }

  /** Total living animals (used by tests and the HUD diagnostics). */
  get population() {
    return this.list.length;
  }

  /** Animals currently off the board, waiting to be recycled. */
  get recycled() {
    return this.eaten.length;
  }

  /** How many animals of one species are waiting in the recycle bin (diagnostics / tests). */
  recycledKind(kind: PreyKind) {
    return this.eaten.filter((p) => p.kind === kind).length;
  }

  /** Returns prey inside the strike reach of the snout (3D distance) */
  hitTest(tx: number, ty: number, tz: number, reach: number): Prey | null {
    let best: Prey | null = null;
    let bd = 1e9;
    for (const p of this.list) {
      if (p.state === "eaten") continue;
      const d = Math.hypot(p.x - tx, p.y + 0.05 - ty, p.z - tz) - p.def.hitR;
      if (d < reach && d < bd) { bd = d; best = p; }
    }
    return best;
  }

  nearest(x: number, z: number): { p: Prey; d: number } | null {
    let best: Prey | null = null;
    let bd = 1e9;
    for (const p of this.list) {
      if (p.state === "eaten") continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) { bd = d; best = p; }
    }
    return best ? { p: best, d: bd } : null;
  }
}
