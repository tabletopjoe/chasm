// =====================================================================
// Slash lines: an exaggerated crescent swept out by the swing, reaching
// well past the real blade — from halfway up the blade out to
// SLASH_REACH blade-lengths beyond the tip. Each slice of it, once cut,
// keeps drifting outward (SLASH_DRIFT) as it fades over SLASH_LIFE
// seconds: the start of the energy waves to come. Each slice has rows of
// vertices across the crescent, at fractions `rows` of the way from the
// inner edge to the outer one, glowing `glow` bright: dim inside, a
// bright band near the outer edge, a soft rim. Additive, so fading to
// black = invisible.
//
// Energy slashes: the wave reaches ENERGY_WAVE_REACH times as far from
// her hand as a plain slash line, rushes outward faster, lingers longer,
// and burns whiter (the beam's colours). It's thicker too: the bright
// band spans much more of the crescent, and a second ribbon crosses it
// along that band (ENERGY_THICK wide, swelling as it travels), so it has
// body even seen edge-on. Like the beam, its bright band is layered: a
// white-hot core edged on both sides by a thin seam of Black Hole Purple,
// inside the pink glow — across the crescent (rows) and across the
// crossing ribbon alike. (`rgb` may give one colour per row.)
//
// Charged slashes (an orb poured into the sword): an energy slash scaled
// by the trail's `charge` (0..1) — at full charge CHARGED gives the extra
// reach, thickness and brightness. (The crescent it throws is wave.js.)
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { CHAR_SCALE } from "../player/config.js";
import { sword, bladeAt, BLADE_GROWTH } from "./sword.js";
import { BLACK_HOLE_PURPLE } from "./palette.js";

