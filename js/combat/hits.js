// =====================================================================
// Slash hits: test the slash line (and an energy wave's travelling band)
// against every rock and loose piece. Each thing can be cut once per
// slash (its slashId remembers the last cut).
// =====================================================================
import * as THREE from "three";
import { character } from "../player/body.js";
import { cutObject, cuttables } from "../world/destruction.js";
import { combo } from "./combo.js";
import { sword, bladeAt } from "./sword.js";
import { trails, slashFar } from "./trails.js";
import { waves as flying } from "./wave.js";

const vB = new THREE.Vector3(), vC = new THREE.Vector3();
const segClosest = (P, A, B, out) => {
  vC.subVectors(B, A);
  const t = Math.max(0, Math.min(1, vB.subVectors(P, A).dot(vC) / vC.lengthSq()));
  return out.copy(A).addScaledVector(vC, t);
};
const hitPoint = new THREE.Vector3(), swingDir = new THREE.Vector3(), bladeNormal = new THREE.Vector3();
const qSwordWorld = new THREE.Quaternion(), qRig = new THREE.Quaternion(), wavePush = new THREE.Vector3();
function cutAlong(targets, A, B, n, lava, slashId, push = swingDir) {
  for (const [obj, c, r] of targets) {
    if (obj.slashId === slashId) continue;
    if (segClosest(c, A, B, hitPoint).distanceToSquared(c) > r * r * 0.81) continue;
    obj.slashId = slashId;
    cutObject(obj, A, n, push, lava, slashId);
  }
}
// `sweeping`: the blade is mid-swing this frame (energy waves already in
// flight keep cutting either way).
export function slashHits(sweeping) {
  const waves = trails.filter((t) => t.energy && t.samples.length);
  if (!sweeping && !waves.length && !flying.length) return;
  const targets = cuttables();
  if (sweeping) {
    sword.pivot.getWorldQuaternion(qSwordWorld);
    bladeNormal.set(1, 0, 0).applyQuaternion(qSwordWorld);             // the blade's flat face: across the swing
    swingDir.copy(combo.edge).applyQuaternion(character.rig.getWorldQuaternion(qRig)).normalize();
    cutAlong(targets, bladeAt(0), bladeAt(slashFar(combo.energy, combo.reach, combo.charge)), bladeNormal, combo.energy, combo.slashId);
  }
  // An energy wave keeps cutting as it travels out.
  // A charged wave's ripple cuts along its whole outer edge as it spreads,
  // in the slash's plane, pushing pieces outward.
  for (const w of flying) for (let i = 1; i < w.edge.length; i++) {
    wavePush.subVectors(w.edge[i], w.centre).normalize();
    cutAlong(targets, w.edge[i - 1], w.edge[i], w.normal, true, w.slashId, wavePush);
  }
  for (const t of waves) for (const s of t.samples) cutAlong(targets, s.pts[1], s.pts[s.pts.length - 1], s.normal, true, t.slashId); // mid-crescent to the outer edge
}
