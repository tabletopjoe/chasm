// =====================================================================
// The ocean (a level of kind "ocean", see data/levels.js): open water to
// the horizon, no land yet.
//
// The swell is a handful of sine waves rolling in different directions
// (the level's `water.waves`). The SAME sum is used twice:
//   • in the water's shader, to shape the surface and light it
//   • as the level's heightAt(), so "the ground" is the water surface:
//     she stands, runs and lands on the moving swell, and can never go
//     under it. Debris floats on it the same way.
// On top of that the shader adds fine ripples that only affect the light
// (no height), for sparkle.
//
// The water is one big square that follows her (snapped to a grid so the
// waves don't slide), reaching past the fog, so it looks endless.
// =====================================================================
import * as THREE from "three";

const SIZE = 2000, SEGS = 200;     // the water square: units across, cells across
const SNAP = SIZE / SEGS;          // it moves in whole cells
const G = 9.8;                     // for wave speed: long waves travel faster, like real swell
const MAX_WAVES = 8;

// The level's waves as numbers the shader and heightAt share:
// direction (unit x, z), k = 2π / length, amplitude, ω = angular speed.
function prepareWaves(list) {
  if (list.length > MAX_WAVES) throw new Error(`ocean: at most ${MAX_WAVES} waves`);
  return list.map(({ amp, length, dir, speed = 1, sharp = 0 }) => {
    const a = (dir * Math.PI) / 180, k = (Math.PI * 2) / length;
    return { dx: Math.sin(a), dz: -Math.cos(a), k, amp, w: Math.sqrt(G * k) * speed, sharp };  // dir 0 = rolling toward -z
  });
}

// The shape of one wave at phase `ph`, from -1 (trough) to +1 (crest).
// sharp = 0: a plain sine. sharp > 0: the crest pinched into a peak and the
// trough widened and flattened (choppy water): 2·e^(sharp·(sin − 1)) − 1.
// waveShape() also returns d(shape)/d(phase), for the slope.
const WAVE_GLSL = /* glsl */ `
  vec2 waveShape(float ph, float sharp) {
    float s = sin(ph), c = cos(ph);
    if (sharp <= 0.0) return vec2(s, c);
    float e = exp(sharp * (s - 1.0));
    return vec2(2.0 * e - 1.0, 2.0 * sharp * c * e);
  }`;
function waveShape(ph, sharp) {
  const s = Math.sin(ph);
  return sharp > 0 ? 2 * Math.exp(sharp * (s - 1)) - 1 : s;
}

const vertexShader = /* glsl */ `
  uniform float time, seaLevel;
  uniform vec4 waves[${MAX_WAVES}];   // (dir x, dir z, k, amplitude)
  uniform float omega[${MAX_WAVES}], sharp[${MAX_WAVES}];
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  ${WAVE_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float h = 0.0;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = waves[i];
      h += w.w * waveShape(dot(w.xy, wp.xz) * w.z - time * omega[i], sharp[i]).x;
    }
    wp.y = seaLevel + h;
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const fragmentShader = /* glsl */ `
  uniform float time, seaLevel, ampSum, ripples;
  uniform vec4 waves[${MAX_WAVES}];
  uniform float omega[${MAX_WAVES}], sharp[${MAX_WAVES}];
  uniform vec3 deep, shallow, foam, zenith, horizon, sunDir, sunColor;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  ${WAVE_GLSL}

  void main() {
    vec2 p = vWorld.xz;
    // Height and slope of the swell here (the slope gives the normal).
    float h = 0.0; vec2 slope = vec2(0.0);
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = waves[i];
      float ph = dot(w.xy, p) * w.z - time * omega[i];
      vec2 sh = waveShape(ph, sharp[i]);
      h += w.w * sh.x;
      slope += w.xy * (w.w * w.z * sh.y);
    }
    // Fine ripples: light only, a fan of short waves in many directions,
    // faded out with distance so they don't shimmer.
    float dist = length(cameraPosition - vWorld);
    float near = ripples * (1.0 - smoothstep(25.0, 260.0, dist));
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float a = fi * 2.39996 + 0.7;                  // golden-angle spread: no two alike
      float len = 9.0 * pow(0.72, fi);               // 9 … ~1.2 units
      float k = 6.2832 / len;
      vec2 d = vec2(cos(a), sin(a));
      float ph = dot(d, p) * k - time * sqrt(9.8 * k) + fi * 1.7;
      slope += near * d * (0.05 * cos(ph));
    }
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

    vec3 V = normalize(cameraPosition - vWorld);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    vec3 R = reflect(-V, n);
    vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.6, max(R.y, 0.0)));

    // The water's own colour: deeper in the troughs, lighter on the crests,
    // lit a little by the sun through the face of each wave.
    float crest = clamp(h / ampSum * 0.5 + 0.5, 0.0, 1.0);
    vec3 body = mix(deep, shallow, crest * crest);
    body *= 0.55 + 0.45 * max(dot(n, sunDir), 0.0);
    body += shallow * 0.35 * pow(max(dot(-V, sunDir), 0.0), 4.0) * crest;   // light glowing through crests toward the sun

    vec3 col = mix(body, sky, fresnel);
    float s = max(dot(R, sunDir), 0.0);
    col += sunColor * (pow(s, 600.0) * 6.0 + pow(s, 60.0) * 0.25);             // sun glint, and a wider sheen

    // A faint whitening on the very highest crests (real foam: later).
    col = mix(col, foam, smoothstep(0.9, 1.0, crest) * 0.18);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// level: the ocean's data; root: the level's group; sky: the sky dome (its
