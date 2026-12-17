// =====================================================================
// Menu panels and the "Click to play" overlay. Icons top-left toggle
// side panels (M = 1 menu & settings, C = 2 character, P = 3 portals);
// the tile bottom-right opens the dev panel (` = 4, ui/devpanel.js) from the right. Opening one frees
// the mouse (so you can click in it) and keeps keys away from the game;
// the world keeps running. Clicking the world closes it and resumes.
//
// To add panel N: add a tile button (data-panel="N") and an
// <aside class="panel" id="panel-N"> to index.html, and a key in PANEL_KEYS.
// =====================================================================
import { renderer } from "../core/engine.js";
import { keys, input, look, onKeyDown, isLocked, requestLock } from "../core/input.js";
import { settings, saveSettings } from "../core/settings.js";
import { on, emit } from "../core/events.js";
import { saveGame, loadGame, readSave } from "../core/save.js";
import { player, spawnPlayer } from "../player/movement.js";
import { LEVELS } from "../data/levels.js";
import { destinations, travelTo } from "../game/travel.js";

const PANEL_KEYS = { KeyM: 1, KeyC: 2, KeyP: 3, Backquote: 4 };
export const ui = { panel: 0 }; // which side panel is open (0 = none)

const panels = Object.fromEntries([...document.querySelectorAll(".panel")].map((el) => [Number(el.id.replace("panel-", "")), el]));
const iconButtons = [...document.querySelectorAll(".tiles button[data-panel]")];
const overlay = document.getElementById("overlay");
const crosshair = document.getElementById("crosshair");

// "Click to play" shows only when the mouse is free AND no panel is open.
function refreshOverlay() {
  overlay.classList.toggle("hidden", isLocked() || ui.panel !== 0);
  crosshair.style.display = ui.panel ? "none" : "";
}

export function togglePanel(n) {
  ui.panel = n === ui.panel || !panels[n] ? 0 : n; // same number again = close
  input.enabled = ui.panel === 0;
  for (const [k, el] of Object.entries(panels)) el.classList.toggle("open", Number(k) === ui.panel);
  iconButtons.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.panel) === ui.panel)));
  if (ui.panel) {
    keys.clear();                                     // let go of any held movement keys
    if (document.pointerLockElement) document.exitPointerLock();
  }
  emit("panel:changed", { panel: ui.panel });
  refreshOverlay();
}

// ---- Panel 1: settings controls, two-way bound to `settings`. ----
function applySettings() {
  document.getElementById("hud").style.display = settings.showHud ? "" : "none";
  document.getElementById("map-wrap").style.display = settings.showHud ? "" : "none";
  document.getElementById("fov-out").textContent = settings.fov + "°";
  document.getElementById("sens-out").textContent = settings.sensitivity.toFixed(1) + "×";
}
function bindSetting(id, key, prop, parse) {
  const el = document.getElementById(id);
  el[prop] = settings[key];
  el.addEventListener("input", () => { settings[key] = parse(el[prop]); saveSettings(); applySettings(); });
}

export function initPanels() {
  overlay.addEventListener("click", () => requestLock());
  // Clicking the world (with the mouse free) closes any panel and resumes.
  renderer.domElement.addEventListener("click", () => {
    if (isLocked()) return;
    if (ui.panel) togglePanel(0);
    requestLock();
  });
  document.addEventListener("pointerlockchange", refreshOverlay);
  iconButtons.forEach((b) => b.addEventListener("click", () => togglePanel(Number(b.dataset.panel))));
  document.getElementById("resume").addEventListener("click", () => {
    togglePanel(0);
    requestLock();
  });

  // Runs before the game's key handlers: panel keys toggle panels, and
  // while a panel is open the game ignores keys (Esc closes the panel).
  onKeyDown((ev) => {
    if (ev.target?.matches?.("input[type=search], input[type=text], textarea")) { // typing in a box (the dev filter): keys are letters
      if (ev.code === "Escape") ev.target.blur();
      return true;
    }
    const plain = !ev.repeat && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
    const panelKey = PANEL_KEYS[ev.code];
    if (panelKey && plain) { togglePanel(panelKey); return true; }
    if (ui.panel) { if (ev.code === "Escape") togglePanel(0); return true; }
    return false;
  });

  bindSetting("set-sens", "sensitivity", "value", Number);
  bindSetting("set-invert", "invertY", "checked", Boolean);
  bindSetting("set-fov", "fov", "value", Number);
  bindSetting("set-hud", "showHud", "checked", Boolean);
  applySettings();
  initSaveButtons();
  initPortals();
}

// ---- Panel 3: portals. Rebuilt each time it opens (areas unlock, she moves). ----
function initPortals() {
  const list = document.getElementById("portal-list");
  const hex = (c) => "#" + c.toString(16).padStart(6, "0");
  const fill = () => {
    list.replaceChildren(...destinations().map((d) => {
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = `<i class="dot"></i><span><b></b><small></small></span>`;
      b.querySelector(".dot").style.color = d.color != null ? hex(d.color) : "#d8d8de";
      b.querySelector("b").textContent = d.name;
      if (d.here) b.querySelector("b").insertAdjacentHTML("beforeend", `<span class="here">here</span>`);
      b.querySelector("small").textContent = d.description;
      b.addEventListener("click", () => { togglePanel(0); travelTo(d.id); requestLock(); });
      return b;
    }));
  };
  on("panel:changed", ({ panel }) => { if (panel === 3) fill(); });

  // The fade while the level swaps, then the new place's name.
  const fade = document.getElementById("fade"), name = document.getElementById("place-name");
  let nameTimer = 0;
  on("travel:leaving", () => fade.classList.add("on"));
  on("travel:arrived", (e) => {
    fade.classList.remove("on");
    name.textContent = e.name;
    name.classList.add("show");
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => name.classList.remove("show"), 1800);
  });
}

// ---- Panel 1: save / load. ----
function initSaveButtons() {
  const status = document.getElementById("save-status");
  const showStatus = () => {
    const rec = readSave();
    if (!rec) { status.textContent = "Nothing saved yet."; return; }
    const L = LEVELS[rec.data.travel?.level ?? "desert"];
    const where = L?.kind === "path" ? `${Math.round(-(rec.data.player?.z ?? 0))}m along` : `in ${L?.name ?? "?"}`;
    status.textContent = `Last saved ${new Date(rec.savedAt).toLocaleTimeString()}, ${where}.`;
  };
  on("game:saved", showStatus);
  on("game:loaded", showStatus);
  document.getElementById("save-now").addEventListener("click", () => saveGame());
  document.getElementById("load-save").addEventListener("click", () => loadGame());
  // Back to the level's start, facing down the valley (and save that).
  document.getElementById("to-start").addEventListener("click", () => {
    spawnPlayer();
    look.yaw = 0; look.pitch = 0.05;
    emit("player:moved", { pos: player.pos });
    saveGame();
  });
  showStatus();
}
