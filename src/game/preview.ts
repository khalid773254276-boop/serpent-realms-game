// Dev-only model preview: renders the snake alone in a neutral studio so the anatomy, scale
// pattern, ventral scutes and eyes can be inspected without the forest. Loaded via ?preview=1.
// This module is only imported dynamically, so it never reaches a normal gameplay boot path.
import * as THREE from "three";
import { SnakeSim } from "./snakeSim";
import { SnakeMesh } from "./snakeMesh";
import { World } from "./world";
import { makeGroundTextures } from "./textures";

export async function startPreview(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b2420);
  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.02, 40);

  // neutral studio: soft sky + key light + rim light
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x8899a0);
  const env = pmrem.fromScene(envScene, 0.1);
  scene.environment = env.texture;
  const hemi = new THREE.HemisphereLight(0xdfefff, 0x2b2a20, 1.4);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff2d6, 3.2);
  key.position.set(2.5, 4, 2.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 12 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbcd7ff, 1.6);
  rim.position.set(-3, 2.4, -2.6);
  scene.add(rim);

  const world = new World(0.05);
  const sim = new SnakeSim(world, 0, 0, 0);
  const mesh = new SnakeMesh({ tex: 1024, aniso: 8, radial: 32, rich: true });
  scene.add(mesh.group);
  // a neutral ground plane textured with the real litter texture so the belly reads correctly
  const g = makeGroundTextures({ tex: 512, aniso: 8 }, 512);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ map: g.map, normalMap: g.normalMap, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const params = new URLSearchParams(location.search);
  const view = params.get("view") ?? "chase";
  const len = Number(params.get("len") ?? "2.6");

  let t = 0;
  const setCam = () => {
    const s = sim;
    if (view === "head") {
      // look from the snout tip back down the body: the only framing that is never occluded
      const i0 = s.ringIndexAt(0.06 * s.k);
      const tip = new THREE.Vector3(s.cx[i0], s.cy[i0], s.cz[i0]);
      const fh = new THREE.Vector3(s.fwdX, 0, s.fwdZ).normalize();
      camera.position.copy(tip).addScaledVector(fh, 0.42 * s.k).add(new THREE.Vector3(0, 0.12 * s.k, 0));
      camera.lookAt(tip.x - fh.x * 0.15, tip.y + 0.01, tip.z - fh.z * 0.15);
      camera.fov = 30;
    } else if (view === "side") {
      const i = s.ringIndexAt(s.length * 0.3);
      const p = new THREE.Vector3(s.cx[i], s.cy[i], s.cz[i]);
      const r = new THREE.Vector3(s.rx[i], s.ry[i], s.rz[i]);
      camera.position.copy(p).addScaledVector(r, 1.6 * s.k).add(new THREE.Vector3(0, 0.45, 0));
      camera.lookAt(p.x, p.y + 0.04, p.z);
      camera.fov = 44;
    } else if (view === "belly") {
      const i = s.ringIndexAt(s.length * 0.55);
      const p = new THREE.Vector3(s.cx[i], s.cy[i], s.cz[i]);
      const r = new THREE.Vector3(s.rx[i], s.ry[i], s.rz[i]);
      camera.position.copy(p).addScaledVector(r, 0.85 * s.k).add(new THREE.Vector3(0, -0.3 * s.k, 0));
      camera.lookAt(p.x, p.y - 0.006, p.z);
      camera.fov = 40;
    } else {
      const i = s.ringIndexAt(s.length * 0.35);
      const p = new THREE.Vector3(s.cx[i], s.cy[i], s.cz[i]);
      camera.position.set(p.x + 0.9, p.y + 1.15, p.z + 1.5);
      camera.lookAt(p.x, p.y + 0.05, p.z);
      camera.fov = 42;
    }
    camera.updateProjectionMatrix();
  };

  const loop = () => {
    requestAnimationFrame(loop);
    t += 1 / 60;
    const a = Math.sin(t * 0.4) * 0.25;
    sim.update(1 / 60, { dirX: Math.cos(a), dirZ: Math.sin(a), sprint: len > 5, strike: false });
    if (sim.length < len) sim.grow(0.02, 0);
    mesh.update(sim, 1 / 60);
    setCam();
    renderer.render(scene, camera);
  };
  sim.grow(len - 2.6, 0);
  for (let i = 0; i < 120; i++) sim.update(1 / 60, { dirX: 1, dirZ: 0.1, sprint: false, strike: false });
  loop();
  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });
  return { renderer, scene, camera, sim, mesh };
}
