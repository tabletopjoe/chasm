// =====================================================================
// Particles: embers (glowing, additive) and smoke / dust (soft puffs).
// Each system is a fixed pool of points reused round-robin; emit…() puts
// new ones in, updateParticles() moves and fades them each frame.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { rnd } from "../core/math.js";

const puffTex = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d"), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)"); grad.addColorStop(0.4, "rgba(255,255,255,0.5)"); grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

function makeParticles(max, size, blending) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 4)); // 4 components = per-particle alpha
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    size, map: puffTex, vertexColors: true, transparent: true, depthWrite: false, blending, sizeAttenuation: true,
  }));
  points.frustumCulled = false;
  scene.add(points);
  return { max, pos, col, geo, next: 0, vel: new Float32Array(max * 3), age: new Float32Array(max).fill(1), life: new Float32Array(max).fill(1),
    rgba: new Float32Array(max * 4), drag: new Float32Array(max), lift: new Float32Array(max) };
}
const embers = makeParticles(1500, 0.14, THREE.AdditiveBlending);
const smoke = makeParticles(700, 1.7, THREE.NormalBlending);
const spray = makeParticles(1200, 9, THREE.NormalBlending); // (big: thrown up by a colossus)

function emit(ps, x, y, z, vx, vy, vz, life, r, g, b, a, drag = 1, lift = 0) {
  const i = ps.next; ps.next = (i + 1) % ps.max;
  ps.pos.set([x, y, z], i * 3); ps.vel.set([vx, vy, vz], i * 3);
  ps.rgba.set([r, g, b, a], i * 4);
  ps.age[i] = 0; ps.life[i] = life; ps.drag[i] = drag; ps.lift[i] = lift;
  ps.idle = false;
}
export function emitEmbers(p, n, speed, spread) {
  for (let i = 0; i < n; i++)
    emit(embers, p.x + rnd(-spread, spread), p.y + rnd(-spread, spread), p.z + rnd(-spread, spread),
      rnd(-speed, speed), rnd(0.3, 1.4) * speed, rnd(-speed, speed), rnd(0.6, 1.6), 1, rnd(0.35, 0.6), 0.12, 1, 1.5, 1.2);
}
export function emitPuffs(p, n, spread, rgb, a, rise, life = 2.5) {
  for (let i = 0; i < n; i++)
    emit(smoke, p.x + rnd(-spread, spread), p.y + rnd(-spread * 0.5, spread), p.z + rnd(-spread, spread),
      rnd(-0.6, 0.6), rnd(0.2, 0.8) * rise, rnd(-0.6, 0.6), rnd(0.7, 1.3) * life, rgb[0], rgb[1], rgb[2], a, 1.2, rise * 0.6);
}
// Sea spray: white water thrown up from p (spread round it), falling back.
export function emitSpray(p, n, spread, speed) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, out = rnd(0.55, 1); // (a ring: the middle is the body)
    emit(spray, p.x + Math.cos(a) * spread * out, p.y + rnd(0, spread * 0.3), p.z + Math.sin(a) * spread * out,
      Math.cos(a) * out * speed * 0.45, rnd(0.5, 1.2) * speed, Math.sin(a) * out * speed * 0.45,
      rnd(1.2, 2.4), rnd(0.82, 0.95), rnd(0.92, 0.98), 1, rnd(0.6, 0.9), 0.25, -speed * 0.55);
  }
}
export const SMOKE_RGB = [0.16, 0.14, 0.13], DUST_RGB = [0.66, 0.46, 0.32];

function updateSystem(ps, dt, fadeIn) {
  if (ps.idle) return; // nothing alive: skip the loop and the upload
  let alive = 0;
  for (let i = 0; i < ps.max; i++) {
    const o3 = i * 3, o4 = i * 4;
    if (ps.age[i] >= ps.life[i]) { ps.col[o4 + 3] = 0; continue; }
    alive++;
    ps.age[i] += dt;
    const k = 1 - Math.min(1, ps.drag[i] * dt);
    ps.vel[o3] *= k; ps.vel[o3 + 1] = ps.vel[o3 + 1] * k + ps.lift[i] * dt; ps.vel[o3 + 2] *= k;
    ps.pos[o3] += ps.vel[o3] * dt; ps.pos[o3 + 1] += ps.vel[o3 + 1] * dt; ps.pos[o3 + 2] += ps.vel[o3 + 2] * dt;
    const u = ps.age[i] / ps.life[i];
    const fade = (1 - u) * (fadeIn ? Math.min(1, u * 6) : 1);
    ps.col[o4] = ps.rgba[o4]; ps.col[o4 + 1] = ps.rgba[o4 + 1]; ps.col[o4 + 2] = ps.rgba[o4 + 2];
    ps.col[o4 + 3] = ps.rgba[o4 + 3] * fade;
  }
  if (!alive) ps.idle = true; // this last upload clears them; then rest until the next emit
  ps.geo.attributes.position.needsUpdate = true;
  ps.geo.attributes.color.needsUpdate = true;
}
export function updateParticles(dt) {
  updateSystem(embers, dt, false);
  updateSystem(smoke, dt, true);
  updateSystem(spray, dt, true);
}
