// =====================================================================
// The map: a small see-through round map in the top-right corner.
// North-up (up = -z, "ahead" down the valley); she's the arrow in the
// middle, turning as she looks round. Read-only: it shows the world,
// never changes it.
//
// Each level kind says how it should look (world.map, set by world.js):
//   range      units from her to the map's edge
//   relief     shade hills (from heightAt) or not
//   colorAt()  the colour of the ground at a spot, and how opaque (0 = nothing there)
//   ring       optional { x, z, r }: a round edge to draw crisply on top
// or, for open (endless) levels, where there's nothing to draw:
//   fill       one flat colour (no ground image at all)
//   grid       lines this many units apart, fixed to the world, so they
//              drift past as she moves
//   home       { x, z }: where she came in; a marker, pinned to the rim
//              pointing the way when it's off the map
// On top go the hub's doors (world.portals) and awake enemies; enemies
// a little past the edge show as pips on the rim, the way they are.
//
// The ground image is sampled from the world, which is too slow to do
// in one frame, so it's built a few rows at a time (BUILD_MS a frame)
// over an area a bit bigger than the map shows, and rebuilt round her
// when she's moved far enough from where the last one was centred.
// =====================================================================
import * as THREE from "three";
import { look } from "../core/input.js";
import { on } from "../core/events.js";
import { world } from "../world/world.js";
import { enemies } from "../actors/enemies.js";
import { player } from "../player/movement.js";

const N = 128;            // samples across the ground image
const COVER = 1.5;        // the image covers this × the map's width, so it needn't be rebuilt often
const BUILD_MS = 1.5;     // time per frame spent sampling the world
const SUN = [-0.6, -0.8]; // relief: light from the top-left (x, z), as maps usually are

const wrap = document.getElementById("map-wrap");
const canvas = document.getElementById("map");
const label = document.getElementById("map-label");
const g = canvas.getContext("2d");

// A ground image, finished or being built: centred on (cx, cz), `span` units across.
function newImage(cx, cz, span) {
  const c = document.createElement("canvas");
  c.width = c.height = N;
  return { cx, cz, span, canvas: c, data: new ImageData(N, N), heights: new Float32Array(N * N), row: 0, phase: 0, level: world.id };
}
let shown = null;    // the finished image being drawn
let building = null; // the next one, part-built

const col = new THREE.Color();
// Build some more of `img`; true when it's done. Phase 0 samples heights
// (all of them first: the shading needs each spot's neighbours), phase 1 colours.
function buildSome(img, until) {
  const { map } = world, step = img.span / N;
  const x0 = img.cx - img.span / 2 + step / 2, z0 = img.cz - img.span / 2 + step / 2;
  while (performance.now() < until) {
    const r = img.row;
    if (img.phase === 0) {
      if (map.relief) for (let i = 0; i < N; i++) img.heights[r * N + i] = world.heightAt(x0 + i * step, z0 + r * step);
    } else {
      const H = img.heights, d = img.data.data;
      for (let i = 0; i < N; i++) {
        const k = r * N + i, x = x0 + i * step, z = z0 + r * step;
        let flat = 1, shade = 1;
        if (map.relief) {
          // Slope from the neighbours: how flat (for the ground colours) and how lit.
          const gx = (H[r * N + Math.min(N - 1, i + 1)] - H[r * N + Math.max(0, i - 1)]) / (2 * step);
          const gz = (H[Math.min(N - 1, r + 1) * N + i] - H[Math.max(0, r - 1) * N + i]) / (2 * step);
          flat = 1 / Math.sqrt(1 + gx * gx + gz * gz);
          shade = Math.max(0.45, Math.min(1.35, 1 + (gx * SUN[0] + gz * SUN[1]) * 1.6));
        }
        const a = map.colorAt(x, z, H[k], flat, col);
        d[k * 4] = Math.min(255, col.r * shade * 255);
        d[k * 4 + 1] = Math.min(255, col.g * shade * 255);
        d[k * 4 + 2] = Math.min(255, col.b * shade * 255);
        d[k * 4 + 3] = a * 255;
      }
    }
    if (++img.row === N) {
      img.row = 0;
      if (++img.phase === 2) {
        // ImageData is in sRGB bytes; THREE.Color is linear: convert once here.
        img.canvas.getContext("2d").putImageData(toSRGB(img.data), 0, 0);
        return true;
      }
    }
  }
  return false;
}
const toSRGB = (img) => {
  const d = img.data;
  for (let k = 0; k < d.length; k += 4) for (let c = 0; c < 3; c++) {
    const v = d[k + c] / 255;
    d[k + c] = 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  }
  return img;
};

let size = 0, dpr = 1;
function fitCanvas() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  size = canvas.clientWidth;
  canvas.width = canvas.height = Math.round(size * dpr);
}

export function initMap() {
  fitCanvas();
  addEventListener("resize", fitCanvas);
  // A new level: drop the old image straight away.
  on("level:loaded", () => { shown = null; building = null; });
}

