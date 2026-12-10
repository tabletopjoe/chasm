// =====================================================================
// Health and crystal energy (placeholder name), shown by the gauges in
// the bottom-left (ui/hud.js). Health isn't used yet. Crystal energy
// powers her abilities (each one says what it costs); it refills quickly
// once she stops using it. All placeholder numbers until the real
// mechanics are worked out.
// =====================================================================
export const ENERGY_MAX = 150;   // (was 100: abilities' costs stayed the same, so she has 50% more to spend)
const ENERGY_REGEN = 45;        // per second (≈3.3 s from empty)…
const REGEN_DELAY = 0.35;       // …starting this long after she last used any

// sinceUse: seconds since energy was last spent; flash: seconds left of
// the "not enough energy" flash on the gauge.
export const stats = { health: 100, healthMax: 100, energy: ENERGY_MAX, sinceUse: 99, flash: 0 };

export function spendEnergy(amount) { stats.energy = Math.max(0, stats.energy - amount); stats.sinceUse = 0; }
export function energyShort() { stats.flash = 0.3; } // not enough: flash the gauge
export function holdRegen() { stats.sinceUse = 0; }  // something is burning energy: no refilling yet

export function updateStats(dt) {
  stats.sinceUse += dt;
  if (stats.sinceUse > REGEN_DELAY) stats.energy = Math.min(ENERGY_MAX, stats.energy + ENERGY_REGEN * dt);
  stats.flash = Math.max(0, stats.flash - dt);
}
