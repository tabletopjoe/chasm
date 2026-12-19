// =====================================================================
// Health and crystal energy (placeholder name), shown by the gauges in
// the bottom-left (ui/hud.js). Enemies take health (hurt(), from the
// "player:hit" event in main.js); it creeps back once she's been left
// alone a while. At none she's knocked out (main.js). Crystal energy
// powers her abilities (each one says what it costs); it refills quickly
// once she stops using it. All placeholder numbers until the real
// mechanics are worked out.
// =====================================================================
export const ENERGY_MAX = 150;   // (was 100: abilities' costs stayed the same, so she has 50% more to spend)
const ENERGY_REGEN = 45;        // per second (≈3.3 s from empty)…
const REGEN_DELAY = 0.35;       // …starting this long after she last used any
const HEALTH_REGEN = 5;         // per second…
const HEAL_DELAY = 6;           // …starting this long after she was last hurt
const GRACE = 0.6;              // after a hit, this long before another can hurt her

// sinceUse: seconds since energy was last spent; flash: seconds left of
// the "not enough energy" flash on the gauge; sinceHurt: seconds since
// she was last hit; hurtFlash: 0…1, the red edge of the screen; down:
// seconds left of the "knocked out" notice.
export const stats = { health: 100, healthMax: 100, energy: ENERGY_MAX, sinceUse: 99, flash: 0, sinceHurt: 99, hurtFlash: 0, down: 0 };

// A hit: take `amount` health (none in the grace after the last hit).
// True = that was the last of it: she's knocked out.
export function hurt(amount) {
  if (stats.sinceHurt < GRACE) return false;
  stats.sinceHurt = 0;
  stats.hurtFlash = Math.min(1, 0.45 + amount / 40);
  stats.health = Math.max(0, stats.health - amount);
  return stats.health <= 0;
}
export function restoreHealth() { stats.health = stats.healthMax; }

export function spendEnergy(amount) { stats.energy = Math.max(0, stats.energy - amount); stats.sinceUse = 0; }
export function energyShort() { stats.flash = 0.3; } // not enough: flash the gauge
export function holdRegen() { stats.sinceUse = 0; }  // something is burning energy: no refilling yet

export function updateStats(dt) {
  stats.sinceUse += dt;
  if (stats.sinceUse > REGEN_DELAY) stats.energy = Math.min(ENERGY_MAX, stats.energy + ENERGY_REGEN * dt);
  stats.flash = Math.max(0, stats.flash - dt);
  stats.sinceHurt += dt;
  if (stats.sinceHurt > HEAL_DELAY) stats.health = Math.min(stats.healthMax, stats.health + HEALTH_REGEN * dt);
  stats.hurtFlash = Math.max(0, stats.hurtFlash - dt * 1.6);
  stats.down = Math.max(0, stats.down - dt);
}