// Each frame (main.js), after the world's been updated.
export function updateMap() {
  if (!world.map || wrap.style.display === "none") return;
  const { range, fill, grid, home } = world.map, p = player.pos, span = range * 2 * COVER;

  // Keep a ground image centred near her (unless it's all one colour).
  const stale = !fill && (!shown || Math.hypot(p.x - shown.cx, p.z - shown.cz) > range * (COVER - 1) * 0.8);
  if (stale && !building) building = newImage(Math.round(p.x), Math.round(p.z), span);
  if (building && buildSome(building, performance.now() + BUILD_MS)) { shown = building; building = null; }

  // ---- Draw: everything in map pixels, her at the centre. ----
  const S = size * dpr, ppu = S / (range * 2), half = S / 2;
  const toX = (x) => half + (x - p.x) * ppu, toY = (z) => half + (z - p.z) * ppu;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, S, S);
  g.save();
  g.beginPath(); g.arc(half, half, half - dpr, 0, Math.PI * 2); g.clip();
  g.fillStyle = "rgba(12, 10, 16, 0.28)";
  g.fillRect(0, 0, S, S);
  if (fill) {
    g.fillStyle = "#" + fill.getHexString(THREE.SRGBColorSpace);
    g.globalAlpha = 0.5;
    g.fillRect(0, 0, S, S);
    g.globalAlpha = 1;
  } else if (shown) {
    g.globalAlpha = 0.78;
    g.imageSmoothingEnabled = true;
    const w = shown.span * ppu;
    g.drawImage(shown.canvas, toX(shown.cx) - w / 2, toY(shown.cz) - w / 2, w, w);
    g.globalAlpha = 1;
  }
  // A round level's edge, crisp.
  const { ring } = world.map;
  if (ring) {
    g.strokeStyle = "rgba(255, 255, 255, 0.45)"; g.lineWidth = 1.2 * dpr;
    g.beginPath(); g.arc(toX(ring.x), toY(ring.z), ring.r * ppu, 0, Math.PI * 2); g.stroke();
  }
  // A grid fixed to the world: on open water it's what shows her moving.
  if (grid) {
    g.strokeStyle = "rgba(255, 255, 255, 0.13)"; g.lineWidth = dpr;
    g.beginPath();
    for (let x = Math.ceil((p.x - range) / grid) * grid; x <= p.x + range; x += grid) { g.moveTo(toX(x), 0); g.lineTo(toX(x), S); }
    for (let z = Math.ceil((p.z - range) / grid) * grid; z <= p.z + range; z += grid) { g.moveTo(0, toY(z)); g.lineTo(S, toY(z)); }
    g.stroke();
  }
  // The hub's doors, in their colours.
  for (const d of world.portals) {
    g.save();
    g.translate(toX(d.x), toY(d.z));
    g.rotate(Math.atan2(d.nx, -d.nz));
    g.fillStyle = "#" + new THREE.Color(d.color).getHexString();
    g.fillRect(-d.halfWidth * ppu - 2 * dpr, -2 * dpr, (d.halfWidth * 2 * ppu) + 4 * dpr, 4 * dpr);
    g.restore();
  }
  // Awake enemies: dots, or pips on the rim for ones just past it.
  const rim = half - 4 * dpr;
  for (const e of enemies) {
    if (!e.awake) continue;
    const dx = (e.pos.x - p.x) * ppu, dy = (e.pos.z - p.z) * ppu, d = Math.hypot(dx, dy);
    if (d > rim * 1.75) continue;
    const out = d > rim, k = out ? rim / d : 1;
    g.fillStyle = out ? "rgba(255, 96, 96, 0.55)" : "rgba(255, 96, 96, 0.9)";
    g.beginPath(); g.arc(half + dx * k, half + dy * k, (out ? 1.6 : 2.2) * dpr, 0, Math.PI * 2); g.fill();
  }
  // Where she came in: a diamond, or pinned to the rim pointing the way.
  if (home) {
    const dx = (home.x - p.x) * ppu, dy = (home.z - p.z) * ppu, d = Math.hypot(dx, dy);
    const k = d > rim ? rim / d : 1;
    g.save();
    g.translate(half + dx * k, half + dy * k);
    g.rotate(Math.PI / 4);
    g.fillStyle = "rgba(255, 236, 190, 0.9)"; g.strokeStyle = "rgba(0, 0, 0, 0.5)"; g.lineWidth = dpr;
    const r = 3 * dpr;
    g.fillRect(-r, -r, r * 2, r * 2); g.strokeRect(-r, -r, r * 2, r * 2);
    g.restore();
  }
  // Her: a faint view wedge and an arrow, turned the way she's looking.
  g.translate(half, half);
  g.rotate(-look.yaw);
  const view = g.createRadialGradient(0, 0, 0, 0, 0, 38 * dpr);
  view.addColorStop(0, "rgba(255, 255, 255, 0.28)");
  view.addColorStop(1, "rgba(255, 255, 255, 0)");
  g.fillStyle = view;
  g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 38 * dpr, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.closePath(); g.fill();
  g.fillStyle = "#fff";
  g.strokeStyle = "rgba(0, 0, 0, 0.55)"; g.lineWidth = 1.2 * dpr;
  g.beginPath(); g.moveTo(0, -7 * dpr); g.lineTo(5 * dpr, 6 * dpr); g.lineTo(0, 3 * dpr); g.lineTo(-5 * dpr, 6 * dpr); g.closePath();
  g.fill(); g.stroke();
  g.restore();
  // North marker on the rim.
  g.fillStyle = "rgba(255, 255, 255, 0.75)";
  g.font = `600 ${9 * dpr}px system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "top";
  g.fillText("N", half, 4 * dpr);

  const name = world.level.portal?.name ?? world.level.name;
  const where = world.level.kind === "path" ? `${world.zone?.name ?? ""} · ${Math.max(0, Math.round(-p.z))} m`
    : home ? `${name} · ${distance(Math.hypot(p.x - home.x, p.z - home.z))} out`
    : name;
  if (label.textContent !== where) label.textContent = where;
}

// 140 → "140 m", 2345 → "2.3 km" (a coarse step, so the label doesn't flicker).
const distance = (d) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
