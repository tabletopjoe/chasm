// =====================================================================
// Enemies (placeholders): living rock that wanders about. Types and
// tunables are data (data/actors.js); where they appear is in the
// level's `enemies` list (data/levels.js).
//
// Every part of an enemy is an ordinary destructible rock — a mesh
// under world.root, a sphere collider, an entry in world.rocks — that
// this module moves every frame. So everything that breaks rocks already
// breaks enemies: slashes cut them, the beam burns them, orbs shatter
// them, and she bumps into them. What this module adds is what happens
// to the REST of an enemy when part of it is gone:
//   roller  it's one rock: cut it and it's done
//   pile    it's a stack: rocks above a broken one topple (destruction.js
//           does that, as for a hoodoo); the stub left keeps waddling
//   flyer   lose the core and its orbiting rocks drop out of the sky
//   golem   lose a leg and that leg crumbles; down to one leg (or lose the
//           body) and the whole thing collapses
//   serpent a long sky-serpent (the leviathan): cut through its body and
//           everything behind the cut falls away; lose the head, or most
//           of the body, and it all comes down. Cut faces glow.
//
// Brains are simple for now: pick a random spot near home, go there,
// wait a moment, repeat. A type with an `attack` (data/actors.js) goes
// for her when she comes near: it chases her, and touching her hurts
// her (the event "player:hit": main.js applies it). Then it backs off a
// while and comes again. Dev: `dev.enemiesAttack` off, and none do.
//
// Only enemies within ACTIVE_RANGE of her are awake. Further out they're
// dormant: hidden, not solid (their parts leave world.colliders /
// world.rocks), and not moving — so a level can hold hundreds without
// costing anything until she's near. The fog hides them waking up.
//
// Open levels (endless, no fixed layout) have `spawns` instead of (or as
// well as) `enemies`: a few roaming monsters kept round her wherever she
// goes. They fade in somewhere in a ring round her, and when she's left
// one far behind it's removed entirely (meshes and materials freed), so
// there are never more than `spawns.max`, however far she flies. Killed
// ones are replaced after a while: endless practice.
// =====================================================================
import * as THREE from "three";
import { mulberry32 } from "../core/math.js";
import { dev } from "../core/dev.js";
import { emit } from "../core/events.js";
import { ENEMIES, ROCK_TONES } from "../data/actors.js";
import { world } from "../world/world.js";
import { makeRockGeometry } from "../world/scenery.js";
import { makeSerpentShapes, addScales, FIN_MID } from "./shapes.js";
import { loosen } from "../world/destruction.js";
import { emitSpray } from "../fx/particles.js";

const ACTIVE_RANGE = 400, SLEEP_RANGE = 460; // wake inside the first, doze beyond the second
const FADE_IN = 1.2;      // seconds for a roaming monster to fade in
export const enemies = []; // { type, def, body, pos, heading, … parts }
let roam = null;          // the level's `spawns`, with the spawner's state: { …spawns, timer, primed }

let geos = null; // shared rock shapes: { boulders, stacks, caps }
let serpentGeos = null; // the leviathan's shapes (actors/shapes.js), made when first needed
let serial = 0;
const rnd = (a, b) => a + Math.random() * (b - a);
const vA = new THREE.Vector3(), qA = new THREE.Quaternion();

