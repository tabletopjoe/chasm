// =====================================================================
// Energy beam: hold right-click.
// She thrusts both hands out in front, palms open, and fires a blinding
// white-cherry beam from a glowing ball of light just in front of her
// palms, straight at whatever the crosshair is on (terrain up to
// AIM_RANGE away; otherwise out to full range). It charges for a moment
// (the ball swells), shoots out fast, holds while the button is held,
// and dies down on release. It waits for a slash to finish, and slashing
// is locked out while it's firing (combat.js enforces both).
// Layers, inside out: white-hot core, a thin band of Black Hole Purple,
// pink glow, wide faint cherry halo. The glows add light (additive); the
// purple band is drawn over them as solid colour (normal blending) so it
// shows as a dark violet seam rather than washing out to lilac, and the
// core is drawn last, on top of it. Outer layers are drawn first.
// =====================================================================
import * as THREE from "three";
import { scene, time } from "../core/engine.js";
import { UP } from "../core/math.js";
import { CHAR_SCALE } from "../player/config.js";
import { stats, spendEnergy, energyShort } from "../player/stats.js";
import { world } from "../world/world.js";
import { pieces, MIN_CUT_R, cutObject, nextCutId } from "../world/destruction.js";
import { requestFxLight } from "../fx/light.js";
import { palmsFocus } from "./aim.js";
import { BLACK_HOLE_PURPLE } from "./palette.js";

const BEAM_DRAIN = 14;          // crystal energy per second of firing (≈7 s from full)
const BEAM_MIN_START = 8;       // needed to start firing
const BEAM_SPEED = 900;                       // how fast the front shoots out (units / s)
const BEAM_CHARGE = 0.14, BEAM_FADE = 0.16;   // seconds
const BEAM_LAYERS = [                         // [colour, opacity, beam radius, focal-ball radius (world units), solid?]
  [0xffffff, 1.0, 0.045, 0.1],
  [BLACK_HOLE_PURPLE, 0.85, 0.062, 0.128, true],
  [0xffb8cc, 0.55, 0.1, 0.17],
  [0xe8476a, 0.22, 0.22, 0.32],
];
// While firing, the sword is tucked back under her forearm (body space).
export const BEAM_SWORD_DIR = new THREE.Vector3(0.12, -0.35, 1).normalize();
export const BEAM_SWORD_EDGE = new THREE.Vector3(0, -1, 0);

// held: the button is down; active: firing this frame; fade: 1 … 0 as it dies down.
export const beam = { held: false, active: false, t: 0, fade: 0, len: 0, reach: 0, hit: false, warned: false,
  cutId: -1, cutTimer: 0, lastDir: new THREE.Vector3() };

// Beam cuts: for now each is simply a sword cut (see cutObject) where the
// beam meets a rock or loose piece: a lava cut, since it's pure crystal
// energy. The cut runs along the beam and the way it's sweeping (or
// straight up and down if it's held still). A piece in the beam can be
// cut again every BEAM_CUT_INTERVAL seconds, so holding the beam on
// something keeps carving it up.
const BEAM_CUT_LAVA = true, BEAM_CUT_INTERVAL = 0.35;
const vA = new THREE.Vector3(), vB = new THREE.Vector3();
const beamCutN = new THREE.Vector3(), beamHitP = new THREE.Vector3();
// The nearest rock or (big enough) piece along the beam: { obj, t }.
function beamBlocker(from, dir, maxT) {
  let best = null;
  const test = (obj, c, r) => {
    if (obj.slashId === beam.cutId) return;
    vA.subVectors(from, c);
    const b = vA.dot(dir), disc = b * b - (vA.lengthSq() - r * r);
    if (disc <= 0) return;
    const t = -b - Math.sqrt(disc);
    if (t > 0 && t < maxT && (!best || t < best.t)) best = { obj, t };
  };
  for (const rock of world.rocks) if (rock.alive) test(rock, rock.mesh.position, rock.col.r * 0.9);
  for (const p of pieces) if (p.r > MIN_CUT_R) test(p, p.mesh.position, p.r);
  return best;
}
function beamCut({ obj, t }, from, dir) {
  beamCutN.crossVectors(dir, vB.subVectors(dir, beam.lastDir));      // along the beam and its sweep…
  if (beamCutN.lengthSq() < 1e-8) beamCutN.crossVectors(dir, UP);   // …or a vertical cut if held still
  if (beamCutN.lengthSq() < 1e-8) beamCutN.set(1, 0, 0);
  beamCutN.normalize();
  obj.slashId = beam.cutId;
  cutObject(obj, beamHitP.copy(from).addScaledVector(dir, t), beamCutN, dir, BEAM_CUT_LAVA, beam.cutId);
}