export const SLASH_REACH = 1.0;
const SLASH_LIFE = 0.3, SLASH_DRIFT = 1.6 * CHAR_SCALE; // drift in world units / s
export const TRAIL_N = 28;
// (Six rows: the same glow curve as the original four-row look, just
// sampled finer, so plain and energy slashes can share a ribbon.)
const PLAIN_LOOK = { rgb: [1.0, 0.42, 0.58], rows: [0, 0.4, 0.8, 0.84, 0.88, 1], glow: [0.12, 0.485, 0.85, 0.925, 1.0, 0.3] };
// (Its reach is in blade lengths: divided by BLADE_GROWTH so the wave
// goes as far as it did before the blade got longer.)
export const ENERGY_WAVE_REACH = 4 / BLADE_GROWTH;
const ENERGY_DRIFT = 3, ENERGY_LIFE = 0.45;
export const ENERGY_THICK = 0.48 * CHAR_SCALE, ENERGY_SWELL = 2.5; // world units; grows to (1 + SWELL)× by the end
const CHARGED = { reach: 0.75, drift: 1, life: 0.6, thick: 2, glow: 0.35 }; // extra, as fractions, at full charge
const more = (charge, k) => 1 + CHARGED[k] * charge;
const E_PINK = [1.0, 0.68, 0.8], E_CORE = [1.0, 0.94, 0.97], E_PURPLE = new THREE.Color(BLACK_HOLE_PURPLE).toArray();
export const ENERGY_LOOK = {
  rows: [0, 0.36, 0.6, 0.76, 0.9, 1],                       // inner edge … outer edge: a wide, thick bright band
  rgb: [E_PINK, E_PINK, E_PURPLE, E_CORE, E_PURPLE, E_PINK],
  glow: [0.35, 1.25, 1.4, 1.8, 1.4, 0.8],
  band: 0.76,                                               // the core row: where the crossing ribbon runs
};
// The crossing ribbon, edge to edge (fractions of its half-width): fades
// out at both edges, purple, white core in the middle.
export const CROSS_ROWS = [-1, -0.42, 0, 0.42, 1];
export const CROSS_RGB = [E_PURPLE, E_PURPLE, E_CORE, E_PURPLE, E_PURPLE], CROSS_GLOW = [0, 1.3, 1.6, 1.3, 0];
const trailMat = new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
  depthWrite: false, side: THREE.DoubleSide,
});
// A ribbon: `slices` × `rows` vertices, joined into quads.
// (wave.js draws its flying crescents with these too.)
export function makeRibbon(rows, slices = TRAIL_N) {
  const pos = new Float32Array(slices * rows * 3), col = new Float32Array(slices * rows * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const idx = [];
  for (let i = 0; i < slices - 1; i++) {
    for (let r = 0; r < rows - 1; r++) {
      const a = i * rows + r, b = a + 1, c = a + rows, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, trailMat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  return { pos, col, geo, mesh, rows };
}
// A trail: the crescent ribbon, plus the crossing ribbon energy waves use.
// samples: [{ pts: [row positions], band, normal, out, age }] in world space, oldest first.
const makeTrail = () => ({ main: makeRibbon(ENERGY_LOOK.rows.length), cross: makeRibbon(CROSS_ROWS.length), samples: [], energy: false, charge: 0, slashId: -1 });
export const trails = [makeTrail(), makeTrail()];
let activeTrail = 0;
export const currentTrail = () => trails[activeTrail];

// Each slash draws its own trail; the last one keeps drifting and fading
// in the other, so chained arcs never join up.
// charge: a charged slash's strength, 0..1.
export function startTrail(energy, slashId, charge = 0) {
  activeTrail = (activeTrail + 1) % trails.length;
  const tr = trails[activeTrail];
  tr.samples.length = 0;
  tr.energy = energy;
  tr.slashId = slashId;
  tr.charge = charge;
}

// Outer edge of the slash line, in blade lengths from the hilt: 1 + reach,
// or for an energy slash ENERGY_WAVE_REACH × that whole distance (further
// still for a charged wave).
export const slashFar = (energy, reach, charge = 0) => (energy ? ENERGY_WAVE_REACH * more(charge, "reach") * (1 + reach) : 1 + reach);

const qSwordWorld = new THREE.Quaternion();
export function writeSlice(rb, i, positions, brightness, rgb, glow) {
  const o = i * rb.rows * 3;
  for (let r = 0; r < rb.rows; r++) {
    positions[r].toArray(rb.pos, o + r * 3);
    const rowRgb = Array.isArray(rgb[0]) ? rgb[r] : rgb; // one colour, or one per row
    for (let c = 0; c < 3; c++) rb.col[o + r * 3 + c] = rowRgb[c] * brightness * glow[r];
  }
}
const crossPts = CROSS_ROWS.map(() => new THREE.Vector3());
// `sampling`: the blade is mid-swing, so the active trail adds a slice;
// `reach`: this slash's reach (SLASH_REACH × its `reach`).
export function updateTrails(dt, sampling, reach) {
  trails.forEach((tr, ti) => {
    const S = tr.samples, look = tr.energy ? ENERGY_LOOK : PLAIN_LOOK;
    const life = tr.energy ? ENERGY_LIFE * more(tr.charge, "life") : SLASH_LIFE;
    const swinging = sampling && ti === activeTrail;
    for (const s of S) {   // cut slices drift outward and age
      s.age += dt;
      const d = SLASH_DRIFT * (tr.energy ? ENERGY_DRIFT * more(tr.charge, "drift") : 1) * dt;
      for (const p of s.pts) p.addScaledVector(s.out, d);
      s.band.addScaledVector(s.out, d);
    }
    while (S.length && S[0].age > life) S.shift();
    if (swinging) {
      const near = 0.45, far = slashFar(tr.energy, reach, tr.charge);
      const at = (f) => bladeAt(near + (far - near) * f);
      const pts = look.rows.map(at);
      sword.pivot.getWorldQuaternion(qSwordWorld);
      S.push({
        pts, band: at(look.band || 0.8), age: 0,
        out: pts[pts.length - 1].clone().sub(pts[0]).normalize(),
        normal: new THREE.Vector3(1, 0, 0).applyQuaternion(qSwordWorld), // the blade's flat face = across the swing
      });
      if (S.length > TRAIL_N) S.shift();
    }
    const n = S.length;
    tr.main.mesh.visible = n >= 2;
    tr.cross.mesh.visible = n >= 2 && tr.energy;
    if (n < 2) return;
    for (let i = 0; i < TRAIL_N; i++) {
      const s = S[Math.min(i, n - 1)];
      // Brightest at the newest slice, fading back along the arc and with age.
      const b = i < n ? Math.sqrt((i + 1) / n) * (1 - s.age / life) * more(tr.charge, "glow") : 0;
      writeSlice(tr.main, i, s.pts, b, look.rgb, look.glow);
      if (tr.energy) {
        const w = ENERGY_THICK * more(tr.charge, "thick") * (1 + ENERGY_SWELL * s.age / life) / 2;
        CROSS_ROWS.forEach((f, r) => crossPts[r].copy(s.band).addScaledVector(s.normal, f * w));
        writeSlice(tr.cross, i, crossPts, b, CROSS_RGB, CROSS_GLOW);
      }
    }
    for (const rb of [tr.main, tr.cross]) {
      rb.geo.attributes.position.needsUpdate = true;
      rb.geo.attributes.color.needsUpdate = true;
    }
  });
}
