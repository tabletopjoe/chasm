// =====================================================================
// A tiny event bus: one part of the game announces that something
// happened, any other part can react, and neither has to import the
// other. This is how story, quests, sound and UI will hook into play
// without gameplay code knowing they exist.
//
//   on("rock:destroyed", (e) => …)   listen (returns a function that stops listening)
//   emit("rock:destroyed", { … })    announce
//
// Event names are "topic:what". Events in use so far:
//   level:loaded   { id, level }   a level finished building
//   game:saved     { savedAt }     the game was saved (core/save.js)
//   game:loaded    { savedAt }     a save was loaded: everything has been put back
//   player:moved   { pos }         she was put somewhere new (not by walking/flying), e.g. back to the start
//   zone:entered   { zone, from }  she crossed into another zone of a path level (zone data from data/levels.js)
//   panel:changed  { panel }       a side panel opened (1, 2 …) or all closed (0)
//   travel:leaving { to }          she's about to change level (the screen fades out; game/travel.js)
//   travel:arrived { id, name }    she's in the new level (fade back in)
//   portal:unlocked { id }         an area's portal opened: it's in the portal menu and has a hub door
//   player:hit     { damage, from, by }  an enemy touched her (actors/enemies.js); main.js knocks her back and hurts her
//   player:down    {}             she ran out of health: knocked out, back at the level's start
// =====================================================================
const listeners = new Map(); // name → Set of handlers

export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

export function emit(name, data) {
  const set = listeners.get(name);
  if (set) for (const fn of [...set]) fn(data);
}
