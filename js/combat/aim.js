// =====================================================================
// Aiming for the two-handed energy casts (beam, orb): where the
// crosshair is pointing, and the focal point just in front of her palms.
// =====================================================================
import * as THREE from "three";
import { camera } from "../core/engine.js";
import { look } from "../core/input.js";
import { world } from "../world/world.js";
import { character } from "../player/body.js";

export const AIM_RANGE = 400; // world units

const aimProbe = new THREE.Vector3(), palmL = new THREE.Vector3(), palmR = new THREE.Vector3(), target = new THREE.Vector3();

// Where the crosshair is pointing: march out from the camera until the
// ray dips under the terrain, or give up at full range. Writes the point
// into `out`; returns true if it hit the ground.
// (Coarse steps, then a few halvings to pin down where it crosses.)
export function crosshairTarget(out) {
  const below = (d) => { aimProbe.copy(camera.position).addScaledVector(look.dir, d); return aimProbe.y < world.heightAt(aimProbe.x, aimProbe.z); };
  for (let d = 1; d <= AIM_RANGE; d += 2.5) {
    if (!below(d)) continue;
    let lo = Math.max(0, d - 2.5), hi = d;
    for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2; if (below(mid)) hi = mid; else lo = mid; }
    out.copy(camera.position).addScaledVector(look.dir, hi);
    return true;
  }
  out.copy(camera.position).addScaledVector(look.dir, AIM_RANGE);
  return false;
}

// The point midway between her palms, pushed `ahead` toward the
// crosshair's target; `outDir` = the direction to that target. Returns
// { reach: distance from the palms to the target, hit: target is ground }.
export function palmsFocus(outFrom, outDir, ahead) {
  const { joints } = character;
  joints.wristL.localToWorld(palmL.set(0, -0.06, 0));
  joints.wristR.localToWorld(palmR.set(0, -0.06, 0));
  outFrom.addVectors(palmL, palmR).multiplyScalar(0.5);
  const hit = crosshairTarget(target);
  outDir.subVectors(target, outFrom);
  const reach = outDir.length();
  outDir.normalize();
  outFrom.addScaledVector(outDir, ahead);
  return { reach, hit };
}
