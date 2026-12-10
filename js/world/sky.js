// =====================================================================
// Sky + sun. The sky is a huge inside-out sphere that follows the
// camera, painted by a small shader: indigo overhead fading to mauve then
// orange at the horizon, with a glowing sun disc. Plus the level's
// lights, and an environment map of the sky for shiny things to reflect.
// =====================================================================
import * as THREE from "three";
import { renderer } from "../core/engine.js";

// Builds the sky dome and lights into `root`, coloured like the level's
// first zone (applyAtmosphere() blends them as she travels).
// Returns { sky, sun, hemi, sunDir }.
export function buildSky(level, root) {
  const SUN_DIR = new THREE.Vector3(...level.sunDir).normalize();
  const first = level.zones[0];

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1000, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: {
        sunDir:  { value: SUN_DIR },
        zenith:  { value: new THREE.Color(first.sky.zenith) },
        mid:     { value: new THREE.Color(first.sky.mid) },
        horizon: { value: new THREE.Color(first.sky.horizon) },
        glow:    { value: new THREE.Color(first.sky.glow) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position; // direction from the sphere's center = view direction
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sunDir, zenith, mid, horizon, glow;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;                                   // -1 straight down … +1 straight up
          vec3 col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
          col = mix(col, zenith, smoothstep(0.2, 0.8, h));
          float s = max(dot(d, sunDir), 0.0);              // 1.0 when looking right at the sun
          col += glow * pow(s, 6.0) * 0.6;                 // wide warm halo
          col += glow * pow(s, 60.0) * 0.8;                // tight bright halo
          col = mix(col, vec3(1.0, 0.93, 0.78), smoothstep(0.9985, 0.9992, s)); // the disc itself
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  root.add(sky);

  // Lights: a warm low sun that casts long shadows, plus a sky/ground fill
  // (peach from above, deep rust bounced up from the sand).
  const hemi = new THREE.HemisphereLight(first.light.sky, first.light.ground, first.light.fill);
  root.add(hemi);
  const sun = new THREE.DirectionalLight(first.light.sun, first.light.sunPower);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 300 });
  root.add(sun);
  root.add(sun.target); // the sun follows the player (see main.js) so nearby shadows stay sharp

  return { sky, sun, hemi, sunDir: SUN_DIR };
}

// Blend the sky, fog and light between zones: `w` = zone weights at the
// viewer (see zones.js). Called every frame, so crossing from one zone
// into the next changes the air gradually.
const mixC = new THREE.Color(), oneC = new THREE.Color();
function blendColor(target, w, zones, get) {
  mixC.setRGB(0, 0, 0);
  for (let i = 0; i < zones.length; i++) {
    if (w[i] < 1e-4) continue;
    oneC.setHex(get(zones[i]));
    mixC.r += oneC.r * w[i]; mixC.g += oneC.g * w[i]; mixC.b += oneC.b * w[i];
  }
  target.copy(mixC);
}
export function applyAtmosphere(world, fog, w) {
  const zones = world.level.zones, u = world.sky.material.uniforms;
  for (const k of ["zenith", "mid", "horizon", "glow"]) blendColor(u[k].value, w, zones, (Z) => Z.sky[k]);
  fog.color.copy(u.horizon.value); // fog fades into the horizon
  let near = 0, far = 0, fill = 0, power = 0;
  for (let i = 0; i < zones.length; i++) {
    near += zones[i].fog.near * w[i]; far += zones[i].fog.far * w[i];
    fill += zones[i].light.fill * w[i]; power += zones[i].light.sunPower * w[i];
  }
  fog.near = near; fog.far = far;
  blendColor(world.hemi.color, w, zones, (Z) => Z.light.sky);
  blendColor(world.hemi.groundColor, w, zones, (Z) => Z.light.ground);
  blendColor(world.sun.color, w, zones, (Z) => Z.light.sun);
  world.hemi.intensity = fill;
  world.sun.intensity = power;
}

// Reflections: metal and gloss need something to reflect. We render the
// sky (plus a dark rust "ground") into an environment map with
// PMREMGenerator, and give it ONLY to shiny materials (her armour, the
// sword) — so they reflect the sunset while the desert keeps its matte look.
export function buildEnvMap(sky) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(sky.geometry, sky.material));
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(900, 16).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x5a2414 }),
  );
  envGround.position.y = -20;
  envScene.add(envGround);
  return pmrem.fromScene(envScene, 0.02, 0.1, 2000).texture;
}
