// Detailed procedural forest: buttressed trees with branches and leaf-card canopies, bushes, ferns,
// grass, flowers, mushrooms, displaced-mesh boulders and fallen logs. Everything is instanced per terrain
// chunk, frustum + distance culled, and shares a GPU wind animation.
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CHUNK, CHUNKS, World, Plant } from "./world";
import { fbm, mulberry32 } from "./noise";
import { makeBarkTextures, makeRockTextures, makeLeafCard, makeGrassCard, makeFernCard, makeFlowerCard } from "./textures";

// ------------------------------------------------------------------ geometry builder
class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  get count() { return this.pos.length / 3; }
  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c = 1) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c, c, c);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Double-sided quad as two front faces so lighting normals stay valid on both sides */
function addCard(b: GeoBuilder, v0: THREE.Vector3, v1: THREE.Vector3, v2: THREE.Vector3, v3: THREE.Vector3, n0: THREE.Vector3, n1: THREE.Vector3, n2: THREE.Vector3, n3: THREE.Vector3, shade = [1, 1, 1, 1]) {
  const base = b.count;
  b.vert(v0, n0, 0, 0, shade[0]); b.vert(v1, n1, 1, 0, shade[1]); b.vert(v2, n2, 1, 1, shade[2]); b.vert(v3, n3, 0, 1, shade[3]);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  const b2 = b.count;
  b.vert(v0, n0, 0, 0, shade[0]); b.vert(v1, n1, 1, 0, shade[1]); b.vert(v2, n2, 1, 1, shade[2]); b.vert(v3, n3, 0, 1, shade[3]);
  b.idx.push(b2, b2 + 2, b2 + 1, b2, b2 + 3, b2 + 2);
}

function addTube(b: GeoBuilder, path: THREE.Vector3[], radii: number[], segs: number, uTiles: number, vScale: number, rootFlare?: (i: number, theta: number) => number) {
  const start = b.count;
  const rings = path.length;
  let vAcc = 0;
  const T = V(), N = V(), B = V();
  for (let i = 0; i < rings; i++) {
    const a = path[Math.max(0, i - 1)];
    const c = path[Math.min(rings - 1, i + 1)];
    T.subVectors(c, a).normalize();
    N.set(0, 0, 1);
    if (Math.abs(T.z) > 0.9) N.set(1, 0, 0);
    B.crossVectors(T, N).normalize();
    N.crossVectors(B, T).normalize();
    if (i > 0) vAcc += path[i].distanceTo(path[i - 1]);
    for (let j = 0; j <= segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      let r = radii[i];
      if (rootFlare) r *= rootFlare(i, th);
      const dir = V().copy(N).multiplyScalar(Math.cos(th)).addScaledVector(B, Math.sin(th));
      const p = V().copy(path[i]).addScaledVector(dir, r);
      b.vert(p, dir, (j / segs) * uTiles, vAcc * vScale);
    }
  }
  const stride = segs + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = start + i * stride + j;
      const c = a + stride;
      b.idx.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
}

interface TreeGeo { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry }

