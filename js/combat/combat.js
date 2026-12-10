// =====================================================================
// Combat's front door. Controls, posing and the game loop talk to
// combat through these functions instead of reaching into each ability.
// This is also where the abilities' rules about each other live: she has
// two hands, so a slash, the beam and an orb can't overlap. Each ability
// module (combo, beam, orb) stays ignorant of the others.
// =====================================================================
import { keys } from "../core/input.js";
import { stats, spendEnergy } from "../player/stats.js";
import { combo, attackClick, triggerSlash, chargedSlash, switchGrip, updateCombo, slashing, ENERGY_SLASH_COST } from "./combo.js";
import { beam, beamCanFire, updateBeam } from "./beam.js";
import { orbCast, orbBusy, startOrbCharge, releaseOrb, absorbOrb, updateOrbs } from "./orb.js";
import { GRIPS, updateSwordGlow } from "./sword.js";
import { updateTrails } from "./trails.js";
import { armWave, updateWaves } from "./wave.js";
import { slashHits } from "./hits.js";
import { impact, updateImpact } from "./impact.js";

export { impact }; // crystal body / rocket spear state, for the HUD

const handsBusy = () => beam.active || orbBusy(); // casting: no slashing

// ---- Actions (called by player/controls.js) ----
export function attackPress() { combo.mouseHeld = true; if (!handsBusy()) attackClick(); }
export function attackRelease() { combo.mouseHeld = false; } // (ends a tornado slash)
// 1-4: that slash; while gathering an orb, the orb goes into the sword:
// the slash plays charged and sends out a ripple (wave.js) as its sweep
// ends. Never cheaper than a plain energy slash: a tiny orb is topped up
// from the bar.
export function slashKey(i) {
  if (orbCast.charging) {
    const { energy, fill } = absorbOrb();
    spendEnergy(Math.max(0, ENERGY_SLASH_COST - energy));
    chargedSlash(i, fill);
    armWave(fill);
  } else if (!handsBusy()) triggerSlash(i);
}
export function nextGrip() { switchGrip(GRIPS.length); }
// Right mouse: the beam, or with Q held, charge an orb.
export function castPress(withQ) {
  if (withQ) { if (!orbBusy() && !slashing() && !beam.active) startOrbCharge(); }
  else { beam.held = true; beam.warned = false; }
}
export function castRelease() { beam.held = false; releaseOrb(); }
// Let go of everything (the game lost the mouse).
export function releaseAll() { beam.held = false; combo.mouseHeld = false; releaseOrb(); }

// ---- State for posing (player/animate.js) ----
// Both hands out, palms forward: firing the beam or holding / throwing an orb.
export const isCasting = () => beamCanFire(slashing() || orbBusy()) || orbBusy();
// Channelling energy: the sword blazes.
const swordCharged = () => (slashing() && combo.energy) || beam.held || orbCast.charging || (keys.has("KeyQ") && stats.energy > 0);

// ---- Per frame (called by main.js, in this order around the posing) ----
// Before posing: advance the combo.
export function updateAttacks(dt) { updateCombo(dt); }
export function updateSword(dt) { updateSwordGlow(dt, swordCharged()); }
// After posing (the blade and hands are where they'll be drawn):
// `sweeping`: the blade is mid-slash; `trailsOn`: draw slash lines (she's visible).
export function updateAbilities(dt, sweeping, trailsOn) {
  updateTrails(dt, sweeping && trailsOn, combo.reach);
  updateBeam(dt, slashing(), orbBusy());
  updateOrbs(dt);
  updateWaves(dt, sweeping);
  updateImpact(dt);
  slashHits(sweeping);
}
