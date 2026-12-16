// =====================================================================
// Travel: moving her between levels, by the portal menu (P) or by
// walking through a portal door in the hub.
//
// Two kinds of place she can go:
//   • the hub, always open (data/levels.js, kind "hub")
//   • any level with a `portal` entry, once it's unlocked. Some start
//     unlocked (`portal.unlocked: true`); the story opens the rest with
//     unlockPortal(id). Every unlocked one gets a door in the hub.
//
// travelTo(id) fades out, swaps the level (enterLevel), puts her at the
// right spot, saves, and fades back in. The fade is the UI's job: it
// listens for travel:leaving / travel:arrived.
//
// This is the "game" layer: above world, actors, player and combat
// (it ties them together for a level change), below ui and main.js.
// =====================================================================
import { look } from "../core/input.js";
import { emit } from "../core/events.js";
import { saveGame } from "../core/save.js";
import { LEVELS } from "../data/levels.js";
import { world, loadLevel, portalAt } from "../world/world.js";
import { clearDestruction } from "../world/destruction.js";
import { spawnEnemies } from "../actors/enemies.js";
import { player, spawnPlayer } from "../player/movement.js";
import { releaseAll } from "../combat/combat.js";

export const HUB = "hub";
const FADE_MS = 280;         // fade to black this long before the swap (match #fade in style.css)
const DOOR_GRACE = 1.0;      // seconds after arriving before a door will take her again

export const travel = {
  busy: false,               // mid-fade: ignore doors and further requests
  unlocked: new Set(Object.keys(LEVELS).filter((id) => LEVELS[id].portal?.unlocked)),
  grace: 0,
};

const label = (id) => LEVELS[id].portal?.name ?? LEVELS[id].name;

// Where she can go from the portal menu: the hub first, then every
// unlocked area. { id, name, description, color, here }.
export function destinations() {
  const ids = [HUB, ...Object.keys(LEVELS).filter((id) => LEVELS[id].portal && travel.unlocked.has(id))];
  return ids.map((id) => ({
    id, name: label(id), description: LEVELS[id].description,
    color: LEVELS[id].portal?.color ?? null, here: id === world.id,
  }));
}

// Open an area's portal (story will call this). Returns true if it was new.
export function unlockPortal(id) {
  if (!LEVELS[id]?.portal || travel.unlocked.has(id)) return false;
  travel.unlocked.add(id);
  emit("portal:unlocked", { id });
  return true;
}

// Swap to level `id` right now, no fade: build it, clear what belonged
// to the old one, and put her down. Coming into the hub from an area,
// she stands in front of that area's door; anywhere else, at the spawn.
export function enterLevel(id) {
  const from = world.id;
  releaseAll();
  clearDestruction();
  const doors = id === HUB ? destinations().filter((d) => d.id !== HUB).map((d) => ({ to: d.id, name: d.name, color: d.color })) : [];
  loadLevel(id, { doors });
  spawnEnemies(world.level);
  spawnPlayer();
  const door = world.portals.find((p) => p.to === from);
  if (door) {
    player.pos.set(door.arrive.x, 0, door.arrive.z);
    look.yaw = door.arrive.yaw;
  } else look.yaw = 0;
  look.pitch = 0.05;
  travel.grace = DOOR_GRACE;
  emit("player:moved", { pos: player.pos });
}

// Fade out, swap, save, fade in.
export function travelTo(id) {
  if (travel.busy || !LEVELS[id]) return;
  travel.busy = true;
  emit("travel:leaving", { to: id });
  setTimeout(() => {
    enterLevel(id);
    saveGame();
    travel.busy = false;
    emit("travel:arrived", { id, name: label(id) });
  }, FADE_MS);
}

// Each frame (main.js): has she stepped through a door?
export function updateTravel(dt) {
  if (travel.grace > 0) { travel.grace -= dt; return; }
  if (travel.busy) return;
  const door = portalAt(player.pos);
  if (door) travelTo(door.to);
}

// Saving: which level she's in and which portals are open. Registered
// before the player, so the level is there before she's put back in it.
export function saveTravel() {
  return { level: world.id, unlocked: [...travel.unlocked] };
}
export function loadTravel({ level = "desert", unlocked }) { // (saves from before travel have no level: the homeland)
  for (const id of unlocked ?? []) if (LEVELS[id]?.portal) travel.unlocked.add(id);
  if (LEVELS[level] && level !== world.id) enterLevel(level);
}
