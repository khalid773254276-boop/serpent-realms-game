// Renders the snake as ONE continuous deformable tube driven by SnakeSim rings.
// Anatomical head (snout, brow ridges, mouth line, nostrils, jaw), eyes with slit pupils,
// forked tongue, PBR scale skin (albedo + normal + roughness), clearcoat + thin-film sheen.
import * as THREE from "three";
import { SnakeSim, RINGS, profileAt, lengthScale } from "./snakeSim";
import { makeSnakeTextures, makeEyeTexture } from "./textures";
import { smoothstep } from "./noise";

export const RADIAL = 28;
const COLS = RADIAL + 1;

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _p = new THREE.Vector3();

export class SnakeMesh {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private pos: Float32Array;
  private uv: Float32Array;
  private eyeL: THREE.Mesh;
  private eyeR: THREE.Mesh;
  private tongueRoot = new THREE.Object3D();
  private tongue = new THREE.Group();
  private prof = { w: 0, h: 0 };
  private sinT = new Float32Array(COLS);
  private cosT = new Float32Array(COLS);
  private flickT = 0;
  private nextFlick = 1;

  constructor(texQuality: { tex: number; aniso: number }) {
    const count = RINGS * COLS;
    this.pos = new Float32Array(count * 3);
    this.uv = new Float32Array(count * 2);
    const colors = new Float32Array(count * 3).fill(1);
    const idx: number[] = [];
    for (let i = 0; i < RINGS - 1; i++) {
      for (let j = 0; j < RADIAL; j++) {
        const a = i * COLS + j;
        const b = a + COLS;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    for (let j = 0; j < COLS; j++) {
      const phi = (j / RADIAL) * Math.PI * 2;
      this.sinT[j] = Math.sin(phi);
      this.cosT[j] = Math.cos(phi);
      for (let i = 0; i < RINGS; i++) this.uv[(i * COLS + j) * 2] = j / RADIAL;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.geo.setIndex(idx);

    const tex = makeSnakeTextures(texQuality, texQuality.tex);
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex.map,
      normalMap: tex.normalMap,
      roughnessMap: tex.roughnessMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 1,
      metalness: 0.0,
      vertexColors: true,
      clearcoat: 0.18,
      clearcoatRoughness: 0.32,
      sheen: 0.12,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0.9, 0.75, 0.45),
      iridescence: 0.15,
      iridescenceIOR: 1.35,
      iridescenceThicknessMinimum: 140,
      iridescenceThicknessMaximum: 420,
      envMapIntensity: 1.1,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);

    // ---- eyes ----
    const eyeMat = new THREE.MeshPhysicalMaterial({
      map: makeEyeTexture(texQuality),
      roughness: 0.15,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    });
    const eyeGeo = new THREE.SphereGeometry(1, 24, 16);
    this.eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    this.eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    this.eyeL.castShadow = this.eyeR.castShadow = false;
    this.group.add(this.eyeL, this.eyeR);

    // ---- forked tongue ----
    const tm = new THREE.MeshStandardMaterial({ color: 0xa8102a, roughness: 0.45, emissive: 0x1a0005 });
    const stem = new THREE.CylinderGeometry(0.0032, 0.0036, 0.1, 6, 1);
    stem.rotateX(Math.PI / 2);
    stem.translate(0, 0, 0.05);
    const prong = new THREE.CylinderGeometry(0.0004, 0.003, 0.055, 5, 1);
    prong.rotateX(Math.PI / 2);
    prong.translate(0, 0, 0.0275);
    const stemMesh = new THREE.Mesh(stem, tm);
    const pl = new THREE.Mesh(prong, tm);
    const pr = new THREE.Mesh(prong, tm);
    pl.position.z = pr.position.z = 0.1;
    pl.rotation.y = 0.42;
    pr.rotation.y = -0.42;
    this.tongue.add(stemMesh, pl, pr);
    this.tongueRoot.matrixAutoUpdate = false;
    this.tongueRoot.add(this.tongue);
    this.group.add(this.tongueRoot);
  }

  /** Update the whole mesh from the simulation */
  update(sim: SnakeSim, dt: number) {
    const k = sim.k;
    const L = sim.length;
    const pos = this.pos;
    const uv = this.uv;
    const col = this.geo.getAttribute("color").array as Float32Array;
    const prof = this.prof;
    let v = 0;
    let prevS = 0;
    for (let i = 0; i < RINGS; i++) {
      const s = sim.s[i];
      // material-space V coordinate: scale length proportional to local girth (smaller scales on tail/head)
      profileAt(s, k, L, prof);
      v += (s - prevS) / (6.28 * Math.max(prof.w, 0.02 * k));
      prevS = s;

      const w = sim.w[i];
      const h = sim.h[i];
      const cx = sim.cx[i], cy = sim.cy[i], cz = sim.cz[i];
      const rx = sim.rx[i], ry = sim.ry[i], rz = sim.rz[i];
      const ux = sim.ux[i], uy = sim.uy[i], uz = sim.uz[i];
      const q = s / k;
      const head = q < 0.3;
      for (let j = 0; j < COLS; j++) {
        const sn = this.sinT[j];
        const c = this.cosT[j];
        const belly = smoothstep(0, 0.9, -c);
        const ex = 2 / (2 + 0.8 * belly);
        let X = w * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
        let Y = h * Math.sign(c) * Math.pow(Math.abs(c), ex);
        if (c < 0) Y *= 0.9;
        const vi = i * COLS + j;
        if (head) {
          const phi = (j / RADIAL) * Math.PI * 2;
          const ps = phi > Math.PI ? Math.PI * 2 - phi : phi;
          const gm = (ps - 2.05) / 0.07;
          let d = -0.1 * Math.exp(-gm * gm) * smoothstep(0.01, 0.035, q) * (1 - smoothstep(0.2, 0.25, q));
          const bq = (q - 0.115) / 0.05;
          const bp = (ps - 0.85) / 0.3;
          d += 0.075 * Math.exp(-(bq * bq + bp * bp));
          const nq = (q - 0.032) / 0.013;
          const np = (ps - 0.62) / 0.11;
          d -= 0.06 * Math.exp(-(nq * nq + np * np));
          // cheek / temporal bulge
          const cq = (q - 0.2) / 0.06;
          const cp = (ps - 1.35) / 0.55;
          d += 0.05 * Math.exp(-(cq * cq + cp * cp));
          X *= 1 + d;
          Y *= 1 + d;
          // vertex colour: darker crown, eye stripe, pale lips
          let shade = 1;
          if (q > 0.03) {
            if (ps < 0.75) shade *= 0.78;
            const stripe = Math.exp(-Math.pow((ps - (1.1 + (q - 0.1) * 3)) / 0.22, 2)) * smoothstep(0.1, 0.13, q) * (1 - smoothstep(0.22, 0.28, q));
            shade *= 1 - 0.65 * stripe;
            if (ps > 2.15) shade *= 1.3;
          }
          col[vi * 3] = shade; col[vi * 3 + 1] = shade; col[vi * 3 + 2] = shade;
        }
        pos[vi * 3] = cx + rx * X + ux * Y;
        pos[vi * 3 + 1] = cy + ry * X + uy * Y;
        pos[vi * 3 + 2] = cz + rz * X + uz * Y;
        uv[vi * 2 + 1] = v;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.computeVertexNormals();
    // seam: merge normals of the duplicated first/last column
    const nrm = this.geo.attributes.normal.array as Float32Array;
    for (let i = 0; i < RINGS; i++) {
      const a = i * COLS * 3;
      const b = a + RADIAL * 3;
      const nx = nrm[a] + nrm[b], ny = nrm[a + 1] + nrm[b + 1], nz = nrm[a + 2] + nrm[b + 2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm[a] = nrm[b] = nx / l;
      nrm[a + 1] = nrm[b + 1] = ny / l;
      nrm[a + 2] = nrm[b + 2] = nz / l;
    }
    // tip ring (degenerate cap): copy forward-facing normal from the ring behind it
    for (let j = 0; j < COLS; j++) {
      const a = j * 3;
      const b = (COLS + j) * 3;
      nrm[a] = nrm[b]; nrm[a + 1] = nrm[b + 1]; nrm[a + 2] = nrm[b + 2];
    }
    this.geo.attributes.normal.needsUpdate = true;

    this.placeEyes(sim);
    this.animateTongue(sim, dt);
  }

  private placeEyes(sim: SnakeSim) {
    const k = sim.k;
    const i = sim.ringIndexAt(0.115 * k);
    const w = sim.w[i], h = sim.h[i];
    const phi = 1.02;
    const sx = Math.sin(phi), sy = Math.cos(phi);
    const r = 0.0185 * k;
    for (const side of [-1, 1]) {
      const eye = side < 0 ? this.eyeL : this.eyeR;
      const lx = side * sx;
      _p.set(
        sim.cx[i] + sim.rx[i] * lx * w * 1.04 + sim.ux[i] * sy * h * 1.04,
        sim.cy[i] + sim.ry[i] * lx * w * 1.04 + sim.uy[i] * sy * h * 1.04,
        sim.cz[i] + sim.rz[i] * lx * w * 1.04 + sim.uz[i] * sy * h * 1.04
      );
      // outward-facing, slightly forward
      _z.set(
        sim.rx[i] * lx * 0.9 + sim.ux[i] * 0.45 + sim.tx[i] * 0.45,
        sim.ry[i] * lx * 0.9 + sim.uy[i] * 0.45 + sim.ty[i] * 0.45,
        sim.rz[i] * lx * 0.9 + sim.uz[i] * 0.45 + sim.tz[i] * 0.45
      ).normalize();
      _y.set(sim.ux[i], sim.uy[i], sim.uz[i]);
      _x.crossVectors(_y, _z).normalize();
      _y.crossVectors(_z, _x).normalize();
      _m.makeBasis(_x, _y, _z);
      eye.position.copy(_p);
      eye.quaternion.setFromRotationMatrix(_m);
      eye.scale.setScalar(r);
    }
  }

  private animateTongue(sim: SnakeSim, dt: number) {
    const k = sim.k;
    this.flickT += dt;
    if (this.flickT > this.nextFlick) {
      this.flickT = -0.5; // flick duration
      const moving = Math.min(1, sim.speed / 2);
      this.nextFlick = 0.5 + (1 - moving) * 2.2 + Math.random() * 1.4;
    }
    let ext = 0;
    if (this.flickT < 0) {
      const f = (this.flickT + 0.5) / 0.5;
      ext = Math.pow(Math.sin(Math.PI * f), 0.6);
    }
    const i = 1;
    const h = sim.h[i];
    _x.set(-sim.rx[i], -sim.ry[i], -sim.rz[i]);
    _y.set(sim.ux[i], sim.uy[i], sim.uz[i]);
    _z.set(sim.tx[i], sim.ty[i], sim.tz[i]);
    _m.makeBasis(_x, _y, _z);
    _m.setPosition(
      sim.cx[i] + sim.tx[i] * 0.008 * k - sim.ux[i] * h * 0.42,
      sim.cy[i] + sim.ty[i] * 0.008 * k - sim.uy[i] * h * 0.42,
      sim.cz[i] + sim.tz[i] * 0.008 * k - sim.uz[i] * h * 0.42
    );
    this.tongueRoot.matrix.copy(_m);
    this.tongueRoot.matrixWorldNeedsUpdate = true;
    this.tongue.scale.set(k, k, Math.max(0.0001, ext * k));
    this.tongue.rotation.x = Math.sin(this.flickT * 38) * 0.22 * ext;
    this.tongue.rotation.y = Math.sin(this.flickT * 29) * 0.1 * ext;
    this.tongue.visible = ext > 0.01;
  }

  dispose() {
    this.geo.dispose();
  }
}

export { lengthScale };