// ---- Parts: one destructible rock of an enemy ----
// (A specimen — a display model for the dev glossary — has its own group
// and flat ground, and isn't part of the world: nothing can hit it.)
// mat: a material (or [outside, cut-face]) to use instead of plain rock of `color`.
function addPart(e, geo, s, color, mat = null) {
  const mesh = new THREE.Mesh(geo, mat ?? new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.95 }));
  mesh.scale.setScalar(s);
  mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
  mesh.castShadow = mesh.receiveShadow = true;
  const col = { x: 0, y: 0, z: 0, r: s * 0.85 };
  const rock = { id: `enemy:${serial++}`, mesh, col, s, stack: null, level: 0, alive: true, enemy: e };
  if (e.specimen) { e.specimen.add(mesh); return rock; }
  world.root.add(mesh);
  world.rocks.push(rock);
  world.colliders.push(col);
  return rock;
}
const groundAt = (e, x, z) => (e.specimen ? 0 : world.heightAt(x, z));
function place(rock, x, y, z) {
  rock.mesh.position.set(x, y, z);
  rock.col.x = x; rock.col.y = y; rock.col.z = z;
}
// A rock of an enemy falls loose, carried along with the enemy's motion.
function drop(e, rock) {
  vA.set(Math.sin(e.heading), 0, Math.cos(e.heading)).multiplyScalar(e.moving / Math.max(1e-3, e.dt));
  vA.x += rnd(-1.5, 1.5); vA.y += rnd(0, 2); vA.z += rnd(-1.5, 1.5);
  loosen(rock, vA);
}
// Every part of an enemy (alive or not; dead ones are debris now, not ours).
function partsOf(e) {
  return [e.rock, e.core, ...(e.stack || []), ...(e.sats || []).map((s) => s.rock), ...(e.torso || []), ...(e.legs || []).flatMap((l) => l.rocks),
    ...(e.segs || []), ...(e.limbs || []).map((l) => l.rock)].filter(Boolean);
}
// Every material on a part's mesh and anything attached to it (eyes …).
function eachMat(mesh, fn) { mesh.traverse((o) => { for (const m of [].concat(o.material ?? [])) fn(m); }); }
// Doze / wake: hide or show its living parts, and take them out of (or
// put them back into) what's solid and breakable.
function setAwake(e, awake) {
  e.awake = awake;
  for (const r of partsOf(e)) {
    if (!r.alive) continue;
    r.mesh.visible = awake;
    if (awake) { world.colliders.push(r.col); world.rocks.push(r); }
    else {
      const i = world.colliders.indexOf(r.col); if (i >= 0) world.colliders.splice(i, 1);
      const j = world.rocks.indexOf(r); if (j >= 0) world.rocks.splice(j, 1);
    }
  }
}
// A size in the type's range, skewed small: big ones are rare.
// A type with `colossus` or `giant` ({ chance, scale: [min, max] }) is
// now and then that many times bigger again (e.tier says which).
function sizeOf(def, rand, e = null) {
  let s = def.size[0] + rand() ** 1.7 * (def.size[1] - def.size[0]);
  for (const tier of ["colossus", "giant"]) {
    const t = def[tier];
    if (t && rand() < t.chance) { s *= t.scale[0] + rand() * (t.scale[1] - t.scale[0]); if (e) e.tier = tier; break; }
  }
  return s;
}
// One tone per enemy, each part a slightly lighter or darker shade of it.
const toneOf = (rand) => new THREE.Color(ROCK_TONES[Math.floor(rand() * ROCK_TONES.length)]);
const shadeOf = (tone, rand) => tone.clone().multiplyScalar(0.8 + rand() * 0.4).getHex();

// ---- Wandering: walk to a random spot near home, wait, repeat. ----
function pickTarget(e) {
  if (e.specimen) return;
  const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * (e.wanderR ?? e.def.wander);
  const x = e.home.x + Math.cos(a) * r, z = e.home.z + Math.sin(a) * r;
  if (world.level.kind === "path") { // stay on the valley floor
    const cx = world.pathX(z);
    e.target.set(Math.min(cx + 130, Math.max(cx - 130, x)), 0, z);
  } else e.target.set(x, 0, z);
  if (e.altRange) e.target.y = rnd(...e.altRange);
}
function wander(e, dt) {
  e.moving = 0;
  if (e.wait > 0) { e.wait -= dt; return; }
  const dx = e.target.x - e.pos.x, dz = e.target.z - e.pos.z, d = Math.hypot(dx, dz);
  if (d < 1.5 && !e.hunting) { e.wait = e.def.restless ? 0 : rnd(0.8, 3.5); pickTarget(e); return; }
  // Turn toward the target (no instant spins), then walk the way it faces.
  let turn = Math.atan2(dx, dz) - e.heading;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  const chase = e.hunting ? e.def.attack.chase ?? 1.5 : 1; // after her: faster, and turning quicker
  e.heading += Math.sign(turn) * Math.min(Math.abs(turn), (e.turn ?? e.def.turn ?? 2.2) * chase * dt);
  const step = e.speed * chase * dt * (Math.abs(turn) > 1.2 && !e.def.restless ? 0.3 : 1); // slow down to turn sharply (the restless swing round wide)
  const dir = e.heading + (e.weave ?? 0); // (a serpent weaves side to side as it goes)
  e.pos.x += Math.sin(dir) * step;
  e.pos.z += Math.cos(dir) * step;
  e.moving = step;
}

// ---- Attacking her ----
// Her shape, for touching (main.js passes her collision capsule's
// size): a hit lands a little before her capsule and a part would meet.
const her = { radius: 0.5, height: 1.8 };
const TOUCH = 0.6; // (the margin: she's pushed out of anything solid, so contact is never deeper than that)

// Is she close enough to go for? If so its target is her (and, for a
// flyer or serpent, her height). After a hit it leaves her alone for
// its cooldown: a serpent carries on the way it was going (a swoop past),
// anything else wanders off and comes back.
function think(e, dt, at) {
  const atk = e.def.attack;
  e.hunting = false;
  if (!atk || e.specimen || !dev.enemiesAttack) return;
  if (e.cool > 0) { e.cool -= dt; return; }
  const d = Math.hypot(at.x - e.pos.x, at.z - e.pos.z);
  if (d > atk.notice * (e.reach ?? 1)) return;
  e.hunting = true; e.wait = 0;
  e.target.x = at.x; e.target.z = at.z;
  if (e.altRange) e.target.y = Math.max(e.altMin ?? 1.5, at.y + her.height * 0.5 - groundAt(e, at.x, at.z));
}

