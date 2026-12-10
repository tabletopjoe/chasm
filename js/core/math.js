// =====================================================================
// Small maths helpers shared everywhere: seeded random numbers, value
// noise, easing. Nothing here touches the scene.
// =====================================================================
import * as THREE from "three";

export const { smoothstep, lerp } = THREE.MathUtils;
export const UP = new THREE.Vector3(0, 1, 0);

// A seeded random number generator: the same seed gives the same sequence
// every time, so scenery (and armour shades) look the same every reload.
export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise: random heights on an integer grid, smoothly blended between.
export function hash(x, z) { // 0 … 1, the same for the same integer (x, z)
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz); // smooth blend
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// "Fractal" noise: several layers of noise, each finer and fainter.
export function fbm(x, z, octaves) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) { sum += noise(x * freq, z * freq) * amp; amp *= 0.5; freq *= 2; }
  return sum;
}

export const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2); // slow-fast-slow
export const rnd = (a, b) => a + Math.random() * (b - a); // unseeded: for effects that needn't repeat