// Firing needs the button held, hands free (`blocked` = slashing or
// holding an orb), and crystal energy: BEAM_MIN_START to start, any at
// all to keep going.
export const beamCanFire = (blocked) => beam.held && !blocked && stats.energy >= (beam.active ? 0.001 : BEAM_MIN_START);

const beamGroup = new THREE.Group();
beamGroup.visible = false;
scene.add(beamGroup);
const beamShaftGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0); // runs 0 … 1 along +Y
const beamBallGeo = new THREE.SphereGeometry(1, 20, 14);
const beamParts = BEAM_LAYERS.map(([color, opacity, r, rBall, solid], i) => {
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: solid ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
  });
  const shaft = new THREE.Mesh(beamShaftGeo, mat), ball = new THREE.Mesh(beamBallGeo, mat), end = new THREE.Mesh(beamBallGeo, mat);
  for (const m of [shaft, ball, end]) { m.frustumCulled = false; m.renderOrder = 10 + BEAM_LAYERS.length - i; beamGroup.add(m); } // outer layers first
  return { shaft, ball, end, r, rBall };
});
const beamFrom = new THREE.Vector3(), beamDir = new THREE.Vector3();

// `slashing`: a slash is under way; `orbBusy`: her hands hold an orb.
export function updateBeam(dt, slashing, orbBusy) {
  const wasActive = beam.active;
  beam.active = beamCanFire(slashing || orbBusy);
  if (beam.held && !slashing && !beam.active && !wasActive && !beam.warned) { energyShort(); beam.warned = true; }
  if (beam.active) {
    if (!wasActive) { beam.t = 0; beam.len = 0; }
    beam.t += dt;
    beam.fade = 1;
    spendEnergy(BEAM_DRAIN * dt);
    // Ran dry: the beam cuts out, and she has to let go and press again.
    if (stats.energy <= 0) { beam.held = false; energyShort(); }
  } else {
    beam.fade = Math.max(0, beam.fade - dt / BEAM_FADE);
  }
  beamGroup.visible = beam.fade > 0;
  if (!beamGroup.visible) return;

  // Focal point: just in front of the midpoint between her palms.
  const aim = palmsFocus(beamFrom, beamDir, 0.12 * CHAR_SCALE);
  beam.reach = aim.reach;
  beam.hit = aim.hit;

  // Rocks in the way: the beam stops at the first one it meets and, once
  // its front reaches it, slices it like a sword cut (see beamCut).
  if (beam.active) {
    if ((beam.cutTimer += dt) >= BEAM_CUT_INTERVAL || !wasActive) { beam.cutTimer = 0; beam.cutId = nextCutId(); }
    const blocker = beamBlocker(beamFrom, beamDir, beam.reach);
    if (blocker) { beam.reach = blocker.t; beam.hit = true; }
    if (blocker && beam.len >= blocker.t - 0.01) beamCut(blocker, beamFrom, beamDir);
    beam.lastDir.copy(beamDir);
  }

  // Charge (the ball swells), then the front shoots out to the target.
  const charge = Math.min(1, beam.t / BEAM_CHARGE);
  if (beam.active && charge >= 1) beam.len = Math.min(beam.reach, beam.len + BEAM_SPEED * dt);
  beam.len = Math.min(beam.len, beam.reach);
  const flicker = 1 + 0.08 * Math.sin(time.elapsed * 71) + 0.05 * Math.sin(time.elapsed * 43);
  const size = beam.fade * flicker;
  for (const p of beamParts) {
    const r = p.r * size, rb = p.rBall * size * (0.6 + 0.4 * charge) * (charge < 1 ? 1.25 : 1);
    p.ball.position.copy(beamFrom);
    p.ball.scale.setScalar(rb);
    p.shaft.visible = beam.len > 0.01;
    p.shaft.position.copy(beamFrom);
    p.shaft.quaternion.setFromUnitVectors(UP, beamDir);
    p.shaft.scale.set(r, beam.len, r);
    // A rounded, flared end where it strikes the ground.
    p.end.visible = beam.hit && beam.len >= beam.reach - 0.01;
    p.end.position.copy(beamFrom).addScaledVector(beamDir, beam.len);
    p.end.scale.setScalar(r * 2.2);
  }
  requestFxLight(beamFrom, 6 * size * (0.4 + 0.6 * charge), 9); // lights her up while firing
}
