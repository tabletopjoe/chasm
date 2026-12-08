// =====================================================================
// Charged wave: the ripple a charged slash sends out.
// While she gathers an orb, a slash key (1-4) pours it into her sword
// (combat.js): that slash plays as a charged energy slash and arms a wave
// here. When the blade finishes its sweep, the slash zone sends out a
// wave: a thin, flat semicircle lying in the plane of the slash, centred
// where she swung and facing the way she's looking. Like a shock wave or a
// ripple on a pond it stays centred where it started (she can move away)
// and just keeps widening, dimming as it goes, until it dies out
// WAVE_RANGE out (~100 ground triangles; a terrain cell is 3 units).
// A flat slash sends a flat ripple across the ground, a vertical slash a
// standing one.
// Unlike the orb it doesn't explode: its edge slices through every rock
// and piece it passes (each once) along the slash's plane, with lava cuts
// like an energy slash. `charge` 0..1 (how full the orb was) sets how
// bright and wide its band is.
// Drawn with the energy slash's ribbon and colours (trails.js): rows
// across the band (inner → outer edge) and a thin crossing ribbon out of
// the plane so it doesn't vanish edge-on.
// =====================================================================
import * as THREE from "three";
import { lerp, smoothstep, UP } from "../core/math.js";
import { look } from "../core/input.js";
import { nextCutId } from "../world/destruction.js";
import { requestFxLight } from "../fx/light.js";
import { PLAYER_HEIGHT } from "../player/config.js";
import { character } from "../player/body.js";
import { sword } from "./sword.js";
import { makeRibbon, writeSlice, currentTrail, ENERGY_LOOK, CROSS_ROWS, CROSS_RGB, CROSS_GLOW } from "./trails.js";

// ---- Tunables ----
const WAVE_SPEED = 60;                         // world units / s the ripple widens by
const WAVE_RANGE = 300;                        // how far out it gets before it's gone (~100 ground triangles)
const WAVE_BAND = [0.35, 0.7];                 // width of its band, in its plane: least … full charge (world units)
const WAVE_BAND_GROW = 1.5;                    // the band widens by this fraction as it spreads
const WAVE_THICK = 0.08;                       // out of the plane: almost flat
const WAVE_GLOW = [1.2, 1.8];                  // brightness: least … full charge
const WAVE_FADE_FROM = 0.35;                   // it starts dimming this far through its range
const WAVE_ARC = Math.PI / 2;                  // a semicircle: ±90° either side of where she faces
const SLICES = 96;                             // around the arc (it gets big)
const ARM_TIMEOUT = 1.2;                       // launch anyway if the swing never registered a sweep

// A small pool of ripples (each a pair of ribbons), reused.
const pool = Array.from({ length: 4 }, () => ({ main: makeRibbon(ENERGY_LOOK.rows.length, SLICES), cross: makeRibbon(CROSS_ROWS.length, SLICES), busy: false }));
// Spreading: { rb, centre, fwd, side (both in the slash's plane), normal,
// r (outer radius now), r0, charge, slashId, edge: [outer-edge points, written each frame] }
export const waves = [];
// Armed by a charged slash, waiting for its sweep to end.
let armed = null; // { charge, t, swept, normals: [] }

export function armWave(charge) { armed = { charge, t: 0, swept: false, normals: [] }; }

