// =====================================================================
// Character panel (2): armour swatches and a live 3D preview. The
// preview is a second render of the same scene from an orbiting camera,
// drawn only inside the #preview box (the "scissor" rectangle).
// Click-and-drag in it to turn her (left/right) and tilt the view
// (up/down). The slow automatic spin pauses while dragging and eases
// back in a couple of seconds after letting go.
// =====================================================================
import * as THREE from "three";
import { renderer, scene, camera } from "../core/engine.js";
import { look } from "../core/input.js";
import { on } from "../core/events.js";
import { world } from "../world/world.js";
import { CHAR_SCALE } from "../player/config.js";
import { character, CHERRY } from "../player/body.js";
import { player } from "../player/movement.js";
import { ui } from "./panels.js";

const PREVIEW_PANEL = 2;
const previewEl = document.getElementById("preview");
const previewCam = new THREE.PerspectiveCamera(30, 1, 0.05, 1500);
let previewAngle = 0, previewTilt = 0, previewDrag = null, previewIdle = 99, previewSpin = 1;
const PREVIEW_TILT_MIN = -0.35, PREVIEW_TILT_MAX = 0.9; // radians below / above her

export function initPreview() {
  document.getElementById("swatches").innerHTML =
    CHERRY.map((hex) => `<i style="background:#${hex.toString(16).padStart(6, "0")}"></i>`).join("");

  on("panel:changed", ({ panel }) => { if (panel === PREVIEW_PANEL) previewAngle = 0; }); // starts facing her front

  previewEl.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    previewDrag = { x: ev.clientX, y: ev.clientY };
    previewSpin = 0; // grabbing stops the spin at once (it eases back in after letting go)
    try { previewEl.setPointerCapture(ev.pointerId); } catch {} // keep the drag even if the pointer leaves the box
    previewEl.classList.add("dragging");
    ev.preventDefault();
  });
  previewEl.addEventListener("pointermove", (ev) => {
    if (!previewDrag) return;
    previewAngle -= (ev.clientX - previewDrag.x) * 0.012;
    previewTilt = Math.max(PREVIEW_TILT_MIN, Math.min(PREVIEW_TILT_MAX, previewTilt + (ev.clientY - previewDrag.y) * 0.008));
    previewDrag = { x: ev.clientX, y: ev.clientY };
    previewIdle = 0;
  });
  const endPreviewDrag = () => { previewDrag = null; previewEl.classList.remove("dragging"); };
  previewEl.addEventListener("pointerup", endPreviewDrag);
  previewEl.addEventListener("pointercancel", endPreviewDrag);
}

export function renderPreview(dt) {
  if (ui.panel !== PREVIEW_PANEL) return;
  const r = previewEl.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  previewIdle += dt;
  const spinGoal = previewDrag || previewIdle < 2 ? 0 : 1;   // paused while (and just after) dragging
  previewSpin += (spinGoal - previewSpin) * Math.min(1, dt * 1.5);
  previewAngle += dt * 0.5 * previewSpin;
  const p = player.pos;
  const a = look.yaw + Math.PI + previewAngle; // yaw + pi = in front of her
  const dist = 3.6 * CHAR_SCALE, lookY = 0.95 * CHAR_SCALE, el = 0.08 + previewTilt; // el: view angle above her waist
  previewCam.aspect = r.width / r.height;
  previewCam.updateProjectionMatrix();
  previewCam.position.set(
    p.x + Math.sin(a) * Math.cos(el) * dist,
    p.y + lookY + Math.sin(el) * dist,
    p.z + Math.cos(a) * Math.cos(el) * dist);
  previewCam.lookAt(p.x, p.y + lookY, p.z);

  const mesh = character.mesh, wasVisible = mesh.visible;
  mesh.visible = true;                                // show her even in first-person mode
  world.sky.position.copy(previewCam.position);
  const y = window.innerHeight - r.bottom;            // WebGL measures from the bottom
  renderer.setScissorTest(true);
  renderer.setScissor(r.left, y, r.width, r.height);
  renderer.setViewport(r.left, y, r.width, r.height);
  renderer.render(scene, previewCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  world.sky.position.copy(camera.position);
  mesh.visible = wasVisible;
}
