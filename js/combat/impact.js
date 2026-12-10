// =====================================================================
// Crystal impact: hold Q and her whole body becomes a weapon.
//   • Crystal body (Q held, not boosting): anything she touches — rocks,
//     enemies, loose pieces — is sliced through along her path, the cut
//     faces molten (a lava cut), the halves parting to either side.
//   • Rocket spear (Q held while boosting, F): a spear of crystal light
//     forms ahead of her along her flight, and whatever it meets is torn
//     apart and flung aside, so she rips straight through instead of
//     being stopped.
// Either way, holding Q costs nothing by itself: crystal energy is spent
// only on contact, per thing struck (more for bigger things; loose debris
// costs half, and crumbs are ignored). With too
// little left for a hit, the gauge flashes and she just bumps into it.
// Her armour glows while it's armed.
//
// It reads her movement (player.pos / vel / boosting) and breaks things
// through world/destruction.js, like the other attacks.
// =====================================================================
import * as THREE from "three";
import { scene, time } from "../core/engine.js";
import { keys } from "../core/input.js";
import { UP } from "../core/math.js";
import { CHAR_SCALE, PLAYER_RADIUS, PLAYER_HEIGHT } from "../player/config.js";
import { character } from "../player/body.js";
import { player } from "../player/movement.js";
import { stats, spendEnergy, energyShort } from "../player/stats.js";
import { cuttables, cutObject, blast, nextCutId, pieces, MIN_CUT_R } from "../world/destruction.js";
import { emitEmbers } from "../fx/particles.js";
import { requestFxLight } from "../fx/light.js";

// Costs: crystal energy per thing struck = base + size × perSize.
const BODY_COST = { base: 2, perSize: 1.5 };
const SPEAR_COST = { base: 3, perSize: 1.5 };
const BODY_REACH = 0.3;          // how far past her collision capsule her body still cuts
const SPEAR_LEN = [2.2, 5.5];    // spear length at rest … at full boost speed
const SPEAR_WIDTH = 1.1;         // radius at its base (it tapers to the tip)
const MAX_HITS = 6;              // things struck per frame, at most
const RECUT = 0.3;               // s: how soon the same debris can be cut again
const DEBRIS_COST = 0.5;         // loose pieces cost this fraction of a standing rock…
const DEBRIS_MIN_R = 0.3;        // …and crumbs smaller than this are ignored

// mode: null | "body" | "spear"; glow: 0 … 1 eased; cutId: the current
// cut's id (renewed every RECUT seconds so she can keep slicing debris).
export const impact = { mode: null, glow: 0, spear: 0, cutId: 0, cutAge: 99 };

// ---- The spear's look: nested cones of additive light, base at her
//      chest, pointing along her flight. ----
const coneGeo = new THREE.ConeGeometry(1, 1, 10, 1, true).translate(0, 0.5, 0); // base at 0, tip at +1
const glowMat = (color, opacity, side) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side,
});
// [colour, opacity, width fraction, sides]. The outer layers are drawn
// from outside only: from the chase camera, right behind her, you look
// into the cone's open base, and its inside would wash over the view.
const SPEAR_LAYERS = [[0xffffff, 0.9, 0.22, THREE.DoubleSide], [0xffb8cc, 0.45, 0.55, THREE.FrontSide], [0xe8476a, 0.16, 0.9, THREE.FrontSide]];
const spearMesh = new THREE.Group();
for (const [c, o, w, sides] of SPEAR_LAYERS) {
  const m = new THREE.Mesh(coneGeo, glowMat(c, o, sides));
  m.userData = { opacity: o, width: w };
  spearMesh.add(m);
}
spearMesh.visible = false;
scene.add(spearMesh);

const dir = new THREE.Vector3(), side = new THREE.Vector3(), base = new THREE.Vector3();
const zone = []; // hit spheres this frame: [x, y, z, r]
const vA = new THREE.Vector3(), vB = new THREE.Vector3();
let warnedAt = -1;

const stillThere = (obj) => (obj.col ? obj.alive : pieces.includes(obj));
const costOf = (C, r) => C.base + r * C.perSize;