// Touching her? (A serpent bites: only its head counts.) Then hurt her.
function strike(e, at) {
  if (!e.hunting) return;
  const lo = at.y + her.radius, hi = at.y + her.height - her.radius; // her capsule's centre line
  for (const r of e.segs ? [e.segs[0]] : partsOf(e)) {
    if (!r?.alive) continue;
    const c = r.col, reach = c.r + her.radius + TOUCH;
    if (Math.hypot(c.x - at.x, Math.min(hi, Math.max(lo, c.y)) - c.y, c.z - at.z) > reach) continue;
    vA.set(c.x, c.y, c.z);
    emit("player:hit", { damage: Math.round(e.def.attack.damage * (e.hitScale ?? 1)), from: vA.clone(), by: e.type });
    e.cool = rnd(...e.def.attack.cooldown);
    e.hunting = false;
    if (e.def.restless) { // swoop on past, well beyond her
      const far = (e.wanderR ?? e.def.wander) * 0.6;
      e.target.set(e.pos.x + Math.sin(e.heading) * far, e.target.y, e.pos.z + Math.cos(e.heading) * far);
    } else pickTarget(e);
    return;
  }
}

// ---- Bodies: build, and move each frame ----
// The serpent's half-thickness along its length (t: 0 head … 1 tail tip),
// × its size: a slim neck, a full body, a long tapering tail.
function serpentRadius(t) {
  const body = 0.62 + 0.42 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.04) / 0.8)));
  return t > 0.7 ? body * (1 - ((t - 0.7) / 0.3) * 0.55) : body;
}
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TRAIL_STEP = 0.4; // a serpent's trail: a point every this many units (× size past 4, for the colossi)
const vB = new THREE.Vector3(), vC = new THREE.Vector3();