function buildTree(variant: number, lod = 0): TreeGeo {
  const rnd = mulberry32(2000 + variant * 77);
  const wood = new GeoBuilder();
  const leaves = new GeoBuilder();
  const H = [17, 23, 13][variant];
  const r0 = [0.5, 0.42, 0.5][variant];
  const trunkTop = H * 0.82;
  const bendA = rnd() * 6;
  const ys = [-0.5, 0, 0.3, 0.7, 1.2, 2, 3.2, 4.6, 6.2, 8, 10, 12.2, 14.4, 16.6, 18.8, 21, 23].filter((_, i, a) => lod === 0 || i % 2 === 0 || i === a.length - 1);
  const path: THREE.Vector3[] = [];
  const radii: number[] = [];
  for (const y of ys) {
    if (y > trunkTop) break;
    const t = Math.max(0, y) / H;
    const bx = Math.sin(y * 0.17 + bendA) * 0.5 * t * (variant === 2 ? 2.4 : 1);
    const bz = Math.cos(y * 0.13 + bendA * 1.7) * 0.5 * t * (variant === 2 ? 2.4 : 1);
    path.push(V(bx, y, bz));
    radii.push(r0 * (1 - 0.6 * Math.pow(t, 0.85)) * (1 + 0.28 * Math.exp(-Math.max(0, y) / 1.5)));
  }
  const ph = rnd() * 6.28;
  const lobes = 5 + (variant % 2);
  addTube(wood, path, radii, lod ? 6 : 14, 4, 0.4, (i, th) => {
    const y = ys[i];
    const A = 1.5 * Math.exp(-Math.max(0, y) / 1.6);
    const l = Math.max(0, Math.cos(lobes * th + ph));
    return 1 + A * Math.pow(l, 2.4) + 0.04 * Math.sin(th * 7 + y);
  });
  // canopy ellipsoid centre used for soft leaf normals
  const canopyC = V(0, H * [0.78, 0.8, 0.72][variant], 0);
  const topP = path[path.length - 1];

  const addLeafCluster = (anchor: THREE.Vector3, outward: THREE.Vector3, size: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const dir = V(outward.x + (rnd() - 0.5) * 1.2, outward.y * 0.6 + 0.35 + rnd() * 0.5, outward.z + (rnd() - 0.5) * 1.2).normalize();
      const tmp = V(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5).normalize();
      const side = V().crossVectors(dir, tmp).normalize();
      const s = size * (0.8 + rnd() * 0.5);
      const a0 = V().copy(anchor).addScaledVector(side, -s * 0.5);
      const a1 = V().copy(anchor).addScaledVector(side, s * 0.5);
      const a2 = V().copy(a1).addScaledVector(dir, s);
      const a3 = V().copy(a0).addScaledVector(dir, s);
      const nrm = (p: THREE.Vector3) => V().subVectors(p, canopyC).normalize().multiplyScalar(0.7).add(V(0, 0.45, 0)).normalize();
      addCard(leaves, a0, a1, a2, a3, nrm(a0), nrm(a1), nrm(a2), nrm(a3), [0.55, 0.55, 1.0, 1.0]);
    }
  };

  const nb = Math.ceil([7, 9, 5][variant] / (lod ? 2 : 1));
  for (let i = 0; i < nb; i++) {
    const hy = H * (0.42 + (i / nb) * 0.45) + rnd();
    const ang = i * 2.399 + rnd() * 0.6;
    // trunk point at that height
    let k = 0;
    while (k < path.length - 1 && path[k + 1].y < hy) k++;
    const base = V().copy(path[k]);
    const len = [5.5, 6.5, 4.2][variant] * (1.15 - (hy / H) * 0.5) * (0.8 + rnd() * 0.5);
    const up = 0.5 + rnd() * 0.45;
    const dir = V(Math.cos(ang), up, Math.sin(ang)).normalize();
    const bp: THREE.Vector3[] = [];
    const br: number[] = [];
    const rb = Math.max(0.07, (radii[Math.min(k, radii.length - 1)] ?? 0.2) * 0.42);
    const bs = lod ? 3 : 5;
    for (let s = 0; s <= bs; s++) {
      const t = s / bs;
      const p = V().copy(base).addScaledVector(dir, len * t);
      p.y += t * t * len * 0.28 + 0; // slightly upward-curving
      p.y -= Math.sin(t * Math.PI) * 0.0;
      bp.push(p);
      br.push(rb * (1 - 0.85 * t) + 0.012);
    }
    addTube(wood, bp, br, lod ? 4 : 6, 1, 0.5);
    const tip = bp[bp.length - 1];
    const outward = V(dir.x, 0, dir.z).normalize();
    addLeafCluster(tip, outward, lod ? 6.2 : 4.4, lod ? 2 : 4);
    if (!lod) addLeafCluster(bp[Math.min(3, bp.length - 1)], outward, 3.2, 2);
  }
  addLeafCluster(topP, V(0.2, 1, 0.1), lod ? 7 : 5.2, lod ? 3 : 5);
  if (!lod) addLeafCluster(V(topP.x, topP.y - 2.2, topP.z), V(0.5, 0.3, -0.2), 4, 3);
  return { wood: wood.build(), leaves: leaves.build() };
}

