// =====================================================================
// Raw input: which keys are held, the mouse-look angles, pointer lock.
// It knows nothing about what keys DO — gameplay (player/controls.js)
// and menus (ui/panels.js) register key handlers here instead.
//
// Key handlers run in the order they were added (main.js decides it).
// A handler that returns true "consumes" the key: later handlers don't
// see it and it isn't counted as held. That's how an open menu keeps
// keys away from the game.
// =====================================================================
import * as THREE from "three";
import { renderer } from "./engine.js";
import { settings } from "./settings.js";

export const keys = new Set(); // codes of the keys held right now ("KeyW", "Space" …)

// Where the player is looking. yaw: left/right (radians), 0 = facing -Z,
// toward the sunset. pitch: up/down. dir: the unit look vector, refreshed
// by updateLookDir() once a frame.
export const look = { yaw: 0, pitch: 0.05, dir: new THREE.Vector3() };
export function updateLookDir() {
  const { yaw, pitch } = look;
  look.dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
}

// False while a menu owns the mouse and keyboard (set by ui/panels.js).
export const input = { enabled: true };

export const isLocked = () => document.pointerLockElement === renderer.domElement;
export const requestLock = () => renderer.domElement.requestPointerLock();

const keyHandlers = [];
export const onKeyDown = (fn) => keyHandlers.push(fn);

document.addEventListener("keydown", (ev) => {
  for (const fn of keyHandlers) if (fn(ev)) return;
  keys.add(ev.code);
});
document.addEventListener("keyup", (ev) => keys.delete(ev.code));
window.addEventListener("blur", () => keys.clear()); // avoid "stuck" keys after alt-tab

document.addEventListener("mousemove", (ev) => {
  if (!isLocked()) return;
  const k = 0.0025 * settings.sensitivity;
  look.yaw -= ev.movementX * k;
  look.pitch -= ev.movementY * k * (settings.invertY ? -1 : 1);
  look.pitch = Math.max(-1.5, Math.min(1.5, look.pitch)); // don't let the view flip over
});