const BODIES = {
  // One boulder rolling along the ground.
  roller: {
    build(e, rand, tone) {
      e.s = sizeOf(e.def, rand);
      e.rock = addPart(e, geos.boulders[Math.floor(rand() * 6)], e.s, shadeOf(tone, rand));
    },
    update(e) {
      if (!e.rock.alive) return false;
      const ground = groundAt(e, e.pos.x, e.pos.z);
      e.bounce = (e.bounce + e.moving * 1.6) % Math.PI;
      place(e.rock, e.pos.x, ground + e.s * 0.7 + Math.sin(e.bounce) * 0.12 * e.s, e.pos.z);
      // Roll: turn about the axis across its path, by distance / radius.
      vA.set(Math.cos(e.heading), 0, -Math.sin(e.heading));
      e.rock.mesh.quaternion.premultiply(qA.setFromAxisAngle(vA, e.moving / e.s));
      return true;
    },
  },

  // A stack of rocks with a wide cap, waddling: it rocks side to side and
  // hops a little each step.
  pile: {
    build(e, rand, tone) {
      const n = e.def.rocks[0] + Math.floor(rand() * (e.def.rocks[1] - e.def.rocks[0] + 1));
      const base = sizeOf(e.def, rand);
      e.stack = [];
      for (let k = 0; k < n; k++) {
        const cap = k === n - 1;
        const s = cap ? base * 1.3 : base * (1 - k * 0.08) * (0.85 + rand() * 0.3);
        const rock = addPart(e, cap ? geos.caps[k % 3] : geos.stacks[(k + Math.floor(rand() * 6)) % 6], s, shadeOf(tone, rand));
        rock.stack = e.stack; rock.level = k;
        e.stack.push(rock);
      }
    },
    update(e) {
      const alive = e.stack.filter((r) => r.alive);
      if (!alive.length) return false;
      e.phase += e.moving * 2.2;
      const ground = groundAt(e, e.pos.x, e.pos.z);
      const hop = Math.abs(Math.sin(e.phase)) * 0.18, sway = Math.sin(e.phase) * 0.12;
      const sx = Math.cos(e.heading), sz = -Math.sin(e.heading); // sideways
      let y = ground - 0.3 + hop;
      for (const r of e.stack) {
        if (!r.alive) continue; // (destruction.js toppled anything above a broken rock)
        y += r.s * 0.7;
        const lean = sway * r.level * r.s;
        place(r, e.pos.x + sx * lean, y, e.pos.z + sz * lean);
        y += r.s * 0.7;
      }
      return true;
    },
  },

  // A core rock floating at height, bobbing, with small rocks circling it.
  flyer: {
    build(e, rand, tone) {
      e.s = sizeOf(e.def, rand);
      e.core = addPart(e, geos.boulders[Math.floor(rand() * 6)], e.s, shadeOf(tone, rand));
      const [lo, hi] = e.def.altitude;
      const a = lo + rand() * (hi - lo) * 0.7;
      e.altRange = [a, Math.min(hi, a + (hi - lo) * 0.3)]; // each drifter keeps to its own band of heights
      e.target.y = e.alt = rnd(...e.altRange);
      e.sats = [];
      const n = e.def.satellites[0] + Math.floor(rand() * (e.def.satellites[1] - e.def.satellites[0] + 1));
      for (let k = 0; k < n; k++) {
        e.sats.push({ rock: addPart(e, geos.boulders[Math.floor(rand() * 6)], e.s * (0.25 + rand() * 0.2), shadeOf(tone, rand)),
          angle: (k / n) * Math.PI * 2, tilt: rand() * 0.8 - 0.4, speed: 1.2 + rand() * 1.2 });
      }
    },
    update(e, dt) {
      if (!e.core.alive) {
        for (const sat of e.sats) if (sat.rock.alive) drop(e, sat.rock); // no core: they fall
        return false;
      }
      e.alt += (e.target.y - e.alt) * (1 - Math.exp(-(e.hunting ? 2 : 0.6) * dt)); // drift to the new height (quickly, after her)
      e.phase += dt;
      const y = groundAt(e, e.pos.x, e.pos.z) + e.alt + Math.sin(e.phase * 1.3) * 0.4;
      place(e.core, e.pos.x, y, e.pos.z);
      e.core.mesh.rotation.y += dt * 0.4;
      const R = e.s * 1.9;
      for (const sat of e.sats) {
        if (!sat.rock.alive) continue;
        sat.angle += sat.speed * dt;
        const c = Math.cos(sat.angle), sn = Math.sin(sat.angle);
        place(sat.rock, e.pos.x + c * R, y + sn * R * sat.tilt, e.pos.z + sn * R);
      }
      return true;
    },
  },

  // A long sky-serpent swimming through the air in S-curves: the head
  // leads, sweeping side to side and rising and falling, and the body
  // traces the head's own path (a trail of points the head left behind),
  // so every curve runs the whole length of it, like a snake's. Two pairs
  // of broad fins row slowly. It never stops (def.restless). Dark scales
  // cover it (actors/shapes.js addScales). Giants are slower to weave,
  // faster through the air, and keep higher up. A colossus (~12×) swims
  // in the sea, rolling up out of it in great arches and back under.
  serpent: {
    build(e, rand) {
      const d = e.def;
      serpentGeos ??= makeSerpentShapes();
      const G = serpentGeos;
      e.s = sizeOf(d, rand, e);
      const big = Math.max(1, e.s / 1.6);        // how far past ordinary size it is
      e.speed *= Math.sqrt(big);
      e.turn = (d.turn ?? 2.2) / big ** 0.8;     // giants swing round in wide arcs, never coiling up…
      e.wanderR = d.wander * Math.min(big, 4);   // …and roam further
      e.trailStep = TRAIL_STEP * Math.max(1, e.s / 4);
      e.reach = Math.min(big, 4);                // notices her from further off…
      e.hitScale = Math.sqrt(big);               // …and bites harder
      e.altMin = e.s * 0.9;                      // (hunting her low over the water, not into it)
      const [skinHex, glowHex] = d.colors[Math.floor(rand() * d.colors.length)];
      const glow = new THREE.Color(glowHex);
      const skin = addScales(new THREE.MeshStandardMaterial({ color: skinHex, emissive: glow, emissiveIntensity: 0.08, flatShading: true, roughness: 0.38, metalness: 0.25 }));
      const flesh = new THREE.MeshStandardMaterial({ color: 0x2a0c18, emissive: glow, emissiveIntensity: 1.8, flatShading: true }); // cut faces
      const finSkin = new THREE.MeshStandardMaterial({ color: new THREE.Color(skinHex).multiplyScalar(0.45), emissive: glow, emissiveIntensity: 0.18, flatShading: true, roughness: 0.5, side: THREE.DoubleSide });
      const mats = [skin, flesh];
      const n = d.segments[0] + Math.floor(rand() * (d.segments[1] - d.segments[0] + 1));
      e.segs = []; e.gaps = [0];
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), r = e.s * (i === 0 ? 1.15 : serpentRadius(t));
        const rock = addPart(e, i === 0 ? G.head : i === n - 1 ? G.tail : G.segment, r, 0, mats);
        rock.mesh.rotation.set(0, 0, 0);
        rock.col.r = r * (i === 0 ? 0.9 : 0.85);
        if (i > 0) e.gaps.push((e.segs[i - 1].s + r) * 0.62);
        e.segs.push(rock);
      }
      // Glowing eyes, on the head.
      const eyeMat = new THREE.MeshBasicMaterial({ color: glow.clone().lerp(new THREE.Color(0xffffff), 0.35) });
      for (const sd of [-1, 1]) {
        const eye = new THREE.Mesh(G.eye, eyeMat);
        eye.position.set(sd * 0.43, 0.3, 0.5); eye.scale.setScalar(0.13);
        e.segs[0].mesh.add(eye);
      }
      // Two pairs of fins: big ones behind the neck, smaller toward the tail.
      e.limbs = [];
      for (const [at, size] of [[0.18, 1.25], [0.55, 0.85]]) {
        for (const side of [-1, 1]) {
          const seg = Math.round(at * (n - 1));
          const rock = addPart(e, side > 0 ? G.finRight : G.finLeft, e.s * size, 0, [finSkin, flesh]);
          rock.mesh.rotation.set(0, 0, 0);
          rock.col.r *= 1.1; // (round its middle: a broad fin)
          e.limbs.push({ rock, seg, side, size });
        }
      }
      const [lo, hi] = d.altitude;
      e.altRange = [lo + e.s * 1.2, hi + e.s * 2];  // big ones keep well clear of the water
      e.alt = e.altRange[0] + rand() * (e.altRange[1] - e.altRange[0]);
      e.target.y = e.alt;
      e.swayFreq = (0.5 + rand() * 0.25) / Math.sqrt(big); // how fast it weaves (its S-curves are shorter the faster)
      const length = e.gaps.reduce((a, b) => a + b, 0);
      // A colossus lives in the sea: its head swims in long rolling waves
      // from deep under to high above, so the body (on the head's path)
      // arches up out of the water and back in. One wave is ~1.6 bodies long.
      if (e.tier === "colossus" && !e.specimen) {
        e.breach = { t: -Math.PI / 2, rate: (Math.PI * 2 * e.speed) / (length * 1.6), lo: -e.s * 3.5, hi: e.s * (3 + rand() * 3) };
        e.alt = e.breach.lo;                   // it starts deep, and comes up
        e.wet = e.segs.map(() => true);        // which segments are under the water (for spray)
        e.weaveAmp = 0.35;                     // (a gentler weave: it rolls more than it sways)
      }
      // Laid out straight behind the head to start with: its trail so far.
      const step = e.trailStep;
      e.trailMax = Math.ceil(length / step) + 8;
      const bx = -Math.sin(e.heading), bz = -Math.cos(e.heading), y = groundAt(e, e.pos.x, e.pos.z) + e.alt;
      e.trail = Array.from({ length: e.trailMax }, (_, k) => new THREE.Vector3(e.pos.x + bx * k * step, y, e.pos.z + bz * k * step));
      let along = 0;
      e.segs.forEach((r, i) => { along += e.gaps[i]; r.mesh.position.set(e.pos.x + bx * along, y, e.pos.z + bz * along); });
    },
    update(e, dt) {
      const segs = e.segs;
      // Damage: no head, and it falls; a segment gone, and everything
      // behind it falls away; too little left, and it all falls.
      const lost = segs.findIndex((r) => !r.alive);
      if (lost >= 0) {
        const keep = lost === 0 || lost < 5 ? 0 : lost;
        for (let i = keep; i < segs.length; i++) if (segs[i].alive) drop(e, segs[i]);
        segs.length = keep;
        for (const l of e.limbs) if (l.seg >= keep && l.rock.alive) drop(e, l.rock);
        e.limbs = e.limbs.filter((l) => l.seg < keep);
        if (!keep) return false;
      }
      e.phase += dt;
      // The head is where the brain is (weaving: wander() swings its
      // direction side to side by e.weave), at its height, rising and falling.
      // Hunting her it steadies: less weave and bob, straight at her height.
      e.focus = (e.focus ?? 0) + ((e.hunting ? 1 : 0) - (e.focus ?? 0)) * (1 - Math.exp(-2 * dt));
      e.weave = Math.sin(e.phase * e.swayFreq * 2) * (e.weaveAmp ?? 0.85) * (1 - 0.75 * e.focus);
      let hy;
      const B = e.breach;
      if (B) { // rolling up out of the sea and down again (a new height each time it comes up)
        const was = Math.sin(B.t);
        B.t += B.rate * dt;
        if (was < 0 && Math.sin(B.t) >= 0 && Math.cos(B.t) > 0) B.hi = e.s * (3 + Math.random() * 3);
        hy = groundAt(e, e.pos.x, e.pos.z) + B.lo + (B.hi - B.lo) * (0.5 + 0.5 * Math.sin(B.t));
      } else {
        e.alt += (e.target.y - e.alt) * (1 - Math.exp(-(e.hunting ? 1.5 : 0.3) * dt));
        hy = groundAt(e, e.pos.x, e.pos.z) + e.alt + Math.sin(e.phase * 0.9) * e.s * 1.6 * (1 - 0.85 * e.focus);
      }
      place(segs[0], e.pos.x, hy, e.pos.z);
      // Drop a trail point when the head has moved on a step (reusing the oldest).
      const headPos = segs[0].mesh.position, trail = e.trail;
      if (headPos.distanceTo(trail[0]) >= e.trailStep) trail.unshift((trail.length >= e.trailMax ? trail.pop() : new THREE.Vector3()).copy(headPos));
      // Each segment sits its distance back along the trail, facing the one in front.
      let want = 0, walked = 0, j = 0, from = headPos;
      for (let i = 1; i < segs.length; i++) {
        want += e.gaps[i];
        while (j < trail.length) {
          const step = from.distanceTo(trail[j]);
          if (walked + step >= want) break;
          walked += step; from = trail[j]; j++;
        }
        const p = j < trail.length ? vB.lerpVectors(from, trail[j], (want - walked) / (from.distanceTo(trail[j]) || 1)) : vB.copy(from);
        place(segs[i], p.x, p.y, p.z);
        segs[i].mesh.lookAt(segs[i - 1].mesh.position);
      }
      // The head looks the way the neck points.
      const head = segs[0].mesh;
      if (segs.length > 1) head.lookAt(vC.copy(head.position).multiplyScalar(2).sub(segs[1].mesh.position));
      // Fins: rooted on their segment's sides, flapping slowly up and down
      // about the root (both of a pair together, the back pair a beat behind).
      for (const l of e.limbs) {
        if (!l.rock.alive) continue;
        const seg = segs[l.seg].mesh, r = segs[l.seg].s, fin = l.rock.mesh;
        const flap = Math.sin(e.phase * e.swayFreq * 3.2 - l.seg * 0.15) * 0.45 + 0.1;
        fin.quaternion.copy(seg.quaternion).multiply(qA.setFromAxisAngle(Z_AXIS, l.side * flap));
        vB.set(l.side * r * 0.75, -r * 0.15, 0).applyQuaternion(seg.quaternion).add(seg.position); // the root
        vC.set(l.side * FIN_MID[0], FIN_MID[1], FIN_MID[2]).multiplyScalar(l.rock.s).applyQuaternion(fin.quaternion).add(vB);
        place(l.rock, vC.x, vC.y, vC.z);
      }
      // Spray where it breaks the surface, coming up or going under.
      if (e.wet) {
        for (let i = 0; i < segs.length; i++) {
          const p = segs[i].mesh.position, r = segs[i].s, sea = world.heightAt(p.x, p.z);
          const wet = p.y < sea + r * 0.2;
          if (wet !== e.wet[i] && Math.abs(p.y - sea) < r * 1.5) emitSpray(vB.set(p.x, sea, p.z), Math.round(14 + r * 2), r * 1.4, Math.sqrt(r) * 7);
          e.wet[i] = wet;
        }
      }
      return true;
    },
  },

  // A big walker: a body of large rocks held up by 2–4 rock-pile legs.
  // Each leg's foot stays planted until the body has moved on far enough,
  // then swings forward in an arc (legs take turns), and the leg's rocks
  // are strung between its foot and its hip under the body.
  golem: {
    build(e, rand, tone) {
      const d = e.def;
      e.s = sizeOf(d, rand);
      // Bigger golems take longer, slower-swinging strides that still cover
      // more ground: a giant lumbers rather than scuttles.
      const scale = Math.sqrt(e.s / 1.4);
      e.stepTime = 0.55 * scale;
      e.speed *= scale;
      const nLegs = d.legs[0] + Math.floor(rand() * (d.legs[1] - d.legs[0] + 1));
      const perLeg = d.legRocks[0] + Math.floor(rand() * (d.legRocks[1] - d.legRocks[0] + 1));
      e.height = perLeg * e.s * 1.0;           // hip height
      e.stride = e.s * 2.4;
      e.torso = [addPart(e, geos.boulders[Math.floor(rand() * 6)], e.s * 1.6, shadeOf(tone, rand))];
      e.torso.push(addPart(e, geos.caps[Math.floor(rand() * 3)], e.s * 1.1, shadeOf(tone, rand))); // a hump on top
      e.legs = [];
      for (let k = 0; k < nLegs; k++) {
        // Hips evenly round the body (2 legs: left and right).
        const a = nLegs === 2 ? (k ? -Math.PI / 2 : Math.PI / 2) : (k / nLegs) * Math.PI * 2 + Math.PI / nLegs;
        const hip = { x: Math.sin(a) * e.s * 1.7, z: Math.cos(a) * e.s * 1.7 };
        const rocks = [];
        for (let j = 0; j < perLeg; j++) {
          rocks.push(addPart(e, geos.stacks[Math.floor(rand() * 6)], e.s * (0.65 + 0.2 * (j / perLeg)) * (0.9 + rand() * 0.2), shadeOf(tone, rand)));
        }
        e.legs.push({ hip, rocks, foot: null, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 1, group: k % 2, lost: false });
      }
    },
    update(e, dt) {
      // Damage: a leg missing a rock crumbles; one leg left, or no body, and it all falls.
      for (const leg of e.legs) {
        if (!leg.lost && leg.rocks.some((r) => !r.alive)) {
          leg.lost = true;
          for (const r of leg.rocks) if (r.alive) drop(e, r);
        }
      }
      const standing = e.legs.filter((l) => !l.lost);
      if (!e.torso[0].alive || standing.length < 2) {
        for (const r of e.torso) if (r.alive) drop(e, r);
        for (const l of standing) for (const r of l.rocks) if (r.alive) drop(e, r);
        return false;
      }
      const ch = Math.cos(e.heading), sh = Math.sin(e.heading);
      const fwdX = sh, fwdZ = ch;
      let groundSum = 0, lifting = 0;
      for (const leg of standing) {
        // Where this foot would like to be: splayed out past its hip (so the
        // legs stand wide, like a table's), a bit ahead.
        const ox = leg.hip.x * ch + leg.hip.z * sh, oz = -leg.hip.x * sh + leg.hip.z * ch;
        const hx = e.pos.x + ox, hz = e.pos.z + oz;
        const wantX = e.pos.x + ox * 1.9 + fwdX * e.stride * 0.35, wantZ = e.pos.z + oz * 1.9 + fwdZ * e.stride * 0.35;
        if (!leg.foot) leg.foot = new THREE.Vector3(wantX, 0, wantZ);
        const othersLifting = standing.some((l) => l.t < 1 && l.group !== leg.group); // alternate legs step together, never both sets at once
        if (leg.t >= 1 && !othersLifting && Math.hypot(leg.foot.x - wantX, leg.foot.z - wantZ) > e.stride * 0.6) {
          leg.from.copy(leg.foot);
          leg.to.set(wantX + fwdX * e.stride * 0.3, 0, wantZ + fwdZ * e.stride * 0.3);
          leg.t = 0;
        }
        let lift = 0;
        if (leg.t < 1) {
          leg.t = Math.min(1, leg.t + dt / e.stepTime);
          leg.foot.lerpVectors(leg.from, leg.to, leg.t);
          lift = Math.sin(Math.PI * leg.t) * e.s * 0.9;
          lifting++;
        }
        const gy = groundAt(e, leg.foot.x, leg.foot.z);
        leg.foot.y = gy + lift;
        groundSum += gy;
        leg.hipX = hx; leg.hipZ = hz;
      }
      // The body rides at hip height over the feet, dipping a touch while a leg is up.
      e.phase += dt;
      const bodyY = groundSum / standing.length + e.height - lifting * e.s * 0.12 + Math.sin(e.phase * 1.7) * 0.05;
      place(e.torso[0], e.pos.x, bodyY + e.s * 0.6, e.pos.z);
      place(e.torso[1], e.pos.x - fwdX * e.s * 0.4, bodyY + e.s * 1.9, e.pos.z - fwdZ * e.s * 0.4);
      e.torso[0].mesh.rotation.y = e.heading;
      // Each leg's rocks, strung from the foot up to the hip.
      for (const leg of standing) {
        const n = leg.rocks.length;
        leg.rocks.forEach((r, j) => {
          const u = (j + 0.5) / n; // 0 at the foot … 1 at the hip
          place(r,
            leg.foot.x + (leg.hipX - leg.foot.x) * u,
            leg.foot.y + r.s * 0.5 + (bodyY - leg.foot.y) * u,
            leg.foot.z + (leg.hipZ - leg.foot.z) * u);
        });
      }
      return true;
    },
  },
};