function buildBush(variant: number): THREE.BufferGeometry {
  const rnd = mulberry32(3000 + variant);
  const b = new GeoBuilder();
  const n = 13;
  for (let i = 0; i < n; i++) {
    const a = i * 2.399 + rnd();
    const out = V(Math.cos(a), 0.2 + rnd() * 0.7, Math.sin(a)).normalize();
    const side = V().crossVectors(out, V(0, 1, 0)).normalize();
    const s = 1.0 + rnd() * 0.5;
    const anchor = V(Math.cos(a) * 0.1, 0.05, Math.sin(a) * 0.1);
    const v0 = V().copy(anchor).addScaledVector(side, -s * 0.5);
    const v1 = V().copy(anchor).addScaledVector(side, s * 0.5);
    const v2 = V().copy(v1).addScaledVector(out, s);
    const v3 = V().copy(v0).addScaledVector(out, s);
    const nm = (p: THREE.Vector3) => V().subVectors(p, V(0, 0.2, 0)).normalize().multiplyScalar(0.6).add(V(0, 0.5, 0)).normalize();
    addCard(b, v0, v1, v2, v3, nm(v0), nm(v1), nm(v2), nm(v3), [0.5, 0.5, 1, 1]);
  }
  return b.build();
}

/** Fern fronds: single quad per frond bent upwards, with full-card UVs */
/**
 * Fern: a ring of arching fronds around a raised crown. Each frond is a 3-segment strip that lifts
 * then droops, with outward-leaning normals, so it reads as a 3D rosette from any camera angle
 * instead of the flat pancake a single horizontal card produces.
 */
function buildFernCards(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const fronds = 7;
  const rows = [0, 0.32, 0.66, 1];
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + (i % 2) * 0.22;
    const dx = Math.cos(a), dz = Math.sin(a);
    // lift first, then arch over and droop at the tip
    const arc = (t: number) => 0.1 + Math.sin(t * 2.1) * 0.62 - t * t * 0.5;
    const spread = (t: number) => 0.12 + t * 0.98;
    const width = (t: number) => 0.3 * Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.08)) + 0.05;
    const mk = (t: number, side: number) => {
      const along = spread(t);
      const w = width(t) * side;
      return V(dx * along - dz * w, arc(t) + t * 0.04, dz * along + dx * w);
    };
    const normal = (t: number) => {
      // blend an upward normal at the base into an outward normal towards the tip
      const up = 1 - t * 0.75;
      const out = V(dx * (1 - up) * 1.4, up, dz * (1 - up) * 1.4);
      return out.normalize();
    };
    const base = b.count;
    for (const t of rows) {
      const n = normal(t);
      for (const side of [-1, 1]) {
        const p = mk(t, side);
        b.vert(p, n, side < 0 ? 0 : 1, t, 0.45 + 0.55 * t);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) {
      const a0 = base + r * 2;
      b.idx.push(a0, a0 + 1, a0 + 3, a0, a0 + 3, a0 + 2);
    }
    // back faces (double-sided frond without paying for DoubleSide on the whole material)
    const b2 = b.count;
    for (const t of rows) {
      const n = normal(t).multiplyScalar(-1);
      for (const side of [1, -1]) {
        const p = mk(t, side);
        b.vert(p, n, side < 0 ? 0 : 1, t, 0.45 + 0.55 * t);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) {
      const a0 = b2 + r * 2;
      b.idx.push(a0, a0 + 1, a0 + 3, a0, a0 + 3, a0 + 2);
    }
  }
  return b.build();
}

function buildCrossedCards(w: number, h: number, count: number, upNormal = true): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const n = upNormal ? V(0, 1, 0) : V(-Math.sin(a), 0, Math.cos(a));
    addCard(b, V(-dx, 0, -dz), V(dx, 0, dz), V(dx, h, dz), V(-dx, h, -dz), n, n, n, n, [0.45, 0.45, 1, 1]);
  }
  return b.build();
}

function buildRock(): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 6);
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  g = mergeVertices(g, 1e-4);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = fbm(v.x * 2.2 + 3, v.y * 2.2 + v.z * 1.3, 4, 7) * 0.22 + fbm(v.x * 6, v.z * 6 + v.y * 5, 3, 8) * 0.06;
    // chiselled planes
    const flat = Math.round(v.y * 3) / 3;
    const r = 1 + n + (flat - v.y) * 0.04;
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y < -0.1 ? v.y * 0.6 : v.y, v.z);
    uv[i * 2] = (v.x + v.z * 0.5) * 0.7;
    uv[i * 2 + 1] = (v.y + v.z * 0.5) * 0.7;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function buildLog(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, 18, 10, false);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.z, v.x);
    const r = 1 + fbm(a * 1.5 + 4, v.y * 3, 3, 21) * 0.1;
    p.setXYZ(i, v.x * r, v.y, v.z * r);
  }
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 2);
  g.computeVertexNormals();
  return g;
}

