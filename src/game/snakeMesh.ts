// Renders the snake as ONE continuous, deformable tube driven by SnakeSim rings.
//
// Anatomy notes (all procedural, no external meshes):
//  * Superellipse cross-sections: round flanks, flattened belly, keeled crown.
//  * Per-ring bend taper: the inside of a coil is compressed, the outside stretched, so the body
//    reads as a flexible muscle tube instead of a rigid pipe.
//  * Ventral scutes: the belly strip uses its own texture tile (wide horizontal plates) and its own
//    vertex band, separated by a lip so the transition is a real crease, not a painted gradient.
//  * Head: brow ridges, snout wedge, ventrolateral scales, jaw line, nostrils, chin shields.
//  * Eyes: sclera + iris + slit pupil texture, clearcoat specular, occlusion lids that close when
//    the snake blinks, and dark orbital scale rims.
//  * Tongue: forked, flicking, correct forked geometry.
import * as THREE from "three";
import { SnakeSim, RINGS, profileAt, HEAD_LEN } from "./snakeSim";
import { makeSnakeTextures, makeEyeTexture } from "./textures";
import { clamp, smoothstep } from "./noise";

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Belly arc (in radians of the cross-section angle) covered by ventral scutes, measured from -Y. */
const BELLY_ARC = 0.78;
/** plates baked into one belly texture tile */
const BELLY_PLATES = 12;
/** how much denser the head scale grid is compared with the body */
const HEAD_UV_DENSITY = 1.45;

export class SnakeMesh {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  /** Picks up the environment map; kept so quality changes can rebuild it. */
  readonly material: THREE.MeshPhysicalMaterial;
  private geo: THREE.BufferGeometry;
  private pos: Float32Array;
  private uv: Float32Array;
  private uvBase: Float32Array;
  private bellyUV: Float32Array;
  private headAttr: Float32Array;
  private bellyW: Float32Array;
  private col: Float32Array;
  private readonly radial: number;
  private readonly cols: number;
  private sinT: Float32Array;
  private cosT: Float32Array;

  private eyeL: THREE.Mesh;
  private eyeR: THREE.Mesh;
  private lidL: THREE.Mesh;
  private lidR: THREE.Mesh;
  private pupilL: THREE.Mesh;
  private pupilR: THREE.Mesh;
  private tongueRoot = new THREE.Object3D();
  private tongue = new THREE.Group();
  private tongueProngL: THREE.Mesh;
  private tongueProngR: THREE.Mesh;

  private flickT = 0;
  private nextFlick = 1;
  private blinkT = -1;
  private nextBlink = 4 + Math.random() * 6;
  private scaleV = new Float32Array(RINGS);
  private prof = { w: 0, h: 0 };
  private tex: ReturnType<typeof makeSnakeTextures>;
  private eyeTex: THREE.Texture;

