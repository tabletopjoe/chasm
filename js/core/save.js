// =====================================================================
// Saving the game, remembered between visits in localStorage.
//
// This module knows nothing about what's saved. Each system that has
// something to keep registers a "saver" under its own name:
//
//   registerSaver("player", { save: () => ({ … }), load: (data) => { … } })
//
// Optional `missing`: data to load when a save has nothing for this saver
// (it was made before the saver existed).
//
// saveGame() asks every saver for its data and stores it all as one
// record; loadGame() hands each saver back its part. A saver's data must
// be plain JSON (numbers, strings, arrays, objects). Story flags, quests
// and so on will register here too.
//
// The game also saves itself (autosave) every AUTOSAVE_SECONDS and when
// the page is hidden or closed — see startAutosave().
// =====================================================================
import { emit } from "./events.js";

const SAVE_KEY = "chasmRun.save";
const VERSION = 1;            // bump if the shape of saved data changes incompatibly
const AUTOSAVE_SECONDS = 5;

const savers = new Map(); // name → { save, load }
export function registerSaver(name, saver) { savers.set(name, saver); }

// The stored record, or null if there's none (or it's unreadable / old).
export function readSave() {
  try {
    const rec = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
    return rec && rec.version === VERSION ? rec : null;
  } catch { return null; }
}

export function saveGame() {
  const data = {};
  for (const [name, s] of savers) data[name] = s.save();
  const rec = { version: VERSION, savedAt: Date.now(), data };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(rec)); } catch { return null; }
  emit("game:saved", { savedAt: rec.savedAt });
  return rec;
}

// Restore every saver that has data in the save. Returns false if there's
// no save to load.
export function loadGame(rec = readSave()) {
  if (!rec) return false;
  for (const [name, s] of savers) {
    const data = rec.data[name] ?? s.missing; // `missing`: what to load from a save made before this saver existed
    if (data !== undefined) s.load(data);
  }
  emit("game:loaded", { savedAt: rec.savedAt });
  return true;
}

export function clearSave() { localStorage.removeItem(SAVE_KEY); }

// Save every few seconds of play, and whenever the page is hidden or
// closed (so a reload or closed tab picks up where she was).
export function startAutosave() {
  setInterval(() => { if (!document.hidden) saveGame(); }, AUTOSAVE_SECONDS * 1000);
  addEventListener("pagehide", saveGame);
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveGame(); });
}
