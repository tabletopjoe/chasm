// =====================================================================
// Dev tools: every switch, slider and button in the dev panel's Controls
// tab is declared here (see core/dev.js for the kinds), and the few that
// need something done each frame are done in updateDev().
//
// Most controls are just values other modules read (`dev.freezeEnemies`
// and `dev.enemiesAttack` in actors/enemies.js, `dev.invulnerable` and `dev.timeScale` in main.js, `dev.noBounds` in
// player/movement.js); those modules stay in charge of what the value
// means. To add a tool: declare it below, read `dev.<id>` where it
// matters.
//
// This is a top layer, like ui/: it may reach into anything.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { look } from "../core/input.js";
import { dev, devControl } from "../core/dev.js";
import { world } from "../world/world.js";
import { stats, ENERGY_MAX } from "../player/stats.js";
import { player } from "../player/movement.js";
import { ENEMIES } from "../data/actors.js";
import { clearEnemies, spawnEnemies, spawnEnemyAt } from "../actors/enemies.js";

export function initDevTools() {
  // ---- Time ----
  devControl({ id: "timeScale", group: "Time", label: "Game speed", type: "slider", value: 1, min: 0, max: 2, step: 0.05, unit: "×",
    hint: "Slows or speeds up the whole game. 0 = paused (the camera still turns)." });

  // ---- Player ----
  devControl({ id: "infiniteEnergy", group: "Player", label: "Infinite crystal energy", type: "toggle", value: false });
  devControl({ id: "noBounds", group: "Player", label: "Ignore level edges", type: "toggle", value: false,
    hint: "No invisible walls or height limit." });
  devControl({ id: "invulnerable", group: "Player", label: "Invulnerable", type: "toggle", value: false,
    hint: "Hits still knock her about, but take no health." });

  // ---- Enemies ----
  devControl({ id: "enemiesAttack", group: "Enemies", label: "Enemies attack her", type: "toggle", value: true,
    hint: "Off: they ignore her and just wander." });
  devControl({ id: "freezeEnemies", group: "Enemies", label: "Freeze enemies", type: "toggle", value: false,
    hint: "They stop where they are (still solid and breakable)." });
  devControl({ id: "roamScale", group: "Enemies", label: "Roaming monsters", type: "slider", value: 1, min: 0, max: 4, step: 0.25, unit: "×",
    hint: "× the open level's spawns.max (0 = none)." });
  devControl({ id: "spawnType", group: "Enemies", label: "Type to spawn", type: "select", value: Object.keys(ENEMIES)[0],
    options: Object.entries(ENEMIES).map(([id, d]) => [id, d.name]) });
  devControl({ id: "spawnHere", group: "Enemies", label: "Spawn in front of her", type: "button", run: () => spawnInFront(dev.spawnType) });
  devControl({ id: "clearEnemies", group: "Enemies", label: "Remove all enemies", type: "button", run: clearEnemies });
  devControl({ id: "respawnEnemies", group: "Enemies", label: "Respawn the level's enemies", type: "button",
    run: () => { clearEnemies(); spawnEnemies(world.level); } });

  // ---- View ----
  devControl({ id: "showColliders", group: "View", label: "Show colliders", type: "toggle", value: false,
    hint: "Wire spheres round everything solid near her." });
  devControl({ id: "noFog", group: "View", label: "No fog", type: "toggle", value: false });
  devControl({ id: "showFps", group: "View", label: "Frame rate", type: "toggle", value: false });
}

// A `type` enemy a little way in front of where she's looking.
export function spawnInFront(type, dist = 28) {
  const x = player.pos.x - Math.sin(look.yaw) * dist, z = player.pos.z - Math.cos(look.yaw) * dist;
  spawnEnemyAt(type, x, z);
}

// ---- Each frame (main.js, after the world's updated) ----
const MAX_SPHERES = 600;
let spheres = null;                        // collider wireframes, made the first time they're shown
const m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
const fpsEl = document.getElementById("dev-fps");
let fpsTime = 0, fpsFrames = 0;

export function updateDev(dt) {
  if (dev.infiniteEnergy) stats.energy = ENERGY_MAX;
  if (dev.noFog && scene.fog) { scene.fog.near = 1e6; scene.fog.far = 2e6; } // (the level's atmosphere sets it again each frame)

  // Collider wireframes: the nearest MAX_SPHERES solid spheres.
  if (dev.showColliders) {
    if (!spheres) {
      spheres = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0x40ffb0, wireframe: true, transparent: true, opacity: 0.5, depthTest: false, fog: false }), MAX_SPHERES);
      spheres.frustumCulled = false;
      spheres.renderOrder = 10;
    }
    if (spheres.parent !== scene) scene.add(spheres);
    let n = 0;
    for (const c of world.colliders) {
      if (n === MAX_SPHERES) break;
      if (Math.abs(c.x - player.pos.x) > 150 || Math.abs(c.z - player.pos.z) > 150) continue;
      spheres.setMatrixAt(n++, m4.compose(v3.set(c.x, c.y, c.z), q0, s3.setScalar(c.r)));
    }
    spheres.count = n;
    spheres.instanceMatrix.needsUpdate = true;
  } else if (spheres?.parent) scene.remove(spheres);

  // Frame rate, averaged over half a second (real time, not game speed).
  fpsEl.hidden = !dev.showFps;
  if (dev.showFps) {
    fpsTime += dt; fpsFrames++;
    if (fpsTime > 0.5) { fpsEl.textContent = `${Math.round(fpsFrames / fpsTime)} fps`; fpsTime = fpsFrames = 0; }
  }
}
