// =====================================================================
// Sword attacks: a four-hit combo (the slashes themselves are data, in
// slashes.js).
// Clicking starts slash 1. Clicking again WHILE a slash is playing
// queues the next one, which starts the moment the current one ends;
// clicking within CHAIN_WINDOW (1 s) after it ends also carries on to the
// next one. Any later and it starts over; after slash 4 it always starts
// over. Keys 1–4 play one particular slash.
// Holding Q as a slash starts makes it an energy slash (costs crystal
// energy, plays slower and heavier, throws a cutting wave). A charged
// wave is an energy slash fed by an orb she was gathering (see
// combat.js): `charge` 0..1 = how full the orb was; its trail grows with
// it (trails.js) and as the sweep ends it sends out a ripple (wave.js).
//
// Whether her hands are free to start a slash (not firing the beam or
// holding an orb) is checked by combat.js before calling in here.
// =====================================================================
import * as THREE from "three";
import { keys } from "../core/input.js";
import { stats, spendEnergy, energyShort, holdRegen } from "../player/stats.js";
import { nextCutId } from "../world/destruction.js";
import { SLASH_SETS, TORNADO } from "./slashes.js";
import { sword } from "./sword.js";
import { startTrail, currentTrail, SLASH_REACH } from "./trails.js";

const CHAIN_WINDOW = 1.0;
export const ENERGY_SLASH_COST = 12;   // crystal energy per energy slash
export const ENERGY_SLASH_SPEED = 0.85; // energy slashes (swing, held finish and all) play at this speed: 15% slower, heavier

// step: index into combo.set (-1 = not attacking); t: seconds into it;
// queued: the slash to start next (-1 = none); after a slash ends the
// combo stays open for `window` seconds, and a click then carries on to
// `next`; set: the grip's slashes; energy: this is an energy slash;
// slashId: the cut id of this slash (see destruction.nextCutId);
// mouseHeld: left button down (holds a tornado); charge: a charged
// wave's strength, 0..1 (0 for every other slash); wave: this is one. The posing code writes
// dir / edge (where the blade points and its edge faces, rig space) and
// reach (this slash's reach) each frame.
export const combo = {
  step: -1, t: 0, queued: -1, next: 0, window: 0, energy: false, set: SLASH_SETS[0],
  tornado: false, tornadoDone: false, releasing: false, spinExtra: 0, slashId: -1, mouseHeld: false, charge: 0, wave: false,
  dir: new THREE.Vector3(), edge: new THREE.Vector3(), reach: SLASH_REACH,
};
export const slashing = () => combo.step >= 0;
export const currentSlash = () => (combo.step >= 0 ? combo.set[combo.step] : null);

export function attackClick() {
  if (combo.step < 0) startSlash(combo.window > 0 ? combo.next : 0);
  else if (combo.step < combo.set.length - 1) combo.queued = combo.step + 1;
}
// That particular slash, now, or straight after the current one.
export function triggerSlash(i) {
  if (combo.step < 0) startSlash(i);
  else combo.queued = i;
}
// Slash i as a charged wave: its energy is already paid (by the orb).
export function chargedSlash(i, charge) { startSlash(i, charge); }
// A new grip starts a fresh combo.
export function switchGrip(count) {
  sword.grip = (sword.grip + 1) % count;
  combo.window = 0;
}

const attackHeld = () => combo.mouseHeld || keys.has("Digit" + (combo.step + 1));
function updateTornado(dt, cur) {
  if (!cur.spin || combo.tornadoDone) return;
  const entryT = TORNADO.entry * cur.dur;
  if (!combo.tornado) {
    if (combo.t < entryT) return;
    if (!attackHeld()) { combo.tornadoDone = true; return; } // passed the point without holding: a normal spin slash
    combo.tornado = true; combo.releasing = false;
  }
  combo.t = entryT; // the slash's own timeline waits while she spins
  if (!attackHeld()) combo.releasing = true;
  const before = combo.spinExtra;
  combo.spinExtra += TORNADO.speed * (combo.energy ? ENERGY_SLASH_SPEED : 1) * dt;
  if (combo.energy) holdRegen(); // no refilling while an energy tornado is burning it
  const turn = Math.PI * 2, crossed = Math.floor(combo.spinExtra / turn) > Math.floor(before / turn);
  if (!crossed) return;
  if (combo.releasing) {   // let go: finish on a whole turn, then on into the rising cut
    combo.spinExtra = Math.floor(combo.spinExtra / turn) * turn;
    combo.tornado = false; combo.tornadoDone = true;
    return;
  }
  combo.slashId = currentTrail().slashId = nextCutId(); // a fresh cut each turn
  if (combo.energy) {
    if (stats.energy >= TORNADO.cost) spendEnergy(TORNADO.cost);
    else { combo.energy = false; currentTrail().energy = false; energyShort(); }
  }
}
function startSlash(i, charge = -1) {
  combo.step = i; combo.t = 0; combo.queued = -1;
  combo.tornado = false; combo.tornadoDone = false; combo.releasing = false; combo.spinExtra = 0;
  combo.set = SLASH_SETS[sword.grip];
  // Energy slash: Q held as the slash starts, and enough crystal energy.
  combo.energy = false; combo.charge = 0; combo.wave = charge >= 0;
  if (combo.wave) { combo.energy = true; combo.charge = charge; }
  else if (keys.has("KeyQ")) {
    if (stats.energy >= ENERGY_SLASH_COST) { spendEnergy(ENERGY_SLASH_COST); combo.energy = true; }
    else energyShort();
  }
  combo.slashId = nextCutId(); // each thing is cut at most once per slash
  startTrail(combo.energy, combo.slashId, combo.charge);
}
export function updateCombo(dt) {
  if (combo.step < 0) { combo.window = Math.max(0, combo.window - dt); return; }
  combo.t += dt * (combo.energy ? ENERGY_SLASH_SPEED : 1); // energy slashes play slower, heavier
  const cur = combo.set[combo.step];
  updateTornado(dt, cur);
  if (combo.t >= cur.dur + (cur.hold || 0)) {   // swing, then the held finish
    if (combo.queued >= 0) startSlash(combo.queued);
    else {
      // Leave the chain open, unless that was the finisher.
      combo.next = combo.step + 1;
      combo.window = combo.next < combo.set.length ? CHAIN_WINDOW : 0;
      combo.step = -1;
    }
  }
}
