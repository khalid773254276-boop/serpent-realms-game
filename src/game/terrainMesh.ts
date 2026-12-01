// Chunked terrain with two LODs (0.5 m near / 2 m far), skirts to hide LOD cracks, and a blended
// PBR ground material (leaf-litter / dirt splat, macro-tiling break, vertex-tinted moss).
import * as THREE from "three";
import { CHUNK, CHUNKS, HALF, WATER_LEVEL, World } from "./world";
import { fbm, smoothstep, clamp } from "./noise";
import { makeGroundTextures, makeWaterNormal } from "./textures";

const LOD0_SEGS = 64;
const LOD1_SEGS = 16;
const SKIRT = 1.6;
const UV_SCALE = 1 / 3.2;

function buildChunkGeometry(hf: (x: number, z: number) => number, cx: number, cz: number, segs: number, fineNormals: boolean) {
  const th = hf;
  const x0 = -HALF + cx * CHUNK;
  const z0 = -HALF + cz * CHUNK;
  const step = CHUNK / segs;
  const n = segs + 1;
  const pad = n + 2;
  // padded height grid (1 sample border) for slope-accurate normals without extra noise evals
  let grid: Float32Array | null = null;
  if (fineNormals) {
    grid = new Float32Array(pad * pad);
    for (let j = 0; j < pad; j++) for (let i = 0; i < pad; i++) grid[j * pad + i] = th(x0 + (i - 1) * step, z0 + (j - 1) * step);
  }
  const skirtCount = segs * 4;
  const vcount = n * n + (skirtCount + 4);
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);
  const col = new Float32Array(vcount * 3);
  const splat = new Float32Array(vcount);
  const skirtSrc: number[] = [];

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const wx = x0 + i * step;
      const wz = z0 + j * step;
      const vi = j * n + i;
      let h: number, nx: number, ny: number, nz: number;
      if (grid) {
        h = grid[(j + 1) * pad + (i + 1)];
        const dx = (grid[(j + 1) * pad + (i + 2)] - grid[(j + 1) * pad + i]) / (2 * step);
        const dz = (grid[(j + 2) * pad + (i + 1)] - grid[j * pad + (i + 1)]) / (2 * step);
        const l = Math.hypot(dx, 1, dz);
        nx = -dx / l; ny = 1 / l; nz = -dz / l;
      } else {
        h = th(wx, wz);
        const e = 0.5;
        const dx = (th(wx + e, wz) - th(wx - e, wz)) / (2 * e);
        const dz = (th(wx, wz + e) - th(wx, wz - e)) / (2 * e);
        const l = Math.hypot(dx, 1, dz);
        nx = -dx / l; ny = 1 / l; nz = -dz / l;
      }
      pos[vi * 3] = wx; pos[vi * 3 + 1] = h; pos[vi * 3 + 2] = wz;
      nor[vi * 3] = nx; nor[vi * 3 + 1] = ny; nor[vi * 3 + 2] = nz;
      uv[vi * 2] = wx * UV_SCALE; uv[vi * 2 + 1] = wz * UV_SCALE;
      // macro tint: moss patches, drier leaf litter, dark wet soil near water
      const slope = Math.sqrt(1 - ny * ny) / Math.max(ny, 0.01);
      const moss = smoothstep(0.1, 0.55, fbm(wx / 14, wz / 14, 3, 91));
      const dry = smoothstep(-0.1, 0.5, fbm(wx / 40 + 7, wz / 40, 2, 92));
      const wet = 1 - smoothstep(WATER_LEVEL, WATER_LEVEL + 1.4, h);
      let r = 1 - moss * 0.28 + dry * 0.12;
      let g = 1 + moss * 0.22 - dry * 0.04;
      let b = 1 - moss * 0.38;
      const dk = 1 - wet * 0.45;
      col[vi * 3] = r * dk; col[vi * 3 + 1] = g * dk; col[vi * 3 + 2] = b * dk;
      splat[vi] = clamp(smoothstep(0.55, 1.1, slope + fbm(wx / 5, wz / 5, 2, 93) * 0.15) + wet * 0.5, 0, 1);
      // remember edges for skirts
      if (i === 0 || j === 0 || i === n - 1 || j === n - 1) skirtSrc.push(vi);
    }
  }
  // skirts
  const idx: number[] = [];
  for (let j = 0; j < segs; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const skirtIndex = new Map<number, number>();
  let next = n * n;
  for (const vi of skirtSrc) {
    pos[next * 3] = pos[vi * 3]; pos[next * 3 + 1] = pos[vi * 3 + 1] - SKIRT; pos[next * 3 + 2] = pos[vi * 3 + 2];
    nor[next * 3] = nor[vi * 3]; nor[next * 3 + 1] = nor[vi * 3 + 1]; nor[next * 3 + 2] = nor[vi * 3 + 2];
    uv[next * 2] = uv[vi * 2]; uv[next * 2 + 1] = uv[vi * 2 + 1];
    col[next * 3] = col[vi * 3]; col[next * 3 + 1] = col[vi * 3 + 1]; col[next * 3 + 2] = col[vi * 3 + 2];
    splat[next] = splat[vi];
    skirtIndex.set(vi, next++);
  }
  const quad = (a: number, b: number) => {
    const sa = skirtIndex.get(a)!;
    const sb = skirtIndex.get(b)!;
    idx.push(a, b, sa, sa, b, sb);
    idx.push(b, a, sb, sb, a, sa); // double sided skirt (cheap, avoids winding issues)
  };
  for (let i = 0; i < segs; i++) {
    quad(i, i + 1); // z = z0 row
    quad((n - 1) * n + i, (n - 1) * n + i + 1);
    quad(i * n, (i + 1) * n);
    quad(i * n + n - 1, (i + 1) * n + n - 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos.subarray(0, next * 3), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor.subarray(0, next * 3), 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv.subarray(0, next * 2), 2));
  geo.setAttribute("color", new THREE.BufferAttribute(col.subarray(0, next * 3), 3));
  geo.setAttribute("splat", new THREE.BufferAttribute(splat.subarray(0, next), 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  readonly water: THREE.Mesh;
  private chunks: { mesh: THREE.Mesh; lod0: THREE.BufferGeometry; lod1: THREE.BufferGeometry; cx: number; cz: number; mx: number; mz: number }[] = [];
  private waterNormal: THREE.DataTexture;
  private waterTime = { value: 0 };
  material: THREE.MeshStandardMaterial;

  constructor(world: World, q: { tex: number; aniso: number }) {
    const hf = (x: number, z: number) => world.terrainAt(x, z);
    const tex = makeGroundTextures(q, q.tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 0.96,
      metalness: 0,
      vertexColors: true,
    });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.dirtMap = { value: tex.dirtMap };
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float splat;\nvarying float vSplat;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSplat = splat;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D dirtMap;\nvarying float vSplat;")
        .replace(
          "#include <map_fragment>",
          `
          vec4 tA = texture2D( map, vMapUv );
          vec4 tB = texture2D( map, vMapUv * 0.137 + vec2(0.31, 0.77) );
          vec4 litter = vec4( tA.rgb * (tB.rgb * 1.7 + 0.25), 1.0 );
          vec4 dirt = texture2D( dirtMap, vMapUv * 1.3 ) * texture2D( dirtMap, vMapUv * 0.19 ) * 2.2;
          diffuseColor *= mix( litter, dirt, vSplat );
          `
        );
    };
    this.material = mat;

    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        const lod0 = buildChunkGeometry(hf, cx, cz, LOD0_SEGS, true);
        const lod1 = buildChunkGeometry(hf, cx, cz, LOD1_SEGS, false);
        const mesh = new THREE.Mesh(lod1, mat);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        this.chunks.push({ mesh, lod0, lod1, cx, cz, mx: -HALF + (cx + 0.5) * CHUNK, mz: -HALF + (cz + 0.5) * CHUNK });
      }
    }

    // water surface
    this.waterNormal = makeWaterNormal(q);
    this.waterNormal.repeat.set(40, 40);
    const wm = new THREE.MeshPhysicalMaterial({
      color: 0x16302c,
      roughness: 0.035,
      metalness: 0.0,
      transparent: true,
      opacity: 0.94,
      normalMap: this.waterNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      envMapIntensity: 1.15,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      thickness: 0.6,
      attenuationColor: new THREE.Color(0x2c6b57),
      attenuationDistance: 2.5,
    });
    // ripple the surface in world space: UV from the lake plane, scrolled by time
    wm.onBeforeCompile = (sh) => {
      sh.uniforms.uWaterTime = this.waterTime;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vWaterUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWaterUv = position.xy * 0.02;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vWaterUv;\nuniform float uWaterTime;")
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          vec3 nA = texture2D( normalMap, vWaterUv + vec2( uWaterTime * 0.006, uWaterTime * 0.004 ) ).xyz * 2.0 - 1.0;
          vec3 nB = texture2D( normalMap, vWaterUv * 0.53 + vec2( -uWaterTime * 0.004, uWaterTime * 0.0055 ) ).xyz * 2.0 - 1.0;
          vec3 ripple = normalize( vec3( ( nA.xy + nB.xy ) * normalScale, 1.0 ) );
          normal = normalize( tbn * ripple );`
        )
        .replace(
          "#include <opaque_fragment>",
          `
          float fres = pow( 1.0 - saturate( dot( normalize( vViewPosition ), normal ) ), 4.0 );
          // a lake is dark green-teal in the body and sky-bright only at grazing angles
          vec3 deepTint = vec3( 0.055, 0.16, 0.14 );
          outgoingLight = mix( outgoingLight * deepTint * 2.2, outgoingLight, fres );
          outgoingLight = mix( outgoingLight, vec3( 0.5, 0.62, 0.66 ), fres * 0.29 );
          diffuseColor.a = mix( 0.94, 0.98, fres );
          #include <opaque_fragment>`
        );
    };
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK * CHUNKS * 1.4, CHUNK * CHUNKS * 1.4, 1, 1), wm);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_LEVEL;
    this.water.renderOrder = 2;
    this.group.add(this.water);
  }

  update(px: number, pz: number, t: number) {
    for (const c of this.chunks) {
      const d = Math.hypot(c.mx - px, c.mz - pz);
      const wantNear = d < CHUNK * 1.6;
      const g = wantNear ? c.lod0 : c.lod1;
      if (c.mesh.geometry !== g) c.mesh.geometry = g;
      c.mesh.visible = d < 170;
    }
    this.waterNormal.offset.set(t * 0.012, t * 0.007);
    this.waterTime.value = t;
  }

  dispose() {
    for (const c of this.chunks) {
      c.lod0.dispose();
      c.lod1.dispose();
    }
    this.chunks.length = 0;
    (this.material.map as THREE.Texture | null)?.dispose();
    (this.material.normalMap as THREE.Texture | null)?.dispose();
    this.material.dispose();
    this.waterNormal.dispose();
    (this.water.material as THREE.Material).dispose();
    this.water.geometry.dispose();
    this.group.clear();
  }
}