  constructor(opts: { tex: number; aniso: number; radial?: number; rich?: boolean }) {
    this.radial = Math.max(10, Math.round(opts.radial ?? 28));
    this.cols = this.radial + 1; // duplicated seam column
    const count = RINGS * this.cols;
    this.pos = new Float32Array(count * 3);
    this.uv = new Float32Array(count * 2);
    this.uvBase = new Float32Array(count * 2);
    this.bellyUV = new Float32Array(count * 2);
    this.headAttr = new Float32Array(count);
    this.bellyW = new Float32Array(count);
    this.col = new Float32Array(count * 3).fill(1);
    this.sinT = new Float32Array(this.cols);
    this.cosT = new Float32Array(this.cols);
    for (let j = 0; j < this.cols; j++) {
      const phi = (j / this.radial) * Math.PI * 2;
      this.sinT[j] = Math.sin(phi);
      this.cosT[j] = Math.cos(phi);
    }
    for (let i = 0; i < RINGS; i++) {
      for (let j = 0; j < this.cols; j++) this.uvBase[(i * this.cols + j) * 2] = j / this.radial;
    }
    const idx: number[] = [];
    for (let i = 0; i < RINGS - 1; i++) {
      for (let j = 0; j < this.radial; j++) {
        const a = i * this.cols + j;
        const b = a + this.cols;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("bellyuv", new THREE.BufferAttribute(this.bellyUV, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("bellyw", new THREE.BufferAttribute(this.bellyW, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("headm", new THREE.BufferAttribute(this.headAttr, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);

    this.tex = makeSnakeTextures({ tex: opts.tex, aniso: opts.aniso }, opts.tex);
    const rich = opts.rich ?? true;
    this.material = new THREE.MeshPhysicalMaterial({
      map: this.tex.map,
      normalMap: this.tex.normalMap,
      roughnessMap: this.tex.roughnessMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 1,
      metalness: 0.0,
      vertexColors: true,
      clearcoat: rich ? 0.22 : 0,
      clearcoatRoughness: 0.34,
      sheen: rich ? 0.14 : 0,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(0.9, 0.78, 0.5),
      iridescence: rich ? 0.12 : 0,
      iridescenceIOR: 1.32,
      iridescenceThicknessMinimum: 160,
      iridescenceThicknessMaximum: 380,
      envMapIntensity: 1.15,
    });
    this.material.onBeforeCompile = (shader) => {
      // second samplers for the ventral scutes and the head detail overlay
      shader.uniforms.bellyMap = { value: this.tex.bellyMap };
      shader.uniforms.bellyNormal = { value: this.tex.bellyNormal };
      shader.uniforms.bellyRough = { value: this.tex.bellyRough };
      shader.uniforms.headMap = { value: this.tex.headMap };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec2 bellyuv;\nattribute float bellyw;\nattribute float headm;\nvarying vec2 vBellyUv;\nvarying vec2 vBodyUv;\nvarying float vBelly;\nvarying float vHeadMask;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvBellyUv = bellyuv;\nvBelly = bellyw;\nvHeadMask = headm;\nvBodyUv = uv;"
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform sampler2D bellyMap;\nuniform sampler2D bellyNormal;\nuniform sampler2D bellyRough;\nuniform sampler2D headMap;\nvarying vec2 vBellyUv;\nvarying vec2 vBodyUv;\nvarying float vBelly;\nvarying float vHeadMask;"
        )
        .replace(
          "#include <map_fragment>",
          `
          vec4 bodyAlbedo = texture2D( map, vMapUv );
          vec4 headAlbedo = texture2D( headMap, vMapUv * vec2(0.6, 0.6) );
          vec4 dorsalAlb = mix( bodyAlbedo, headAlbedo, vHeadMask * 0.8 );
          vec4 ventralAlb = texture2D( bellyMap, vBellyUv );
          float bellyW = smoothstep(0.0, 1.0, clamp(vBelly, 0.0, 1.0));
          diffuseColor *= mix( dorsalAlb, ventralAlb, bellyW );
          `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
          vec3 mapN = texture2D( normalMap, vMapUv ).xyz * 2.0 - 1.0;
          vec3 bellyN = texture2D( bellyNormal, vBellyUv ).xyz * 2.0 - 1.0;
          mapN.xy *= normalScale;
          bellyN.xy *= 0.85;
          mapN = mix( mapN, bellyN, clamp(vBelly, 0.0, 1.0) );
          normal = normalize( tbn * mapN );
          `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
          float roughnessFactor = roughness;
          float dorsalRough = texture2D( roughnessMap, vMapUv ).g;
          float bellyRough = texture2D( bellyRough, vBellyUv ).g;
          roughnessFactor *= mix( dorsalRough, bellyRough, clamp(vBelly, 0.0, 1.0) );
          `
        );
    };

    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = true;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.group.add(this.mesh);

    // ---------------------------------------------------------------- eyes
    this.eyeTex = makeEyeTexture({ tex: opts.tex, aniso: opts.aniso });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      map: this.eyeTex,
      roughness: 0.12,
      metalness: 0.0,
      clearcoat: 1,
      clearcoatRoughness: 0.015,
      envMapIntensity: 1.8,
      emissive: new THREE.Color(0x120a02),
    });
    const eyeGeo = new THREE.SphereGeometry(1, 24, 18);
    this.eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    this.eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    const pupilMat = new THREE.MeshPhysicalMaterial({ color: 0x050302, roughness: 0.05, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.01 });
    const pupilGeo = new THREE.SphereGeometry(1, 12, 12);
    this.pupilL = new THREE.Mesh(pupilGeo, pupilMat);
    this.pupilR = new THREE.Mesh(pupilGeo, pupilMat);
    const lidMat = new THREE.MeshStandardMaterial({ color: 0x2b2312, roughness: 0.75, transparent: true, opacity: 0.9 });
    const lidGeo = new THREE.SphereGeometry(1.045, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.lidL = new THREE.Mesh(lidGeo, lidMat);
    this.lidR = new THREE.Mesh(lidGeo, lidMat);
    for (const m of [this.eyeL, this.eyeR, this.pupilL, this.pupilR, this.lidL, this.lidR]) {
      m.castShadow = false;
      m.receiveShadow = false;
      this.group.add(m);
    }

    // ---------------------------------------------------------------- tongue
    const tongueMat = new THREE.MeshStandardMaterial({ color: 0x8e1222, roughness: 0.42, emissive: 0x1a0004 });
    const stem = new THREE.CylinderGeometry(0.0034, 0.0042, 0.1, 7, 1);
    stem.rotateX(Math.PI / 2);
    stem.translate(0, 0, 0.05);
    this.tongue.add(new THREE.Mesh(stem, tongueMat));
    const prongGeo = new THREE.CylinderGeometry(0.0006, 0.0028, 0.07, 5, 1);
    prongGeo.rotateX(Math.PI / 2);
    prongGeo.translate(0, 0, 0.035);
    this.tongueProngL = new THREE.Mesh(prongGeo, tongueMat);
    this.tongueProngR = new THREE.Mesh(prongGeo, tongueMat);
    this.tongueProngL.position.z = 0.098;
    this.tongueProngR.position.z = 0.098;
    this.tongueProngL.rotation.y = 0.5;
    this.tongueProngR.rotation.y = -0.5;
    this.tongue.add(this.tongueProngL, this.tongueProngR);
    this.tongueRoot.matrixAutoUpdate = false;
    this.tongueRoot.add(this.tongue);
    this.group.add(this.tongueRoot);
  }

  /** Update the whole mesh from the simulation. `dt` drives blink / tongue flick animation. */
  update(sim: SnakeSim, dt: number) {
    const k = sim.k;
    const L = sim.length;

    const pos = this.pos;
    const uv = this.uv;
    const col = this.col;
    const headAttr = this.headAttr;
    const cols = this.cols;
    const radial = this.radial;

    // ---- 1. material-space V coordinate: cumulative surface distance / scale pitch.
    // Scales stay square-ish in world space: the pitch is proportional to the local girth, so the
    // dorsal rows never smear on the thick body or crowd on the tail.
    this.prof.w = 0;
    let v = 0;
    let prevS = 0;
    let prevCirc = 0;
    for (let i = 0; i < RINGS; i++) {
      const s = sim.s[i];
      this.ringQ[i] = s / k;
      profileAt(s, k, L, this.prof);
      const circ = 2 * Math.PI * Math.max(this.prof.w, 0.004 * k);
      const ds = s - prevS;
      // scale pitch ≈ 26 scales around the girth per body diameter
      const pitch = Math.max(circ / 19, 0.008 * k);
      v += ds / pitch;
      prevS = s;
      // keep the belly tiles locked to the same v so scutes align with the dorsal rows
      this.scaleV[i] = v;
      prevCirc = circ;
    }
    void prevCirc;

    // ---- 2. per-ring bend: lateral curvature -> left/right taper (inside of a curve compresses)
    const bend = new Float32Array(RINGS);
    for (let i = 1; i < RINGS - 1; i++) {
      // angle between consecutive tangents in the horizontal plane
      const ax = sim.tx[i - 1], az = sim.tz[i - 1];
      const bx = sim.tx[i + 1], bz = sim.tz[i + 1];
      const cross = ax * bz - az * bx;
      const dot = clamp(ax * bx + az * bz, -1, 1);
      bend[i] = Math.atan2(cross, dot);
    }
    // body gets slimmer on the inside of a turn and slightly taller: real snakes do this too
    for (let i = 0; i < RINGS; i++) {
      const bm = (bend[Math.max(0, i - 2)] + bend[i] * 2 + bend[Math.min(RINGS - 1, i + 2)]) / 4;
      const squeeze = clamp(bm * 0.55, -0.35, 0.35);
      this.bend[i] = squeeze;
    }

    for (let i = 0; i < RINGS; i++) {
      const s = sim.s[i];
      const q = s / k;
      profileAt(s, k, L, this.prof);
      // give the last few rings a rounded tip: a snake tail ends in a soft point, and a zero-radius
      // needle is both unrealistic and ugly under chiaroscuro lighting
      const tipN = i / (RINGS - 1);
      const tipBoost = 1 + 2.6 * Math.pow(smoothstep(0.86, 1.0, tipN), 1.4);
      const w = sim.w[i] * tipBoost;
      const h = sim.h[i] * tipBoost;
      const cx = sim.cx[i], cy = sim.cy[i], cz = sim.cz[i];
      const rx = sim.rx[i], ry = sim.ry[i], rz = sim.rz[i];
      const ux = sim.ux[i], uy = sim.uy[i], uz = sim.uz[i];
      const head = s < HEAD_LEN * k;
      const bw = this.bend[i];
      for (let j = 0; j < cols; j++) {
        const sn = this.sinT[j];
        const c = this.cosT[j];
        // superellipse exponent: 2 = circle; belly (c<0) slightly flatter, crown (c>0) keeled
        const bellyMask = smoothstep(0.0, 0.85, -c);
        const crownMask = smoothstep(0.25, 1.0, c);
        const ex = 2 / (2 + 0.55 * bellyMask - 0.22 * crownMask);
        let X = w * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
        let Y = h * Math.sign(c) * Math.pow(Math.abs(c), ex);
        // flatten the underside so the belly planes rest on the ground
        if (c < 0) Y *= 0.9 - 0.06 * bellyMask;
        // lateral bend taper (outside of the curve widens a touch, inside narrows)
        X *= 1 + bw * (sn > 0 ? 1 : -1) * 0.5;
        // ventral lip: a small step at the flank/belly boundary reads as the scute edge
        const lip = Math.exp(-Math.pow((Math.abs(sn) - 0.62) / 0.11, 2)) * bellyMask;
        X *= 1 - 0.035 * lip;

        const vi = i * cols + j;
        if (head) {
          const phi = (j / radial) * Math.PI * 2;
          const ps = phi > Math.PI ? Math.PI * 2 - phi : phi;
          let d = 0;
          // brow ridge above and behind the eye, the single most recognisable snake head feature
          const bq = (q - 0.098) / 0.032;
          const bp = (ps - 1.0) / 0.26;
          d += 0.075 * Math.exp(-(bq * bq + bp * bp));
          // snout wedge: the muzzle narrows and flattens towards the tip
          d -= 0.07 * smoothstep(0.075, 0.0, q) * (0.3 + 0.7 * Math.abs(sn));
          // ventrolateral jaw muscle: gives the head mass behind the eye
          const cq = (q - 0.135) / 0.05;
          const cp = (ps - 1.45) / 0.42;
          d += 0.055 * Math.exp(-(cq * cq + cp * cp));
          // mouth line: a crease from the corner of the jaw to the snout
          const jq = (q - 0.15) / 0.125;
          const jp = (ps - 2.02) / 0.045;
          d -= 0.06 * Math.exp(-(jq * jq + jp * jp));
          // nostrils on the upper snout
          const nq = (q - 0.032) / 0.011;
          const np = (ps - 0.72) / 0.09;
          d -= 0.045 * Math.exp(-(nq * nq + np * np));
          // slight brow-over-eye shadow ring
          d -= 0.02 * Math.exp(-Math.pow((q - 0.105) / 0.03, 2) - Math.pow((ps - 1.12) / 0.14, 2));
          X *= 1 + d;
          Y *= 1 + d * 0.95;
          // head shading: dark crown, pale labial band along the mouth line, dark eye stripe
          let shade = 1;
          if (q > 0.015) {
            shade *= 1 - 0.22 * smoothstep(0.5, 0.95, c);
            const stripe = Math.exp(-Math.pow((ps - (1.0 + (q - 0.09) * 2.4)) / 0.19, 2)) * smoothstep(0.08, 0.1, q) * (1 - smoothstep(0.18, 0.23, q));
            shade *= 1 - 0.72 * stripe;
            if (ps > 1.95) shade *= 1.26;
            shade *= 1 - 0.22 * smoothstep(0.66, 0.99, c) * smoothstep(0.02, 0.08, q);
          }
          col[vi * 3] = shade;
          col[vi * 3 + 1] = shade * 0.98;
          col[vi * 3 + 2] = shade * 0.94;
        } else if (i % 1 === 0) {
          // subtle per-ring mottling so the body is not perfectly uniform
          const t = 0.94 + 0.06 * Math.sin(i * 1.7) * Math.sin(i * 0.37);
          col[vi * 3] = t;
          col[vi * 3 + 1] = t;
          col[vi * 3 + 2] = t;
        }
        pos[vi * 3] = cx + rx * X + ux * Y;
        pos[vi * 3 + 1] = cy + ry * X + uy * Y;
        pos[vi * 3 + 2] = cz + rz * X + uz * Y;
        // head columns are stretched so the finer head scales stay square
        uv[vi * 2] = this.uvBase[vi * 2] * (1 + (HEAD_UV_DENSITY - 1) * this.headFactor(i));
        uv[vi * 2 + 1] = this.scaleV[i] * 0.25 * (1 + (HEAD_UV_DENSITY - 1) * this.headFactor(i) * 0.5);
        // ventral scutes stop at the jaw; the chin is covered in small dorsal-type scales
        const bm = this.bellyMask(j, radial) * smoothstep(0.055, 0.15, q);
        this.bellyW[vi] = bm;
        let dphi = (j / radial) * Math.PI * 2 - Math.PI;
        if (dphi > Math.PI) dphi -= Math.PI * 2;
        if (dphi < -Math.PI) dphi += Math.PI * 2;
        this.bellyUV[vi * 2] = clamp(0.5 + dphi / (2 * BELLY_ARC), 0, 1);
        this.bellyUV[vi * 2 + 1] = this.scaleV[i] / BELLY_PLATES;
        headAttr[vi] = 1 - smoothstep(0.2, 0.34, q);
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.bellyuv.needsUpdate = true;
    this.geo.attributes.bellyw.needsUpdate = true;
    this.geo.attributes.headm.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.mergeSeamNormals();
    this.placeEyes(sim);
    this.animateTongue(sim, dt);
    this.animateBlink(dt);
  }

  /** 1 on the head, fading to 0 by the neck (uses the most recent ring arc-lengths). */
  private headFactor(i: number) {
    return 1 - smoothstep(0.2, 0.34, this.ringQ[i]);
  }

  /** 0..1 ventral weight for a column: 1 on the belly (around -Y), 0 on the flanks. */
  private bellyMask(j: number, radial: number) {
    const phi = (j / radial) * Math.PI * 2;
    // angle measured from -Y: distance in radians
    let a = Math.abs(phi - Math.PI);
    if (a > Math.PI) a = Math.PI * 2 - a;
    return 1 - smoothstep(BELLY_ARC * 0.45, BELLY_ARC, a);
  }

  private bend = new Float32Array(RINGS);
  private ringQ = new Float32Array(RINGS);

  private mergeSeamNormals() {
    const nrm = this.geo.attributes.normal.array as Float32Array;
    const cols = this.cols;
    const radial = this.radial;
    for (let i = 0; i < RINGS; i++) {
      const a = i * cols * 3;
      const b = a + radial * 3;
      const nx = nrm[a] + nrm[b], ny = nrm[a + 1] + nrm[b + 1], nz = nrm[a + 2] + nrm[b + 2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm[a] = nrm[b] = nx / l;
      nrm[a + 1] = nrm[b + 1] = ny / l;
      nrm[a + 2] = nrm[b + 2] = nz / l;
    }
    // snout tip: use the ring behind it so the cap is smooth
    for (let j = 0; j < cols; j++) {
      const a = j * 3;
      const b = (cols + j) * 3;
      nrm[a] = nrm[b];
      nrm[a + 1] = nrm[b + 1];
      nrm[a + 2] = nrm[b + 2];
    }
    this.geo.attributes.normal.needsUpdate = true;
    // The body moves every frame, so the sphere must follow it or frustum culling drops the snake.
    this.geo.computeBoundingSphere();
  }

  private placeEyes(sim: SnakeSim) {
    const k = sim.k;
    const i = sim.ringIndexAt(0.105 * k);
    const w = sim.w[i], h = sim.h[i];
    const phi = 1.02;
    const sx = Math.sin(phi), sy = Math.cos(phi);
    const r = 0.0135 * k;
    for (const side of [-1, 1]) {
      const eye = side < 0 ? this.eyeL : this.eyeR;
      const pupil = side < 0 ? this.pupilL : this.pupilR;
      const lid = side < 0 ? this.lidL : this.lidR;
      const lx = side * sx;
      _p.set(
        sim.cx[i] + sim.rx[i] * lx * w * 0.99 + sim.ux[i] * sy * h * 0.99,
        sim.cy[i] + sim.ry[i] * lx * w * 0.99 + sim.uy[i] * sy * h * 0.99,
        sim.cz[i] + sim.rz[i] * lx * w * 0.99 + sim.uz[i] * sy * h * 0.99
      );
      _z.set(
        sim.rx[i] * lx * 0.92 + sim.ux[i] * 0.5 + sim.tx[i] * 0.42,
        sim.ry[i] * lx * 0.92 + sim.uy[i] * 0.5 + sim.ty[i] * 0.42,
        sim.rz[i] * lx * 0.92 + sim.uz[i] * 0.5 + sim.tz[i] * 0.42
      ).normalize();
      _y.set(sim.ux[i], sim.uy[i], sim.uz[i]);
      _x.crossVectors(_y, _z).normalize();
      _y.crossVectors(_z, _x).normalize();
      _m.makeBasis(_x, _y, _z);
      _q.setFromRotationMatrix(_m);
      eye.position.copy(_p);
      eye.quaternion.copy(_q);
      eye.scale.setScalar(r);
      // pupil rides just proud of the iris surface
      pupil.position.copy(_p).addScaledVector(_z, r * 0.93);
      pupil.quaternion.copy(_q);
      pupil.scale.set(r * 0.16, r * 0.58, r * 0.12);
      // blink membrane: hemisphere oriented along the eye axis
      lid.position.copy(_p).addScaledVector(_z, r * 0.06);
      lid.quaternion.copy(_q);
      lid.scale.setScalar(r * 1.02);
    }
  }

  private animateBlink(dt: number) {
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.nextBlink = 5 + Math.random() * 9;
    }
    let close = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt / 0.22;
      const t = this.blinkT;
      close = t < 0.5 ? smoothstep(0, 0.5, t) : 1 - smoothstep(0.5, 1, t);
      if (t >= 1) this.blinkT = -1;
    }
    // the lid hemisphere rotates down over the eye; scale.y drives how much of the eye it covers
    const v = clamp(close, 0, 1);
    for (const lid of [this.lidL, this.lidR]) {
      lid.visible = v > 0.02;
      lid.scale.y = lid.scale.z * (1.02 - 0.62 * v);
    }
  }

  private animateTongue(sim: SnakeSim, dt: number) {
    const k = sim.k;
    this.flickT += dt;
    if (this.flickT > this.nextFlick) {
      this.flickT = -0.45;
      const moving = Math.min(1, sim.speed / 2);
      this.nextFlick = 0.4 + (1 - moving) * 2.0 + Math.random() * 1.6;
    }
    let ext = 0;
    if (this.flickT < 0) {
      const f = (this.flickT + 0.45) / 0.45;
      ext = Math.pow(Math.sin(Math.PI * f), 0.55);
    }
    const i = 1;
    const h = sim.h[i];
    _x.set(-sim.rx[i], -sim.ry[i], -sim.rz[i]);
    _y.set(sim.ux[i], sim.uy[i], sim.uz[i]);
    _z.set(sim.tx[i], sim.ty[i], sim.tz[i]);
    _m.makeBasis(_x, _y, _z);
    _m.setPosition(
      sim.cx[i] + sim.tx[i] * 0.012 * k - sim.ux[i] * h * 0.44,
      sim.cy[i] + sim.ty[i] * 0.012 * k - sim.uy[i] * h * 0.44,
      sim.cz[i] + sim.tz[i] * 0.012 * k - sim.uz[i] * h * 0.44
    );
    this.tongueRoot.matrix.copy(_m);
    this.tongueRoot.matrixWorldNeedsUpdate = true;
    this.tongue.scale.set(k, k, Math.max(0.0001, ext * k * 0.85));
    this.tongue.rotation.x = Math.sin(this.flickT * 40) * 0.24 * ext;
    this.tongue.rotation.y = Math.sin(this.flickT * 31) * 0.12 * ext;
    this.tongueProngL.rotation.y = 0.5 + Math.sin(this.flickT * 22) * 0.15 * ext;
    this.tongueProngR.rotation.y = -0.5 - Math.sin(this.flickT * 22) * 0.15 * ext;
    this.tongue.visible = ext > 0.01;
  }

  /** World-space snout tip, handy for effects. */
  tip(out: THREE.Vector3) {
    return out.set(this.pos[0], this.pos[1], this.pos[2]);
  }

  setEnvironmentIntensity(v: number) {
    this.material.envMapIntensity = v;
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
    this.tex.map.dispose();
    this.tex.normalMap.dispose();
    this.tex.roughnessMap.dispose();
    this.tex.bellyMap.dispose();
    this.tex.bellyNormal.dispose();
    this.tex.bellyRough.dispose();
    this.tex.headMap.dispose();
    this.eyeTex.dispose();
    (this.eyeL.material as THREE.Material).dispose();
    (this.pupilL.material as THREE.Material).dispose();
    (this.lidL.material as THREE.Material).dispose();
  }
}

