// =====================================================================
// One shared point light for all the energy effects (beam, orb,
// explosions, the glowing sword): each asks for light each frame with
// requestFxLight() and the brightest request wins; applyFxLight() runs
// once at the end of the frame's updates.
// It lives in the scene permanently, even when dark — changing how many
// lights are visible makes every lit material recompile (a long freeze),
// and each extra light costs every pixel, lit or not.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";

const fxLight = new THREE.PointLight(0xffd0dc, 0, 12, 2);
scene.add(fxLight);
const fxWant = { i: 0, p: new THREE.Vector3(), d: 12 };

export function requestFxLight(pos, intensity, distance) {
  if (intensity > fxWant.i) { fxWant.i = intensity; fxWant.p.copy(pos); fxWant.d = distance; }
}
export function applyFxLight() {
  fxLight.intensity = fxWant.i;
  if (fxWant.i > 0) { fxLight.position.copy(fxWant.p); fxLight.distance = fxWant.d; }
  fxWant.i = 0;
}