// ---- Spawning ----
// The shared rock shapes, made the first time any enemy is.
function ensureGeos() {
  geos ??= (() => {
    const r = mulberry32(4242);
    return {
      boulders: Array.from({ length: 6 }, () => makeRockGeometry(1, 0.6 + r() * 0.3, r)),
      stacks: Array.from({ length: 6 }, () => makeRockGeometry(1, 0.8, r)),
      caps: Array.from({ length: 3 }, () => makeRockGeometry(1, 0.45, r)),
    };
  })();
}
// A new enemy of `type` at (x, z), built and placed (awake). specimen: a
// group to build it in instead of the world (see addPart).
function makeEnemy(type, x, z, rand, specimen = null) {
  const def = ENEMIES[type];
  if (!def) throw new Error(`No enemy type "${type}" in data/actors.js`);
  const e = {
    type, def, body: def.body,
    pos: new THREE.Vector3(x, 0, z), home: new THREE.Vector3(x, 0, z), target: new THREE.Vector3(),
    heading: rand() * Math.PI * 2, speed: def.speed[0] + rand() * (def.speed[1] - def.speed[0]),
    wait: rand() * 2, moving: 0, dt: 0.016, phase: rand() * 10, bounce: 0, awake: true, specimen,
  };
  BODIES[def.body].build(e, rand, toneOf(rand));
  pickTarget(e);
  BODIES[def.body].update(e, 0.016); // put its parts in place
  return e;
}