const qSword = new THREE.Quaternion(), vT = new THREE.Vector3();
function launch({ charge, normals }) {
  const rb = pool.find((p) => !p.busy);
  if (!rb) return;
  // Its plane: the blade's flat face mid-sweep is the plane's normal.
  // (No sweep recorded: a flat, horizontal ripple.)
  const normal = (normals.length ? normals[normals.length >> 1].clone() : UP.clone()).normalize();
  // Centred on her chest; it faces where she's looking, laid into the plane
  // (or, looking straight along the plane's normal, its uppermost line).
  const centre = character.mesh.position.clone().addScaledVector(UP, PLAYER_HEIGHT * 0.62);
  const fwd = look.dir.clone().addScaledVector(normal, -look.dir.dot(normal));
  if (fwd.lengthSq() < 0.04) fwd.copy(UP).addScaledVector(normal, -UP.dot(normal));
  if (fwd.lengthSq() < 1e-4) fwd.set(1, 0, 0).addScaledVector(normal, -normal.x);
  fwd.normalize();
  const side = new THREE.Vector3().crossVectors(normal, fwd).normalize();
  // It starts at the outer edge of the slash zone: as far out as the
  // slash's trail reached.
  let r0 = 0;
  for (const s of currentTrail().samples) r0 = Math.max(r0, vT.copy(s.pts[s.pts.length - 1]).sub(centre).length());
  r0 = Math.max(r0, 2);
  rb.busy = true;
  waves.push({
    rb, centre, fwd, side, normal, r: r0, r0, charge,
    slashId: nextCutId(),
    edge: Array.from({ length: SLICES }, () => new THREE.Vector3()),
  });
}

const rowPts = ENERGY_LOOK.rows.map(() => new THREE.Vector3()), crossPts = CROSS_ROWS.map(() => new THREE.Vector3());
const radial = new THREE.Vector3(), band = new THREE.Vector3();
function draw(w) {
  const { rb, charge } = w;
  const u = (w.r - w.r0) / (WAVE_RANGE - w.r0);
  const life = 1 - smoothstep(u, WAVE_FADE_FROM, 1);
  const glow = lerp(WAVE_GLOW[0], WAVE_GLOW[1], charge) * life;
  const width = lerp(WAVE_BAND[0], WAVE_BAND[1], charge) * (1 + WAVE_BAND_GROW * u);
  for (let i = 0; i < SLICES; i++) {
    const th = lerp(-WAVE_ARC, WAVE_ARC, i / (SLICES - 1));
    const taper = Math.pow(Math.cos((th / WAVE_ARC) * Math.PI / 2), 0.5); // full in front, thinning to nothing at the ends
    radial.copy(w.fwd).multiplyScalar(Math.cos(th)).addScaledVector(w.side, Math.sin(th));
    ENERGY_LOOK.rows.forEach((f, r) => rowPts[r].copy(w.centre).addScaledVector(radial, w.r - width * taper * (1 - f)));
    w.edge[i].copy(rowPts[rowPts.length - 1]);
    const b = glow * (0.2 + 0.8 * taper);
    writeSlice(rb.main, i, rowPts, b, ENERGY_LOOK.rgb, ENERGY_LOOK.glow);
    band.copy(w.centre).addScaledVector(radial, w.r - width * taper * (1 - ENERGY_LOOK.band));
    CROSS_ROWS.forEach((f, r) => crossPts[r].copy(band).addScaledVector(w.normal, (f * WAVE_THICK * taper) / 2));
    writeSlice(rb.cross, i, crossPts, b, CROSS_RGB, CROSS_GLOW);
  }
  for (const m of [rb.main, rb.cross]) {
    m.mesh.visible = true;
    m.geo.attributes.position.needsUpdate = true;
    m.geo.attributes.color.needsUpdate = true;
  }
  requestFxLight(band.copy(w.centre).addScaledVector(w.fwd, w.r), 3 * glow, 10);
}

// `sweeping`: the blade is mid-swing this frame.
export function updateWaves(dt, sweeping) {
  if (armed) {
    armed.t += dt;
    if (sweeping) {
      armed.swept = true;
      sword.pivot.getWorldQuaternion(qSword);
      armed.normals.push(new THREE.Vector3(1, 0, 0).applyQuaternion(qSword)); // the blade's flat face = across the swing
    } else if (armed.swept || armed.t > ARM_TIMEOUT) { launch(armed); armed = null; }
  }
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i];
    w.r += WAVE_SPEED * dt;
    if (w.r >= WAVE_RANGE) {
      w.rb.busy = false; w.rb.main.mesh.visible = false; w.rb.cross.mesh.visible = false;
      waves.splice(i, 1);
      continue;
    }
    draw(w);
  }
}
