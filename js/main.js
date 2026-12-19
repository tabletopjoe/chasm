// =====================================================================
// chasmRun — start-up and the game loop.
//
// This file is the conductor: it decides what gets built, in what order,
// and the order things update in each frame. Modules don't call each
// other's per-frame updates; they all get called from frame() below, so
// the whole frame can be read top to bottom here. See ARCHITECTURE.md.
// =====================================================================
import * as THREE from "three";
import { renderer, scene, camera, time } from "./core/engine.js";
import { look } from "./core/input.js";
import { settings } from "./core/settings.js";
import { dev } from "./core/dev.js";
import { on, emit } from "./core/events.js";
import { registerSaver, loadGame, startAutosave } from "./core/save.js";
import { world, loadLevel, updateWorld } from "./world/world.js";
import { updateDestruction } from "./world/destruction.js";
import { spawnEnemies, updateEnemies } from "./actors/enemies.js";
import { applyFxLight } from "./fx/light.js";
import { updateParticles } from "./fx/particles.js";
import { character, buildCharacter } from "./player/body.js";
import { animateCharacter, pose } from "./player/animate.js";
import { player, spawnPlayer, updateMovement, savePlayer, loadPlayer, knockPlayer } from "./player/movement.js";
import { PLAYER_RADIUS, PLAYER_HEIGHT } from "./player/config.js";
import { placeCharacter, updateCamera, boostFraction } from "./player/camera.js";
import { stats, updateStats, hurt, restoreHealth } from "./player/stats.js";
import { initControls } from "./player/controls.js";
import * as combat from "./combat/combat.js";
import { travelTo, updateTravel, saveTravel, loadTravel } from "./game/travel.js";
import { buildSword, addSwordGlow } from "./combat/sword.js";
import { makeOrb, updateExplosions } from "./combat/orb.js";
import { initPanels, togglePanel } from "./ui/panels.js";
import { initPreview, renderPreview } from "./ui/preview.js";
import { updateHud, updateGauges } from "./ui/hud.js";
import { initMap, updateMap } from "./ui/map.js";
import { initDevTools, updateDev } from "./dev/tools.js";
import { initDevPanel, renderDevPanel } from "./ui/devpanel.js";

// ---- Build the world and the player. ----
// Always starts in the homeland (her armour's reflections come from its
// sky); a save made somewhere else moves her there just below.
loadLevel("desert");
spawnEnemies(world.level);
buildCharacter(world.envMap, buildSword);
addSwordGlow();
scene.add(character.mesh);
spawnPlayer();

// ---- Saving: pick up where she left off. ----
// When she's put somewhere new (a save loaded, sent back to the start),
// build the world round her there at once instead of streaming it in.
const buildAroundHer = () => updateWorld(0, player.pos.x, player.pos.z, Infinity);
on("game:loaded", buildAroundHer);
on("player:moved", buildAroundHer);
registerSaver("travel", { save: saveTravel, load: loadTravel, missing: {} }); // first: which level, before where in it
registerSaver("player", { save: savePlayer, load: loadPlayer });
loadGame();
startAutosave();

// ---- Enemies hitting her (actors/enemies.js announces it). ----
// Knocked back, and hurt (not with the dev panel's "Invulnerable" on).
// Out of health: knocked out, and back at the level's start, healed
// (and safe for a few seconds).
on("player:hit", ({ damage, from }) => {
  knockPlayer(from, 9 + damage * 0.5);
  if (!hurt(dev.invulnerable ? 0 : damage)) return;
  restoreHealth();
  stats.down = 2.5;
  stats.sinceHurt = -3; // a few seconds' grace to get her bearings
  spawnPlayer();
  emit("player:moved", { pos: player.pos });
  emit("player:down", {});
});

// ---- Wire up input. Menus first, so an open menu gets keys before the game. ----
initDevTools();   // declares the dev panel's controls (before the panel draws them)
initPanels();
initDevPanel();
initPreview();
initMap();
initControls();

// ---- The frame. ----
const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  const realDt = Math.min(clock.getDelta(), 0.05); // clamp so a tab switch doesn't teleport you
  const dt = realDt * dev.timeScale;                // dev panel: slow motion / pause
  time.elapsed += dt;

  // Move, then pose her where she ended up.
  updateMovement(dt);
  const boostFrac = boostFraction();
  placeCharacter();
  updateTravel(dt);              // stepped through a portal door?
  updateEnemies(dt, player.pos, PLAYER_RADIUS, PLAYER_HEIGHT); // before the attacks, so hits test where they are now
  combat.updateAttacks(dt);
  updateStats(dt);
  combat.updateSword(dt);
  const { sweeping } = animateCharacter(dt, boostFrac);

  // Abilities and the world reacting to them (need her final pose).
  combat.updateAbilities(dt, sweeping, character.mesh.visible);
  updateDestruction(dt);
  updateExplosions(dt);
  updateParticles(dt);
  applyFxLight();

  // Camera, the world streamed in round her, sun, HUD, draw.
  updateCamera(dt, boostFrac);
  const p = player.pos;
  updateWorld(dt, p.x, p.z);
  updateDev(realDt);             // dev tools (after the world: may override its fog)
  world.sun.position.copy(p).addScaledVector(world.sunDir, 150);
  world.sun.target.position.copy(p);
  updateGauges();
  updateHud();
  updateMap();
  renderer.render(scene, camera);
  renderPreview(realDt);
  renderDevPanel(realDt);
}

// Compile every shader up front — the effects too, briefly made visible
// (plus a sample orb) — so nothing stalls the first time it appears.
(function prewarmShaders() {
  const hidden = [];
  scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  const sampleOrb = makeOrb();
  renderer.compile(scene, camera);
  scene.remove(sampleOrb);
  for (const o of hidden) o.visible = false;
})();
frame();

// Debug handle: poke at the game from the browser console, e.g. chasm.pose or chasm.player.pos
window.chasm = {
  togglePanel, settings, player, pose, camera, scene, renderer, world, travelTo,
  get joints() { return character.joints; }, get rig() { return character.rig; }, get playerMesh() { return character.mesh; },
  setView: (y, p) => { look.yaw = y; look.pitch = p; },
};