// Free an enemy (a roaming one she's left behind, or a dev clear-out):
// its living parts out of the world and their materials freed (the rock
// shapes are shared: kept).
function removeEnemy(e) {
  setAwake(e, false); // out of world.colliders / world.rocks
  for (const r of partsOf(e)) if (r.alive) { r.mesh.removeFromParent(); eachMat(r.mesh, (m) => m.dispose()); }
  enemies.splice(enemies.indexOf(e), 1);
}

// One roaming monster, somewhere in the ring round her, fading in.
function spawnRoamer(at) {
  const total = roam.types.reduce((s, t) => s + (t.weight ?? 1), 0);
  let pick = Math.random() * total, type = roam.types[0].type;
  for (const t of roam.types) if ((pick -= t.weight ?? 1) < 0) { type = t.type; break; }
  const a = Math.random() * Math.PI * 2, r = rnd(roam.near, roam.far);
  const e = makeEnemy(type, at.x + Math.cos(a) * r, at.z + Math.sin(a) * r, Math.random);
  e.roaming = true;
  e.fade = 0;
  for (const p of partsOf(e)) eachMat(p.mesh, (m) => { m.transparent = true; m.opacity = 0; });
  enemies.push(e);
}

// Each frame on an open level: fade new ones in, drop the ones far
// behind, and top up to `max`, one every `every` seconds (all at once
// the first time, round wherever she starts).
function updateSpawner(dt, at) {
  let count = 0;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.roaming) continue;
    if (Math.hypot(e.pos.x - at.x, e.pos.z - at.z) > roam.gone) { removeEnemy(e); continue; }
    count++;
    if (e.fade < 1) {
      e.fade = Math.min(1, e.fade + dt / FADE_IN);
      for (const p of partsOf(e)) {
        const done = e.fade === 1 || !p.alive; // (broken off mid-fade: debris now, solid at once)
        eachMat(p.mesh, (m) => { m.opacity = done ? 1 : e.fade; if (done) m.transparent = false; });
      }
    }
  }
  if (!roam.primed) {
    roam.primed = true;
    for (; count < Math.round(roam.max * (dev.roamScale ?? 1)); count++) spawnRoamer(at);
  }
  roam.timer -= dt;
  const max = Math.round(roam.max * (dev.roamScale ?? 1));
  for (let i = enemies.length - 1; count > max && i >= 0; i--) if (enemies[i].roaming) { removeEnemy(enemies[i]); count--; } // (turned down in dev)
  if (count < max && roam.timer <= 0) {
    spawnRoamer(at);
    roam.timer = rnd(...roam.every);
  }
}

