// =====================================================================
// Dev mode: switches, sliders and buttons for building and testing the
// game, shown in the dev panel (the tile in the bottom-right, key `).
//
// Any module can read a dev value as `dev.someId` (it's in core, so every
// layer may import it). The controls themselves are declared in one
// place, dev/tools.js, with devControl(); the panel (ui/devpanel.js)
// draws whatever is declared, grouped and filterable.
//
// Switches and sliders are remembered between visits (localStorage), so
// a test setup survives a reload; "Reset all" puts them back.
// =====================================================================
import { emit } from "./events.js";

const DEV_KEY = "chasmRun.dev";

export const dev = {};          // current values, by control id
export const devControls = [];  // declared controls, in order

let saved = {};
try { saved = JSON.parse(localStorage.getItem(DEV_KEY) || "{}"); } catch {}
const persist = () => {
  const out = {};
  for (const c of devControls) if (c.type !== "button" && dev[c.id] !== c.value) out[c.id] = dev[c.id];
  localStorage.setItem(DEV_KEY, JSON.stringify(out));
};

// Declare a control:
//   { id, label, group, hint?, type, value, onChange?(v) }
//   type "toggle"  value true/false
//        "slider"  value, min, max, step, unit?
//        "select"  value, options: [[value, label], …]
//        "button"  run() (no value)
// `value` is the default; a remembered value replaces it.
export function devControl(def) {
  devControls.push(def);
  if (def.type === "button") return;
  dev[def.id] = def.id in saved ? saved[def.id] : def.value;
  def.onChange?.(dev[def.id]);
}

export function setDev(id, value) {
  const c = devControls.find((d) => d.id === id);
  if (!c || dev[id] === value) return;
  dev[id] = value;
  c.onChange?.(value);
  persist();
  emit("dev:changed", { id, value });
}

export const isChanged = (c) => c.type !== "button" && dev[c.id] !== c.value;
export function resetDev() { for (const c of devControls) if (isChanged(c)) setDev(c.id, c.value); }
