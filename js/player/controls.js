// =====================================================================
// Gameplay controls: what the keys and mouse buttons do while playing.
// (Held keys like WASD are read straight from `keys` by movement.)
//   Left-click: slash (hold through a spin slash: tornado)
//   Right-click (hold): energy beam; with Q held: charge an orb, release to throw
//   1–4: one particular slash; while charging an orb: a charged energy wave instead of the throw · Space: jump / fly · V: camera · R: grip
//   Q (hold): her body cuts what it touches; with F boost, a rocket spear (combat/impact.js)
// =====================================================================
import { onKeyDown, input, isLocked, keys } from "../core/input.js";
import * as combat from "../combat/combat.js";
import { pressJump } from "./movement.js";
import { view } from "./camera.js";

export function initControls() {
  onKeyDown((ev) => {
    const plain = !ev.repeat && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
    // 1–4: one particular slash (maybe temporary), Q held makes it an energy slash.
    const digit = /^Digit([1-4])$/.exec(ev.code);
    if (digit && plain && isLocked()) combat.slashKey(Number(digit[1]) - 1);
    if (ev.code === "Space") ev.preventDefault();
    if (ev.code === "Space" && !ev.repeat) pressJump();
    if (ev.code === "KeyV" && !ev.repeat) view.firstPerson = !view.firstPerson;
    if (ev.code === "KeyR" && !ev.repeat) combat.nextGrip(); // switch sword grip (and with it the slash set)
    return false; // never consumes: the key still counts as held
  });

  document.addEventListener("mousedown", (ev) => {
    if (!isLocked() || !input.enabled) return;
    if (ev.button === 0) combat.attackPress();
    else if (ev.button === 2) combat.castPress(keys.has("KeyQ"));
  });
  document.addEventListener("mouseup", (ev) => {
    if (ev.button === 0) combat.attackRelease();
    if (ev.button === 2) combat.castRelease();
  });
  document.addEventListener("contextmenu", (ev) => ev.preventDefault()); // right-click is the beam, not a menu
  document.addEventListener("pointerlockchange", () => {
    if (!isLocked()) combat.releaseAll(); // let go when paused
  });
}
