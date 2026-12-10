// =====================================================================
// Energy orb: hold Q, then hold right-click to charge, release to throw.
// The same hands-out pose as the beam, but instead of a stream she
// gathers crystal energy into a ball of light between her palms. The
// moment right-click goes down the orb takes ORB_MIN (5 energy);
// while it's held, more flows in from the bar (ORB_CHARGE_RATE) until the
// orb holds ORB_MAX (70 energy), where it stops — she can hold a full orb as
// long as she likes (the bar doesn't refill while she holds it).
// Releasing right-click flings it along the crosshair. Or, pressing a
// slash key (1-4) while gathering pours the orb into her sword instead:
// no throw, a charged energy wave (absorbOrb, used by combat.js). So a tap throws a
// small orb, a long hold a big one: its volume goes with its energy
// (radius ∝ cube root), sized so a 50-energy orb is a large yoga ball next
// to her (she's ~1.45 world units tall).
// It explodes on touching the ground, a rock or debris: its blast radius
// grows with its charge, from twice the orb's own size at the least
// charge to about 1.5 bus lengths across at full. Layers: white-hot core,
// pink glow, a faint cherry halo, and a faceted crystal heart inside.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { lerp } from "../core/math.js";
import { CHAR_SCALE } from "../player/config.js";
import { stats, spendEnergy, energyShort } from "../player/stats.js";
import { world } from "../world/world.js";
import { pieces, blast } from "../world/destruction.js";
import { emitEmbers, emitPuffs, DUST_RGB } from "../fx/particles.js";
import { requestFxLight } from "../fx/light.js";
import { palmsFocus } from "./aim.js";

const ORB_MIN = 5, ORB_MAX = 70;        // crystal energy (fixed amounts, so a bigger bar means more orbs)
const ORB_CHARGE_RATE = 22.5;           // energy per second flowing in while held (5 → 70 in ~2.9 s)
const ORB_RADIUS = 0.42 * CHAR_SCALE;   // the glowing body of a 50-energy orb; the halo reaches further
const orbRadius = (energy) => ORB_RADIUS * Math.cbrt(energy / 50);
const ORB_SPEED = 32, ORB_RANGE = 360;  // world units / s; how far it flies (from where it was thrown) before fading out
const ORB_POP = 0.1, ORB_HOLD = 0.2, ORB_FADE = 0.5; // seconds: appearing, holding the pose after the throw, fading out
// Blast radius, from the least charge to full: originally twice the orb's
// size up to ~a bus length across, then made 50% bigger (BLAST_SCALE).
const BLAST_SCALE = 1.5;
const BLAST_MAX_R = 5.2 * BLAST_SCALE;   // full charge: 7.8 world units (~1.5 bus lengths across)
const blastRadius = (charge) => lerp(2 * BLAST_SCALE * orbRadius(ORB_MIN), BLAST_MAX_R, (charge - ORB_MIN) / (ORB_MAX - ORB_MIN));

const orbMat = (color, opacity) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
});
const ORB_LAYERS = [ // [material, radius as a fraction of ORB_RADIUS]
  [orbMat(0xffffff, 1.0), 0.55],
  [orbMat(0xffb8cc, 0.5), 1.0],
  [orbMat(0xe8476a, 0.16), 1.6],
];
const orbSphere = new THREE.SphereGeometry(1, 24, 16);
const orbHeartGeo = new THREE.IcosahedronGeometry(0.75, 0);
const orbHeartMat = orbMat(0xffd0dc, 0.35), orbHeartEdges = new THREE.EdgesGeometry(orbHeartGeo);
const orbEdgeMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
export function makeOrb() {
  const group = new THREE.Group();
  for (const [mat, f] of ORB_LAYERS) {
    const m = new THREE.Mesh(orbSphere, mat);
    m.scale.setScalar(f);
    group.add(m);
  }
  const heart = new THREE.Mesh(orbHeartGeo, orbHeartMat);
  heart.add(new THREE.LineSegments(orbHeartEdges, orbEdgeMat));
  group.add(heart);
  group.userData.heart = heart;
  scene.add(group);
  return group;
}
const orbs = [];                       // flying: [{ group, from, vel, age, fade, charge }]
// charging: right-click held, orb between her palms; after: seconds of
// follow-through pose left after the throw; charge: the orb's energy.
export const orbCast = { charging: false, after: 0, t: 0, charge: 0, group: null };
export const orbBusy = () => orbCast.charging || orbCast.after > 0; // hands occupied by the orb
const orbFrom = new THREE.Vector3(), orbAim = new THREE.Vector3(), vA = new THREE.Vector3();