// colour uniforms are shared, so the reflections follow the atmosphere);
// sun: the sun light (its colour); sunDir: toward the sun.
export function buildOcean(level, root, { sky, sun, sunDir }) {
  const W = level.water, waves = prepareWaves(W.waves);
  const skyU = sky.material.uniforms;
  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    time: { value: 0 },
    seaLevel: { value: W.level },
    waves: { value: waves.map((w) => new THREE.Vector4(w.dx, w.dz, w.k, w.amp)).concat(Array.from({ length: MAX_WAVES - waves.length }, () => new THREE.Vector4())) },
    omega: { value: waves.map((w) => w.w).concat(Array(MAX_WAVES - waves.length).fill(0)) },
    sharp: { value: waves.map((w) => w.sharp).concat(Array(MAX_WAVES - waves.length).fill(0)) },
    ampSum: { value: waves.reduce((s, w) => s + w.amp, 0) || 1 },
    ripples: { value: W.ripples ?? 1 },
    deep: { value: new THREE.Color(W.deep) },
    shallow: { value: new THREE.Color(W.shallow) },
    foam: { value: new THREE.Color(W.foam) },
    zenith: skyU.zenith, horizon: skyU.horizon,   // shared with the sky dome
    sunDir: { value: sunDir },
    sunColor: { value: sun.color },
  };
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(SIZE, SIZE, SEGS, SEGS).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, fog: true, toneMapped: false }), // untonemapped, like the sky it reflects
  );
  water.frustumCulled = false;
  root.add(water);

  let t = 0;
  // The surface height at (x, z) right now: the same sum as the shader.
  const heightAt = (x, z) => {
    let h = W.level;
    for (const w of waves) h += w.amp * waveShape((w.dx * x + w.dz * z) * w.k - t * w.w, w.sharp);
    return h;
  };

  const { radius, ceiling } = level.bounds;
  return {
    heightAt,
    // A round patch of sea she can't leave, and a height limit.
    keepInBounds(pos, vel) {
      const d = Math.hypot(pos.x - level.spawn.x, pos.z - level.spawn.z);
      if (d > radius) {
        const nx = (pos.x - level.spawn.x) / d, nz = (pos.z - level.spawn.z) / d;
        pos.x = level.spawn.x + nx * radius; pos.z = level.spawn.z + nz * radius;
        const out = vel.x * nx + vel.z * nz;
        if (out > 0) { vel.x -= nx * out; vel.z -= nz * out; }
      }
      if (pos.y > ceiling) { pos.y = ceiling; vel.y = Math.min(vel.y, 0); }
    },
    // Roll the waves on, and keep the water centred under her.
    update(dt, x, z) {
      t += dt;
      uniforms.time.value = t;
      water.position.set(Math.round(x / SNAP) * SNAP, 0, Math.round(z / SNAP) * SNAP);
    },
  };
}
