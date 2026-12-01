// Atmosphere: volumetric-style light shafts (sheared additive cards), drifting dust/pollen, eat-burst particles.
import * as THREE from "three";
import { World, HALF, WATER_LEVEL } from "./world";
import { SUN_DIR } from "./sky";
import { mulberry32 } from "./noise";

export class Ambience {
  readonly group = new THREE.Group();
  private shafts: { mesh: THREE.Mesh; phase: number; x: number; z: number }[] = [];
  private dust: THREE.Points;
  private dustPos: Float32Array;
  private dustSeed: Float32Array;
  private burst: THREE.Points;
  private burstPos: Float32Array;
  private burstVel: Float32Array;
  private burstLife: Float32Array;

  constructor(world: World, quality: number) {
    // ---- light shafts
    const cv = document.createElement("canvas");
    cv.width = 64; cv.height = 256;
    const c = cv.getContext("2d")!;
    const gv = c.createLinearGradient(0, 0, 0, 256);
    gv.addColorStop(0, "rgba(255,255,255,0)");
    gv.addColorStop(0.35, "rgba(255,255,255,0.85)");
    gv.addColorStop(0.8, "rgba(255,255,255,0.5)");
    gv.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gv;
    c.fillRect(0, 0, 64, 256);
    c.globalCompositeOperation = "destination-in";
    const gh = c.createLinearGradient(0, 0, 64, 0);
    gh.addColorStop(0, "rgba(0,0,0,0)");
    gh.addColorStop(0.5, "rgba(0,0,0,1)");
    gh.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = gh;
    c.fillRect(0, 0, 64, 256);
    const shaftTex = new THREE.CanvasTexture(cv);
    shaftTex.colorSpace = THREE.SRGBColorSpace;

    const rnd = mulberry32(4242);
    const n = Math.floor(26 * quality) + 8;
    const Hs = 30;
    const shear = new THREE.Vector2(SUN_DIR.x, SUN_DIR.z).multiplyScalar(Hs / SUN_DIR.y);
    for (let i = 0; i < n; i++) {
      const x = (rnd() * 2 - 1) * (HALF - 20);
      const z = (rnd() * 2 - 1) * (HALF - 20);
      const w = 2.2 + rnd() * 3.5;
      const geo = new THREE.BufferGeometry();
      const verts: number[] = [];
      const uvs: number[] = [];
      const idx: number[] = [];
      for (let k = 0; k < 2; k++) {
        const a = k * Math.PI * 0.5 + rnd() * 0.5;
        const dx = Math.cos(a) * w, dz = Math.sin(a) * w;
        const b = verts.length / 3;
        verts.push(-dx, 0, -dz, dx, 0, dz, dx + shear.x, Hs, dz + shear.y, -dx + shear.x, Hs, -dz + shear.y);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({
        map: shaftTex, color: new THREE.Color(1.0, 0.86, 0.55), transparent: true, opacity: 0.1,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const y = Math.max(world.groundHeight(x, z), WATER_LEVEL) - 1;
      mesh.position.set(x, y, z);
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.shafts.push({ mesh, phase: rnd() * 10, x, z });
    }

    // ---- dust motes / pollen
    const nd = Math.floor(500 * quality) + 100;
    this.dustPos = new Float32Array(nd * 3);
    this.dustSeed = new Float32Array(nd * 3);
    for (let i = 0; i < nd; i++) {
      this.dustSeed[i * 3] = rnd(); this.dustSeed[i * 3 + 1] = rnd(); this.dustSeed[i * 3 + 2] = rnd();
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(this.dustPos, 3));
    const sprite = (() => {
      const s = document.createElement("canvas"); s.width = s.height = 32;
      const x = s.getContext("2d")!;
      const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, "rgba(255,245,210,1)"); g.addColorStop(1, "rgba(255,245,210,0)");
      x.fillStyle = g; x.fillRect(0, 0, 32, 32);
      return new THREE.CanvasTexture(s);
    })();
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ map: sprite, size: 0.09, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
    this.dust.frustumCulled = false;
    this.group.add(this.dust);

    // ---- burst particles
    const nb = 48;
    this.burstPos = new Float32Array(nb * 3).fill(-9999);
    this.burstVel = new Float32Array(nb * 3);
    this.burstLife = new Float32Array(nb);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.BufferAttribute(this.burstPos, 3));
    this.burst = new THREE.Points(bg, new THREE.PointsMaterial({ map: sprite, size: 0.16, color: 0xffb070, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.burst.frustumCulled = false;
    this.group.add(this.burst);
  }

  emit(x: number, y: number, z: number) {
    let n = 0;
    for (let i = 0; i < this.burstLife.length && n < 20; i++) {
      if (this.burstLife[i] > 0) continue;
      this.burstPos[i * 3] = x; this.burstPos[i * 3 + 1] = y; this.burstPos[i * 3 + 2] = z;
      const a = Math.random() * Math.PI * 2;
      const s = 0.6 + Math.random() * 1.4;
      this.burstVel[i * 3] = Math.cos(a) * s; this.burstVel[i * 3 + 1] = 1 + Math.random() * 1.6; this.burstVel[i * 3 + 2] = Math.sin(a) * s;
      this.burstLife[i] = 0.7 + Math.random() * 0.5;
      n++;
    }
  }

  update(dt: number, px: number, py: number, pz: number, t: number) {
    const R = 22;
    const nd = this.dustPos.length / 3;
    for (let i = 0; i < nd; i++) {
      const sx = this.dustSeed[i * 3], sy = this.dustSeed[i * 3 + 1], sz = this.dustSeed[i * 3 + 2];
      // wrap into a box centred on the player
      let x = ((sx * 2 * R + t * 0.15 * (0.5 + sy) + Math.sin(t * 0.6 + sz * 20) * 0.6 - px + R) % (2 * R) + 2 * R) % (2 * R) - R;
      let z = ((sz * 2 * R + t * 0.1 * (0.5 + sx) + Math.cos(t * 0.5 + sx * 20) * 0.6 - pz + R) % (2 * R) + 2 * R) % (2 * R) - R;
      const y = py - 0.5 + sy * 7 + Math.sin(t * 0.8 + sx * 30) * 0.3;
      this.dustPos[i * 3] = px + x;
      this.dustPos[i * 3 + 1] = y;
      this.dustPos[i * 3 + 2] = pz + z;
      x = z = 0;
    }
    (this.dust.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    for (let i = 0; i < this.burstLife.length; i++) {
      if (this.burstLife[i] <= 0) continue;
      this.burstLife[i] -= dt;
      this.burstVel[i * 3 + 1] -= 3 * dt;
      this.burstPos[i * 3] += this.burstVel[i * 3] * dt;
      this.burstPos[i * 3 + 1] += this.burstVel[i * 3 + 1] * dt;
      this.burstPos[i * 3 + 2] += this.burstVel[i * 3 + 2] * dt;
      if (this.burstLife[i] <= 0) this.burstPos[i * 3 + 1] = -9999;
    }
    (this.burst.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    for (const s of this.shafts) {
      const d = Math.hypot(s.x - px, s.z - pz);
      s.mesh.visible = d < 110;
      if (s.mesh.visible) (s.mesh.material as THREE.MeshBasicMaterial).opacity = 0.075 + 0.05 * Math.sin(t * 0.4 + s.phase);
    }
  }
}