function buildMushroom(variant: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const capCol = variant === 0 ? 0.9 : 0.6;
  // stem
  const stemPath = [V(0, 0, 0), V(0, 0.05, 0), V(0, 0.1, 0)];
  addTube(b, stemPath, [0.018, 0.014, 0.012], 8, 1, 1);
  // cap as a dome of rings
  const rings = 6, segs = 12;
  const base = b.count;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
  const ang = t * Math.PI * 0.5;
    const r = Math.sin(ang) * 0.06;
    const y = 0.1 + Math.cos(ang) * 0.035;
    for (let j = 0; j <= segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      const n = V(Math.cos(th) * Math.sin(ang), Math.cos(ang) * 0.9 + 0.1, Math.sin(th) * Math.sin(ang)).normalize();
      b.vert(V(Math.cos(th) * r, y, Math.sin(th) * r), n, 0.5, 0.5, capCol);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = base + i * (segs + 1) + j;
    b.idx.push(a, a + segs + 1, a + 1, a + 1, a + segs + 1, a + segs + 2);
  }
  return b.build();
}

// ------------------------------------------------------------------ wind
export function addWind(mat: THREE.Material, uTime: { value: number }, amp: number, heightK: number) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float ph = uTime * 1.5 + position.x * 0.7 + position.z * 0.5 + position.y * 0.3;
        #ifdef USE_INSTANCING
          ph += instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
        #endif
        float wf = ${amp.toFixed(3)} * clamp(position.y * ${heightK.toFixed(4)}, 0.0, 1.0);
        transformed.x += sin(ph) * wf + sin(ph * 2.3) * wf * 0.3;
        transformed.z += cos(ph * 0.83) * wf * 0.7;
        transformed.y += sin(ph * 1.7) * wf * 0.15;`
      );
  };
}

// ------------------------------------------------------------------ scatter management
interface Entry { mesh: THREE.InstancedMesh; mx: number; mz: number; range: number; minRange: number; shadowRange: number; step: number }

export class Forest {
  readonly group = new THREE.Group();
  readonly time = { value: 0 };
  entries: Entry[] = [];
  private dummy = new THREE.Object3D();
  private minRangeNext = 0;

  private view = 1;
  /** >1 = coarser scatter buckets (same draw calls, fewer small meshes, cheaper CPU culling) */
  private chBias = 2;
  /** the geometry used for trunks+canopies; those keep fine 32 m chunk culling */
  private treeGeoRef: THREE.BufferGeometry | null = null;

  constructor(world: World, q: { tex: number; aniso: number; shadows: boolean; view?: number }) {
    this.view = q.view ?? 1;
    this.chBias = this.view < 0.8 ? 4 : 2;
    const tq = { tex: q.tex, aniso: q.aniso };
    const bark = makeBarkTextures(tq, q.tex);
    const rock = makeRockTextures(tq, q.tex);
    const barkMat = new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normalMap, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.95, vertexColors: false });
    const rockMat = new THREE.MeshStandardMaterial({ map: rock.map, normalMap: rock.normalMap, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.9 });
    const leafMats = [0, 1, 2].map((v) => {
      const m = new THREE.MeshStandardMaterial({ map: makeLeafCard(v, tq), alphaTest: 0.45, roughness: 0.62, vertexColors: true, side: THREE.FrontSide });
      addWind(m, this.time, 0.22, 0.06);
      return m;
    });
    const bushMats = [0, 1].map((v) => {
      const m = new THREE.MeshStandardMaterial({ map: makeLeafCard(v + 1, tq), alphaTest: 0.45, roughness: 0.65, vertexColors: true });
      addWind(m, this.time, 0.05, 0.5);
      return m;
    });
    const fernMats = [0, 1].map((v) => {
      const m = new THREE.MeshStandardMaterial({ map: makeFernCard(v, tq), alphaTest: 0.4, roughness: 0.7, vertexColors: true });
      addWind(m, this.time, 0.06, 0.8);
      return m;
    });
    const grassMats = [0].map((v) => {
      const m = new THREE.MeshStandardMaterial({ map: makeGrassCard(v, tq), alphaTest: 0.4, roughness: 0.8, vertexColors: true });
      addWind(m, this.time, 0.07, 3.5);
      return m;
    });
    const flowerMat = new THREE.MeshStandardMaterial({ map: makeFlowerCard(tq), alphaTest: 0.4, roughness: 0.7, vertexColors: true });
    addWind(flowerMat, this.time, 0.07, 2.5);
    const mushMat = new THREE.MeshStandardMaterial({ roughness: 0.55, vertexColors: true, color: 0xd9b48a });

    // ---- trees: full-detail near LOD and a cheap far LOD (complementary distance ranges)
    const NEAR = 42 * this.view;
    for (let v = 0; v < 3; v++) {
      const list = world.trees.filter((t) => t.variant === v);
      const place = (t: (typeof list)[0], d: THREE.Object3D) => d.position.set(t.x, t.y, t.z);
      const orient = (t: (typeof list)[0], d: THREE.Object3D) => { d.rotation.y = t.rot; d.scale.setScalar(t.s); };
      const tint = (c: THREE.Color, i: number) => c.setHSL(0.26 + ((i * 37) % 17) * 0.004 - 0.02, 0.55, 0.42 + ((i * 53) % 11) * 0.012);
      const near = buildTree(v, 0);
      this.minRangeNext = 0;
      this.treeGeoRef ??= near.wood;
      this.scatter(list, near.wood, barkMat, place, orient, NEAR, 45, true);
      this.scatter(list, near.leaves, leafMats[v], place, orient, NEAR, 45, true, tint);
      const far = buildTree(v, 1);
      this.minRangeNext = NEAR;
      this.scatter(list, far.wood, barkMat, place, orient, 96, 0, false);
      this.scatter(list, far.leaves, leafMats[v], place, orient, 96, 0, false, tint);
      this.minRangeNext = 0;
    }
    // ---- understory
    for (let v = 0; v < 2; v++) {
      const bush = buildBush(v);
      this.scatter(world.bushes.filter((p) => p.variant === v), bush, bushMats[v], (p, d) => d.position.set(p.x, p.y - 0.05, p.z), (p, d) => { d.rotation.y = p.rot; d.scale.setScalar(p.s); }, 46, 22, true, (c, i) => c.setHSL(0.27 + ((i * 29) % 13) * 0.004, 0.5, 0.45 + ((i * 17) % 9) * 0.015));
      const fern = buildFernCards();
      if (v === 0) this.scatter(world.ferns, fern, fernMats[0], (p, d) => d.position.set(p.x, p.y - 0.02, p.z), (p, d) => { d.rotation.y = p.rot; d.scale.setScalar(p.s); }, 40, 0, false, (c, i) => c.setHSL(0.28 + ((i * 29) % 13) * 0.004, 0.5, 0.5 + ((i * 17) % 9) * 0.015));
    }
    const grassGeo = buildCrossedCards(0.7, 0.42, 3);
    for (let v = 0; v < 1; v++) {
      this.scatter(world.grass, grassGeo, grassMats[v], (p, d) => d.position.set(p.x, p.y - 0.02, p.z), (p, d) => { d.rotation.y = p.rot; d.scale.set(p.s, p.s * (0.8 + (p.rot % 1) * 0.5), p.s); }, 26, 0, false, (c, i) => c.setHSL(0.24 + ((i * 31) % 17) * 0.004, 0.55, 0.55 + ((i * 13) % 7) * 0.03));
    }
    this.scatter(world.flowers, buildCrossedCards(0.5, 0.5, 2), flowerMat, (p, d) => d.position.set(p.x, p.y - 0.02, p.z), (p, d) => { d.rotation.y = p.rot; d.scale.setScalar(p.s); }, 34, 0, false, (c) => c.setRGB(1.1, 1.1, 1.1));
    for (let v = 0; v < 1; v++) {
      this.scatter(world.mushrooms, buildMushroom(v), mushMat, (p, d) => d.position.set(p.x, p.y - 0.01, p.z), (p, d) => { d.rotation.y = p.rot; d.scale.setScalar(p.s * 1.4); }, 26, 0, true);
    }
    // ---- boulders & logs (match collision shapes exactly)
    const rockGeo = buildRock();
    const rocksAsPlants = world.rocks.map((r) => ({ ...r, s: 1, variant: 0 })) as unknown as (Plant & typeof world.rocks[0])[];
    this.scatter(rocksAsPlants, rockGeo, rockMat, (r, d) => d.position.set(r.x, r.y, r.z), (r, d) => { d.rotation.y = -r.rot; d.scale.set(r.rx, r.h, r.rz); }, 60, 32, true);
    const logGeo = buildLog();
    const logs = world.logs.map((l) => ({ ...l, s: 1, variant: 0, y: l.cy })) as unknown as (Plant & typeof world.logs[0])[];
    const up = V(0, 1, 0);
    this.scatter(logs, logGeo, barkMat, (l, d) => d.position.set(l.x, l.cy, l.z), (l, d) => {
      const dir = V(l.ax * Math.cos(l.tilt), Math.sin(l.tilt), l.az * Math.cos(l.tilt)).normalize();
      d.quaternion.setFromUnitVectors(up, dir);
      d.scale.set(l.r, Math.hypot(l.half * 2, l.y1 - l.y0), l.r);
    }, 84, 36, true);
  }

  private scatter<T extends { x: number; z: number }>(
    items: T[], geo: THREE.BufferGeometry, mat: THREE.Material,
    place: (it: T, d: THREE.Object3D) => void, orient: (it: T, d: THREE.Object3D) => void,
    range: number, shadowRange: number, castShadow: boolean,
    color?: (c: THREE.Color, i: number) => void
  ) {
    range *= this.view;
    shadowRange *= this.view;
    // Small scatter (ground cover) is bucketed into `chBias`-sized blocks: with 32 m chunks a single
    // species produced ~25 mostly-empty InstancedMeshes in range at once. Coarser buckets keep the
    // same culling behaviour for a fraction of the draw calls. Trees keep 32 m chunks so their
    // tighter far LOD still culls per chunk.
    const big = geo === this.treeGeoRef;
    const step = big ? CHUNK : CHUNK * this.chBias;
    const nb = Math.ceil((CHUNK * CHUNKS) / step);
    const halfC = (CHUNK * CHUNKS) / 2;
    const groups = new Map<number, T[]>();
    for (const it of items) {
      const cx = Math.min(nb - 1, Math.max(0, Math.floor((it.x + halfC) / step)));
      const cz = Math.min(nb - 1, Math.max(0, Math.floor((it.z + halfC) / step)));
      const key = cz * CHUNKS + cx;
      let arr = groups.get(key);
      if (!arr) groups.set(key, (arr = []));
      arr.push(it);
    }
    const c = new THREE.Color();
    groups.forEach((arr, key) => {
      const cx = key % nb;
      const cz = Math.floor(key / nb);
      const mesh = new THREE.InstancedMesh(geo, mat, arr.length);
      for (let i = 0; i < arr.length; i++) {
        const d = this.dummy;
        d.position.set(0, 0, 0);
        d.rotation.set(0, 0, 0);
        d.quaternion.identity();
        d.scale.set(1, 1, 1);
        place(arr[i], d);
        orient(arr[i], d);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        if (color) {
          color(c, i + key);
          mesh.setColorAt(i, c);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.entries.push({ mesh, mx: -halfC + (cx + 0.5) * step, mz: -halfC + (cz + 0.5) * step, range, minRange: this.minRangeNext, shadowRange: castShadow ? shadowRange : 0, step });
    });
  }

  update(px: number, pz: number, t: number) {
    this.time.value = t;
    for (const e of this.entries) {
      const d = Math.hypot(e.mx - px, e.mz - pz) - e.step * 0.75;
      const vis = d < e.range && (e.minRange === 0 || d >= e.minRange);
      if (e.mesh.visible !== vis) e.mesh.visible = vis;
      if (vis) e.mesh.castShadow = d < e.shadowRange && e.shadowRange > 0;
    }
  }

  get drawCalls() {
    let n = 0;
    for (const e of this.entries) if (e.mesh.visible) n++;
    return n;
  }

  dispose() {
    for (const e of this.entries) {
      // geometries are shared per species, materials per species: dispose the unique set once
      e.mesh.geometry.dispose();
      const mats = Array.isArray(e.mesh.material) ? e.mesh.material : [e.mesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        m.dispose();
      }
    }
    this.entries.length = 0;
    this.group.clear();
  }
}