// Right-click down (with Q): start gathering (combat.js checks her hands
// are free). Up: throw.
export function startOrbCharge() {
  if (stats.energy < ORB_MIN) { energyShort(); return; }
  spendEnergy(ORB_MIN);
  Object.assign(orbCast, { charging: true, t: 0, charge: ORB_MIN, group: makeOrb() });
}
export function releaseOrb() {
  if (!orbCast.charging) return;
  palmsFocus(orbFrom, orbAim, orbRadius(orbCast.charge) * 1.1);
  orbs.push({ group: orbCast.group, from: orbFrom.clone(), vel: orbAim.clone().multiplyScalar(ORB_SPEED), age: 0, fade: 1, charge: orbCast.charge });
  Object.assign(orbCast, { charging: false, after: ORB_HOLD, group: null });
}
// A slash key while gathering: the orb isn't thrown, its energy goes into
// the sword (combat.js turns it into a charged wave). Returns the energy
// it held and how full it was (0 = least charge, 1 = full), or null.
export function absorbOrb() {
  if (!orbCast.charging) return null;
  const { charge, group } = orbCast;
  emitEmbers(group.position.clone(), 18, 2.5, orbRadius(charge) * 0.6); // it bursts into sparks as it goes
  scene.remove(group);
  Object.assign(orbCast, { charging: false, after: 0, group: null });
  return { energy: charge, fill: Math.max(0, Math.min(1, (charge - ORB_MIN) / (ORB_MAX - ORB_MIN))) };
}
export function updateOrbs(dt) {
  orbCast.after = Math.max(0, orbCast.after - dt);
  // Gathering between her palms: energy flows in from the bar until the
  // orb is full (or the bar is dry), then she just holds it.
  if (orbCast.charging) {
    orbCast.t += dt;
    const take = Math.min(ORB_CHARGE_RATE * dt, ORB_MAX - orbCast.charge, stats.energy);
    if (take > 0) orbCast.charge += take;
    spendEnergy(Math.max(0, take)); // also keeps the bar from refilling while she holds it
    const r = orbRadius(orbCast.charge);
    const full = orbCast.charge >= ORB_MAX - 0.01;
    const pop = Math.min(1, orbCast.t / ORB_POP);                     // springs into being
    const pulse = 1 + (full ? 0.07 * Math.sin(orbCast.t * 16) : 0.04 * Math.sin(orbCast.t * 11)); // throbs harder when full
    palmsFocus(orbFrom, orbAim, r * 1.1);                             // just clear of her palms
    orbCast.group.position.copy(orbFrom);
    orbCast.group.scale.setScalar(r * pop * pulse);
  }
  // In flight: explode on touching the ground, a standing rock or a
  // loose piece (even while fading); fade out once it's flown its range.
  for (let i = orbs.length - 1; i >= 0; i--) {
    const o = orbs[i], p = o.group.position, r = orbRadius(o.charge);
    o.age += dt;
    p.addScaledVector(o.vel, dt);
    const ground = world.heightAt(p.x, p.z);
    const struck = p.y - r * 0.5 < ground
      || world.colliders.some((c) => vA.set(p.x - c.x, p.y - c.y, p.z - c.z).lengthSq() < (c.r + r) ** 2)
      || pieces.some((q) => q.mesh.position.distanceToSquared(p) < (q.r + r) ** 2);
    if (struck) {
      if (p.y < ground) p.y = ground;
      explode(p.clone(), o.charge);
      scene.remove(o.group); orbs.splice(i, 1);
      continue;
    }
    if (p.distanceToSquared(o.from) > ORB_RANGE ** 2 || o.age > 30) o.fade -= dt / ORB_FADE;
    if (o.fade <= 0) { scene.remove(o.group); orbs.splice(i, 1); continue; }
    const pulse = 1 + 0.06 * Math.sin(o.age * 9) + 0.03 * Math.sin(o.age * 23);
    o.group.scale.setScalar(r * pulse * o.fade);
  }
  for (const g of [orbCast.group, ...orbs.map((o) => o.group)]) {
    if (!g) continue;
    g.userData.heart.rotation.x += dt * 1.7;
    g.userData.heart.rotation.y += dt * 2.3;
  }
  const lit = orbCast.group || orbs.at(-1)?.group;
  if (lit) requestFxLight(lit.position, 10 * lit.scale.x / ORB_RADIUS, 12); // bigger orb, brighter light
}

// -- Explosions: the fireball (white core, pink glow, cherry halo) and a
//    shockwave ring racing out along the ground; the damage itself is
//    destruction.blast(). --
const blastRing = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
const explosions = []; // { group, mats, t, R }
function explode(at, charge) {
  const R = blastRadius(charge);
  const group = new THREE.Group(), mats = [];
  group.position.copy(at);
  for (const [color, opacity] of [[0xffffff, 1], [0xffb8cc, 0.6], [0xe8476a, 0.25]]) {
    const mat = orbMat(color, opacity);
    mats.push(mat);
    group.add(new THREE.Mesh(orbSphere, mat));
  }
  const ringMat = orbMat(0xffd0dc, 0.7);
  mats.push(ringMat);
  const ring = new THREE.Mesh(blastRing, ringMat);
  ring.position.y = Math.max(0, world.heightAt(at.x, at.z) - at.y + 0.05);
  group.add(ring);
  scene.add(group);
  explosions.push({ group, mats, t: 0, R });
  emitEmbers(at, Math.round(30 + R * 25), 2 + R * 1.5, R * 0.3);
  emitPuffs(at, Math.round(6 + R * 4), R * 0.5, DUST_RGB, 0.5, 1.5, 3);
  blast(at, R);
}
// The fireball swells out to the blast radius, then fades; the ring races out past it.
export function updateExplosions(dt) {
  for (let i = explosions.length - 1; i >= 0; i--) {
    const e = explosions[i];
    e.t += dt;
    const grow = 1 - Math.pow(1 - Math.min(1, e.t / 0.18), 3);
    const fade = 1 - Math.min(1, Math.max(0, (e.t - 0.1) / 0.5));
    const [core, glow, halo, ring] = e.group.children;
    core.scale.setScalar(e.R * 0.5 * grow); glow.scale.setScalar(e.R * grow); halo.scale.setScalar(e.R * 1.3 * grow);
    e.mats[0].opacity = fade; e.mats[1].opacity = 0.6 * fade; e.mats[2].opacity = 0.25 * fade;
    ring.scale.setScalar(e.R * (0.3 + 1.5 * Math.min(1, e.t / 0.6)));
    e.mats[3].opacity = 0.7 * Math.max(0, 1 - e.t / 0.6);
    if (e.t < 0.6) requestFxLight(e.group.position, (1 - e.t / 0.6) * (6 + 10 * e.R), 30);
    if (e.t > 0.8) { scene.remove(e.group); e.mats.forEach((m) => m.dispose()); explosions.splice(i, 1); }
  }
}