// A level's enemies. Its `enemies` list: each entry { type, count,
// along: [from, to] } scatters `count` of that type over the valley
// floor between those distances along the path. Its `spawns`: roaming
// monsters (see the top of this file and data/levels.js).
export function spawnEnemies(level) {
  enemies.length = 0;
  roam = level.spawns ? { ...level.spawns, timer: 0, primed: false } : null;
  ensureGeos();
  const rand = mulberry32(level.seed + 99);
  for (const { type, count, along } of level.enemies ?? []) {
    for (let i = 0; i < count; i++) {
      const z = -(along[0] + rand() * (along[1] - along[0]));
      const e = makeEnemy(type, world.pathX(z) + (rand() - 0.5) * 240, z, rand);
      setAwake(e, false);                // dormant until she comes near
      enemies.push(e);
    }
  }
}

// Each frame (main.js): spawn, wander, move bodies, and clear out the destroyed.
export function updateEnemies(dt, playerPos, herRadius, herHeight) {
  her.radius = herRadius ?? her.radius; her.height = herHeight ?? her.height;
  if (roam) updateSpawner(dt, playerPos);
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (!e.roaming) { // (roaming ones are always awake: there are only a few, all near her)
      const d = Math.hypot(e.pos.x - playerPos.x, e.pos.z - playerPos.z);
      if (!e.awake) { if (d < ACTIVE_RANGE) setAwake(e, true); else continue; }
      else if (d > SLEEP_RANGE) { setAwake(e, false); continue; }
    }
    e.dt = dt;
    if (dev.freezeEnemies) { e.moving = 0; e.hunting = false; continue; }
    think(e, dt, playerPos);
    wander(e, dt);
    if (!BODIES[e.body].update(e, dt)) { enemies.splice(i, 1); continue; } // nothing left standing
    strike(e, playerPos);
  }
}

