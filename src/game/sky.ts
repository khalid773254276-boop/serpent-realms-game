// Procedural sky dome (gradient + sun glow) and image-based lighting from it.
import * as THREE from "three";

export const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.42).normalize();
export const FOG_COLOR = new THREE.Color(0.58, 0.7, 0.66);

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sunDir: { value: SUN_DIR.clone() } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        vec4 p = modelViewMatrix * vec4(position,1.0);
        gl_Position = projectionMatrix * p;
        gl_Position.z = gl_Position.w; // always at far plane
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform vec3 sunDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 horizon = vec3(0.70, 0.80, 0.76);
        vec3 mid = vec3(0.36, 0.58, 0.80);
        vec3 zenith = vec3(0.12, 0.30, 0.62);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
        col = mix(col, zenith, smoothstep(0.2, 0.9, h));
        col = mix(vec3(0.35,0.42,0.38), col, smoothstep(-0.2, 0.0, h));
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        col += vec3(1.0,0.85,0.6) * pow(sd, 6.0) * 0.35;
        col += vec3(1.0,0.92,0.75) * pow(sd, 64.0) * 0.9;
        col += vec3(1.0,0.97,0.9) * smoothstep(0.9993, 0.9998, sd) * 6.0;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene();
  const sky = createSky();
  // for PMREM the dome must not be camera-clamped; use plain material
  (sky.material as THREE.ShaderMaterial).vertexShader = `
      varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
  s.add(sky);
  // warm green bounce from the canopy / ground
  const ground = new THREE.Mesh(
    new THREE.SphereGeometry(400, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 0.14, 0.07), side: THREE.BackSide })
  );
  s.add(ground);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02);
  pm.dispose();
  (sky.material as THREE.Material).dispose();
  return rt.texture;
}
