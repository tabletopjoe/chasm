// =====================================================================
// The dev panel (4): opened by the tile in the bottom-right corner or
// the ` key. It slides in from the right and has tabs:
//   Controls  every tool declared in dev/tools.js, grouped, with a filter
//             box and "changed only", and Reset all
//   Enemies   the enemy glossary: every type in data/actors.js, with a
//             live model to turn round and look at (drag), a new random
//             sample, walking on the spot, and spawning one in the world
//
// To add a tab: a button in #dev-tabs (data-tab="name") and a
// <div class="dev-tab" data-tab="name"> in index.html; fill it in here.
//
// The glossary model is its own little scene (lights, a floor disc), drawn
// inside the #dev-specimen box after the game's frame, like the character
// preview. It only exists while the Enemies tab is showing.
// =====================================================================
import * as THREE from "three";
import { renderer } from "../core/engine.js";
import { on } from "../core/events.js";
import { dev, devControls, setDev, resetDev, isChanged } from "../core/dev.js";
import { enemies, enemyTypes, buildSpecimen } from "../actors/enemies.js";
import { spawnInFront } from "../dev/tools.js";
import { ui } from "./panels.js";

const DEV_PANEL = 4;
const panel = document.getElementById("panel-4");
const tabButtons = [...panel.querySelectorAll("#dev-tabs button")];
const tabs = [...panel.querySelectorAll(".dev-tab")];
let tab = localStorage.getItem("chasmRun.devTab") || "controls";

function showTab(name) {
  tab = name;
  localStorage.setItem("chasmRun.devTab", name);
  tabButtons.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  tabs.forEach((t) => { t.hidden = t.dataset.tab !== name; });
  if (name === "enemies" && ui.panel === DEV_PANEL) fillGlossary();
}

export function initDevPanel() {
  tabButtons.forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  initControlsTab();
  initGlossaryTab();
  on("panel:changed", ({ panel: n }) => {
    if (n === DEV_PANEL) showTab(tab);
    else dropSpecimen(); // not showing: free the model
  });
  showTab(tab);
}

// ---------------------------------------------------------------------
// Controls tab
// ---------------------------------------------------------------------
const rows = new Map(); // control id → { row, sync() }

function makeRow(c) {
  const row = document.createElement("div");
  row.className = "dev-row";
  row.dataset.search = `${c.group} ${c.label} ${c.hint ?? ""}`.toLowerCase();
  if (c.hint) row.title = c.hint;
  let sync = () => {};
  if (c.type === "button") {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = c.label;
    b.addEventListener("click", () => c.run());
    row.append(b);
    row.classList.add("action");
  } else {
    const label = document.createElement("label");
    label.textContent = c.label;
    const id = "dev-" + c.id;
    label.htmlFor = id;
    let input;
    if (c.type === "toggle") {
      input = Object.assign(document.createElement("input"), { type: "checkbox", id });
      input.addEventListener("input", () => setDev(c.id, input.checked));
      sync = () => { input.checked = dev[c.id]; };
      row.append(label, input);
    } else if (c.type === "slider") {
      input = Object.assign(document.createElement("input"), { type: "range", id, min: c.min, max: c.max, step: c.step });
      const out = document.createElement("output");
      input.addEventListener("input", () => setDev(c.id, Number(input.value)));
      input.addEventListener("dblclick", () => setDev(c.id, c.value)); // double-click: back to default
      sync = () => { input.value = dev[c.id]; out.textContent = `${+dev[c.id].toFixed(2)}${c.unit ?? ""}`; };
      const wrap = document.createElement("span");
      wrap.append(input, out);
      row.append(label, wrap);
    } else if (c.type === "select") {
      input = Object.assign(document.createElement("select"), { id });
      for (const [value, text] of c.options) input.append(new Option(text, value));
      input.addEventListener("input", () => setDev(c.id, input.value));
      sync = () => { input.value = dev[c.id]; };
      row.append(label, input);
    }
    const s0 = sync;
    sync = () => { s0(); row.classList.toggle("changed", isChanged(c)); };
  }
  sync();
  return { row, sync };
}

function initControlsTab() {
  const list = document.getElementById("dev-controls");
  const filter = document.getElementById("dev-filter"), changedOnly = document.getElementById("dev-changed-only");
  const groups = new Map();
  for (const c of devControls) {
    if (!groups.has(c.group)) {
      const sec = document.createElement("section");
      sec.innerHTML = `<h3></h3>`;
      sec.querySelector("h3").textContent = c.group;
      groups.set(c.group, sec);
      list.append(sec);
    }
    const r = makeRow(c);
    rows.set(c.id, r);
    groups.get(c.group).append(r.row);
  }
  const applyFilter = () => {
    const q = filter.value.trim().toLowerCase();
    for (const [id, { row }] of rows) {
      const c = devControls.find((d) => d.id === id);
      row.hidden = (q && !row.dataset.search.includes(q)) || (changedOnly.checked && !isChanged(c));
    }
    for (const sec of groups.values()) sec.hidden = ![...sec.querySelectorAll(".dev-row")].some((r) => !r.hidden);
  };
  filter.addEventListener("input", applyFilter);
  changedOnly.addEventListener("input", applyFilter);
  document.getElementById("dev-reset").addEventListener("click", resetDev);
  on("dev:changed", ({ id }) => { rows.get(id)?.sync(); if (changedOnly.checked) applyFilter(); });
}