// ---- Dev tools ----
// Every type, for the glossary: { id, ...definition }.
export const enemyTypes = () => Object.entries(ENEMIES).map(([id, def]) => ({ id, ...def }));

// A display model of `type` built in its own group, standing at the
// origin on flat ground, for the dev glossary. step(dt, walking) animates
// it (walking: on the spot, as if on a treadmill). dispose() frees it.
export function buildSpecimen(type, seed = 1) {
  ensureGeos();
  const group = new THREE.Group(), body = new THREE.Group();
  group.add(body);
  const e = makeEnemy(type, 0, 0, mulberry32(seed), body);
  e.heading = Math.PI / 2; // walking toward +x: across the view
  return {
    group, enemy: e,
    // Its size: the radius of a sphere round its parts, and their middle height.
    measure() {
      const box = new THREE.Box3().setFromObject(body), size = new THREE.Vector3(), mid = new THREE.Vector3();
      box.getSize(size); box.getCenter(mid);
      return { radius: size.length() / 2, midY: mid.y, height: box.max.y };
    },
    step(dt, walking) {
      e.dt = dt;
      e.moving = walking ? e.speed * dt : 0;
      e.pos.x += Math.sin(e.heading + (e.weave ?? 0)) * e.moving;
      e.pos.z += Math.cos(e.heading + (e.weave ?? 0)) * e.moving;
      BODIES[e.body].update(e, dt);
      body.position.set(-e.pos.x, 0, -e.pos.z); // keep it centred while it walks
    },
    dispose() { eachMat(body, (m) => m.dispose()); group.removeFromParent(); },
  };
}

// Put a real `type` enemy into the world at (x, z), awake.
export function spawnEnemyAt(type, x, z) {
  ensureGeos();
  const e = makeEnemy(type, x, z, Math.random);
  enemies.push(e);
  return e;
}

// Remove every enemy in the level (roaming ones come back from the spawner).
export function clearEnemies() {
  for (let i = enemies.length - 1; i >= 0; i--) removeEnemy(enemies[i]);
}