export function updateImpact(dt) {
  const armed = keys.has("KeyQ") && stats.energy > 0;
  impact.mode = armed ? (player.boosting ? "spear" : "body") : null;
  const { pos, vel } = player;
  const speed = vel.length();

  // Which way she's going (or facing, if still): the cut runs along it.
  if (speed > 0.5) dir.copy(vel).multiplyScalar(1 / speed);
  else character.mesh.getWorldDirection(dir).negate();
  side.crossVectors(dir, UP);
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();

  // ---- Glow: armour lights up while armed, brightest as a spear. ----
  const want = impact.mode === "spear" ? 1 : impact.mode ? 0.65 : 0;
  impact.glow += (want - impact.glow) * (1 - Math.exp(-8 * dt));
  impact.spear += ((impact.mode === "spear" ? 1 : 0) - impact.spear) * (1 - Math.exp(-10 * dt));
  const flicker = 1 + 0.12 * Math.sin(time.elapsed * 23) * impact.glow;
  for (const m of character.armorMats) m.emissiveIntensity = 0.1 + 0.9 * impact.glow * flicker;
  base.set(pos.x, pos.y + 0.75 * PLAYER_HEIGHT, pos.z);
  if (impact.glow > 0.05) requestFxLight(base, 4 + 10 * impact.glow, 10);

  // ---- The spear mesh. ----
  const len = SPEAR_LEN[0] + (SPEAR_LEN[1] - SPEAR_LEN[0]) * Math.min(1, speed / 40);
  spearMesh.visible = impact.spear > 0.02;
  if (spearMesh.visible) {
    spearMesh.position.copy(base).addScaledVector(dir, -0.4 * CHAR_SCALE); // base just behind her chest
    spearMesh.quaternion.setFromUnitVectors(UP, dir);
    const pulse = 1 + 0.08 * Math.sin(time.elapsed * 31);
    for (const m of spearMesh.children) {
      const w = SPEAR_WIDTH * m.userData.width * pulse;
      m.scale.set(w, len * impact.spear, w);
      m.material.opacity = m.userData.opacity * impact.spear;
    }
    if (Math.random() < 0.5) emitEmbers(vA.copy(base).addScaledVector(dir, len * 0.9), 1, 2, 0.3); // sparks off the tip
  } else if (impact.mode === "body" && Math.random() < 0.25) {
    emitEmbers(vA.set(pos.x, pos.y + Math.random() * PLAYER_HEIGHT, pos.z), 1, 1, PLAYER_RADIUS);
  }

  if (!impact.mode) return;

  // ---- What she can hit this frame: spheres along her body, or along
  //      the spear (tapering to its tip). ----
  zone.length = 0;
  if (impact.mode === "body") {
    for (const h of [0.2, 0.5, 0.8]) zone.push([pos.x, pos.y + h * PLAYER_HEIGHT, pos.z, PLAYER_RADIUS + BODY_REACH]);
  } else {
    zone.push([base.x, base.y, base.z, PLAYER_RADIUS + BODY_REACH]); // she's still a weapon herself
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      vA.copy(base).addScaledVector(dir, len * u);
      zone.push([vA.x, vA.y, vA.z, Math.max(0.25, SPEAR_WIDTH * (1 - u) * 0.9)]);
    }
  }

  impact.cutAge += dt;
  if (impact.cutAge > RECUT) { impact.cutId = nextCutId(); impact.cutAge = 0; }

  let hits = 0;
  for (const [obj, c, r] of cuttables()) {
    if (hits >= MAX_HITS) break;
    if (obj.slashId === impact.cutId || !stillThere(obj)) continue;
    if (!obj.col && r < DEBRIS_MIN_R) continue;
    // Touching? Nearest hit sphere to the thing.
    let best = null, bestGap = Infinity;
    for (const s of zone) {
      const gap = Math.hypot(c.x - s[0], c.y - s[1], c.z - s[2]) - (r * 0.9 + s[3]);
      if (gap < bestGap) { bestGap = gap; best = s; }
    }
    if (bestGap > 0) continue;
    const C = impact.mode === "spear" ? SPEAR_COST : BODY_COST;
    const cost = costOf(C, r) * (obj.col ? 1 : DEBRIS_COST);
    if (stats.energy < cost) {
      if (time.elapsed - warnedAt > 0.5) { energyShort(); warnedAt = time.elapsed; }
      continue;
    }
    spendEnergy(cost);
    hits++;
    if (impact.mode === "body" || r <= MIN_CUT_R * 2) {
      // Slice it along her path: a vertical plane through it, turned a
      // little at random so cuts aren't all identical.
      vB.copy(side).addScaledVector(UP, (Math.random() - 0.5) * 0.5).normalize();
      if (!cutObject(obj, c.clone(), vB, dir, true, impact.cutId)) obj.slashId = impact.cutId;
    } else {
      // Tear it apart from where the spear meets it: shattered and flung aside.
      vA.set(best[0], best[1], best[2]);
      vA.lerp(c, Math.min(1, best[3] / Math.max(1e-3, best[3] + r)));
      blast(vA.clone(), best[3] + 0.4);
      emitEmbers(vA, 14, 4, 0.4);
    }
  }
}