// ---------------------------------------------------------------------
// Enemies tab: the glossary
// ---------------------------------------------------------------------
const box = document.getElementById("dev-specimen");
const glossary = document.getElementById("dev-glossary");
const specInfo = document.getElementById("dev-specimen-info");
const walkBox = document.getElementById("dev-walk");
let selected = null;           // type id
let expanded = null;           // the type whose glossary card is open (null: all closed)
let seed = 1;
let spec = null;               // { group, step, measure, … } from buildSpecimen
let framing = null;            // its size when built: { radius, midY } (fixed, so the view doesn't pump as it walks)
let view = null;               // the glossary's own scene, camera and lights (made on first use)
let angle = 0.6, tilt = 0.25, drag = null, idle = 99;

function makeView() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15121a);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2c24, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.2);
  sun.position.set(-4, 8, 6);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2c2630, roughness: 1 }));
  scene.add(floor);
  const rings = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.RingGeometry(0.98, 1, 48).rotateX(-Math.PI / 2)), new THREE.LineBasicMaterial({ color: 0x5a5060 }));
  rings.position.y = 0.01;
  scene.add(rings);
  return { scene, camera: new THREE.PerspectiveCamera(32, 1, 0.05, 500), floor, rings };
}

function dropSpecimen() { spec?.dispose(); spec = null; }

function select(id, newSeed = seed) {
  selected = id; seed = newSeed;
  view ??= makeView();
  dropSpecimen();
  spec = buildSpecimen(id, seed);
  view.scene.add(spec.group);
  framing = spec.measure();
  const r = Math.max(4, framing.radius * 2.2);
  view.floor.scale.setScalar(r); view.rings.scale.setScalar(r);
  for (const card of glossary.children) { card.classList.toggle("on", card.dataset.id === id); card.classList.toggle("open", card.dataset.id === expanded); }
  const t = enemyTypes().find((d) => d.id === id);
  specInfo.textContent = `${t.name} · sample ${seed} · ${(spec.enemy.s ?? spec.enemy.stack?.[0]?.s ?? 1).toFixed(2)} size`;
}

function fillGlossary() {
  const alive = {};
  for (const e of enemies) alive[e.type] = (alive[e.type] ?? 0) + 1;
  const fmt = (v) => (Array.isArray(v) ? (v.length === 2 && v.every((x) => typeof x === "number") ? `${v[0]}–${v[1]}` : `${v.length} options`)
    : v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${fmt(x)}`).join(" · ") // e.g. attack: notice 150 · damage 12 · …
    : String(v));
  const STANDARD = new Set(["id", "name", "body", "size", "speed", "wander"]);
  // One row per type, by name; click a row to show it (in the window
  // above) and open its card of details, click again to close the card.
  glossary.replaceChildren(...enemyTypes().map((t) => {
    const card = document.createElement("div");
    card.className = "dev-card"; card.dataset.id = t.id;
    const extras = Object.entries(t).filter(([k]) => !STANDARD.has(k)).map(([k, v]) => `<dt>${k}</dt><dd>${fmt(v)}</dd>`).join("");
    card.innerHTML = `<button type="button" class="dev-row-name"><b></b></button>
      <div class="dev-card-body"><span class="tag"></span><span class="count"></span>
      <dl><dt>size</dt><dd>${fmt(t.size)}</dd><dt>speed</dt><dd>${fmt(t.speed)}</dd><dt>wander</dt><dd>${t.wander}</dd>${extras}</dl></div>`;
    card.querySelector("b").textContent = t.name;
    card.querySelector(".tag").textContent = `${t.id} · ${t.body}`;
    card.querySelector(".count").textContent = alive[t.id] ? `${alive[t.id]} in this level` : "";
    card.querySelector("button").addEventListener("click", () => {
      expanded = expanded === t.id ? null : t.id;
      select(t.id, t.id === selected ? seed : 1);
    });
    return card;
  }));
  select(selected ?? enemyTypes()[0].id);
}

function initGlossaryTab() {
  document.getElementById("dev-resample").addEventListener("click", () => selected && select(selected, seed + 1));
  document.getElementById("dev-spawn-type").addEventListener("click", () => selected && spawnInFront(selected));
  box.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    drag = { x: ev.clientX, y: ev.clientY };
    try { box.setPointerCapture(ev.pointerId); } catch {}
    ev.preventDefault();
  });
  box.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    angle -= (ev.clientX - drag.x) * 0.012;
    tilt = Math.max(-0.1, Math.min(1.2, tilt + (ev.clientY - drag.y) * 0.008));
    drag = { x: ev.clientX, y: ev.clientY };
    idle = 0;
  });
  const end = () => { drag = null; };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
}

// Each frame (main.js), after the game's own render.
export function renderDevPanel(dt) {
  if (ui.panel !== DEV_PANEL || tab !== "enemies" || !spec) return;
  const r = box.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  idle += dt;
  if (!drag && idle > 2) angle += dt * 0.35;   // a slow turn when left alone
  spec.step(dt, walkBox.checked);
  const { radius, midY } = framing;
  const cam = view.camera, dist = Math.max(2.5, radius) / Math.sin((cam.fov * Math.PI) / 360) * 1.15;
  cam.aspect = r.width / r.height;
  cam.updateProjectionMatrix();
  cam.position.set(Math.sin(angle) * Math.cos(tilt) * dist, midY + Math.sin(tilt) * dist, Math.cos(angle) * Math.cos(tilt) * dist);
  cam.lookAt(0, midY, 0);
  const y = window.innerHeight - r.bottom;     // WebGL measures from the bottom
  renderer.setScissorTest(true);
  renderer.setScissor(r.left, y, r.width, r.height);
  renderer.setViewport(r.left, y, r.width, r.height);
  renderer.render(view.scene, cam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
}
