// =====================================================================
// The HUD: the status line and the health / crystal-energy gauges in
// the bottom-left. Read-only: it shows game state, never changes it.
// =====================================================================
import { world } from "../world/world.js";
import { stats, ENERGY_MAX } from "../player/stats.js";
import { player } from "../player/movement.js";
import { view } from "../player/camera.js";
import { sword, GRIPS } from "../combat/sword.js";
import { impact } from "../combat/combat.js";

const hud = document.getElementById("hud");
const crystalBar = document.getElementById("crystal-bar"), crystalFill = crystalBar.querySelector("i");
const healthFill = document.querySelector("#health-bar i");
const hurtEl = document.getElementById("hurt"), downEl = document.getElementById("knocked-out");

export function updateGauges() {
  crystalFill.style.height = (100 * stats.energy / ENERGY_MAX).toFixed(1) + "%";
  crystalBar.classList.toggle("spent", stats.flash > 0);
  healthFill.style.width = (100 * stats.health / stats.healthMax).toFixed(1) + "%";
  hurtEl.style.opacity = stats.hurtFlash.toFixed(2);
  downEl.classList.toggle("show", stats.down > 0);
}

export function updateHud() {
  const p = player.pos;
  hud.textContent =
    `${player.mode}${player.boosting ? " · BOOST" : ""}${impact.mode === "spear" ? " · ROCKET SPEAR" : impact.mode ? " · CRYSTAL BODY" : ""} · ${view.firstPerson ? "first-person" : "chase"} cam · ${GRIPS[sword.grip].name} grip · ` +
    `altitude ${(p.y - world.heightAt(p.x, p.z)).toFixed(1)} · speed ${player.vel.length().toFixed(1)} · ${world.zone?.name ?? ""}${world.level.kind === "path" ? ` ${Math.round(-p.z)}m` : ""}`;
}
