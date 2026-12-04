// =====================================================================
// The follow camera: close behind the character (default), or
// first-person (V). Also places her mesh where the player is each frame.
// =====================================================================
import { camera } from "../core/engine.js";
import { look } from "../core/input.js";
import { settings } from "../core/settings.js";
import { world } from "../world/world.js";
import { CHAR_SCALE, EYE_HEIGHT } from "./config.js";
import { character } from "./body.js";
import { player, FLY_SPEED, BOOST_SPEED, FOV_NORMAL, FOV_BOOST } from "./movement.js";

export const view = { firstPerson: false }; // start in the behind-the-character camera

const CAM_DIST = 3.2 * CHAR_SCALE;   // how far behind the character
const CAM_UP = 0.9 * CHAR_SCALE;     // how far above the anchor — keeps the crosshair just over the head
const CAM_ANCHOR = 1.3 * CHAR_SCALE; // the point on the character (height above feet) the camera orbits

// 0 … 1: how far into a boost she is (speed above normal flight).
export const boostFraction = () =>
  Math.min(1, Math.max(0, (player.vel.length() - FLY_SPEED) / (BOOST_SPEED - FLY_SPEED)));

// Her mesh follows the player and turns with the view; hidden in first-person.
export function placeCharacter() {
  const { mesh } = character;
  mesh.position.copy(player.pos);
  mesh.rotation.y = look.yaw;
  mesh.visible = !view.firstPerson;
}

export function updateCamera(dt, boostFrac) {
  const { pos } = player, lookDir = look.dir;
  if (view.firstPerson) {
    camera.position.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
  } else {
    // Orbit: start at the anchor, back off opposite the look direction, lift up.
    camera.position.set(pos.x, pos.y + CAM_ANCHOR, pos.z).addScaledVector(lookDir, -CAM_DIST);
    camera.position.y += CAM_UP;
    camera.position.y = Math.max(camera.position.y, world.heightAt(camera.position.x, camera.position.z) + 0.4);
  }
  camera.lookAt(camera.position.x + lookDir.x, camera.position.y + lookDir.y, camera.position.z + lookDir.z);
  world.sky.position.copy(camera.position); // the sky is always "infinitely" far away

  // FOV kick: widen the view as speed climbs above normal flight speed.
  const fov = settings.fov + (FOV_BOOST - FOV_NORMAL) * boostFrac; // base FOV comes from settings
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * (1 - Math.exp(-8 * dt));
    camera.updateProjectionMatrix(); // needed whenever fov changes
  }
}
