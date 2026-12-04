// =====================================================================
// The crystal sword: its model (built into her right hand), the grips
// she can hold it in, and its energy glow.
//
// A long, slightly irregular shard of clear glass with a faint cherry
// tint, on a dark grip with a cherry crystal guard and pommel. The glass
// is see-through by transparency with glossy reflections, not true
// refraction: real "transmission" makes the renderer draw the whole scene
// a second time every frame just for this blade (it nearly doubled the
// GPU work). It hangs off its own pivot (joints.sword) in the fist, so
// animation can swing it. Hand space: -Z is forward out of the fist, +Y up.
// =====================================================================
import * as THREE from "three";
import { time } from "../core/engine.js";
import { requestFxLight } from "../fx/light.js";
import { BLACK_HOLE_PURPLE } from "./palette.js";

// BLADE_GROWTH: how much longer it is than the original 0.76 (the slash
// trails and cuts are measured in blade lengths, so they grow with it).
export const BLADE_GROWTH = 1.5;
export const BLADE_LEN = 0.76 * BLADE_GROWTH, BLADE_W = 0.053;

// Grips: how she holds the sword when not attacking, in HAND space, so
// the blade follows her arm. Hand space: -Y runs out along the forearm
// past the fingers, -Z is the thumb side (forward when her arm hangs),
// +Z the little-finger side. `dir` is where the blade points, `edge`
// where its cutting edge faces. R switches grips (the blade turns
// smoothly to the new one). Each grip has its own slash set
// (SLASH_SETS in slashes.js, indexed like GRIPS).
//   standard  out of the thumb side of the fist, nearly in line with
//             the forearm, tilted up just a little (~17°)
//   dagger    underhand / reverse: out of the little-finger side,
//             pointing back along the forearm
const handDir = (y, z) => new THREE.Vector3(0, y, z).normalize();
const GRIP_FWD = 0.3, GRIP_BACK = 1.0; // radians off the forearm line
export const GRIPS = [
  { name: "standard", dir: handDir(-Math.cos(GRIP_FWD), -Math.sin(GRIP_FWD)), edge: handDir(Math.sin(GRIP_FWD), -Math.cos(GRIP_FWD)) },
  { name: "dagger", dir: handDir(Math.cos(GRIP_BACK), Math.sin(GRIP_BACK)), edge: handDir(-Math.sin(GRIP_BACK), Math.cos(GRIP_BACK)) },
];

// The sword's live state. pivot: the Group in her fist (joints.sword);
// grip: index into GRIPS; glow: 0 … 1, how much the blade is blazing.
export const sword = { pivot: null, grip: 0, glow: 0, bladeGeo: null, material: null };

let BLADE_MAT;
// Built into her right hand while the body is built (see body.js `equip`).
export function buildSword({ joints, part, shard, armor, pivot, MAT, envMap }) {
  BLADE_MAT = new THREE.MeshPhysicalMaterial({
    color: 0xffc8d4,             // pale cherry-pink glass
    metalness: 0, roughness: 0.04,
    transparent: true, opacity: 0.42, depthWrite: false, // see-through
    side: THREE.DoubleSide,      // both faces of the thin blade catch the light
    ior: 1.52, specularIntensity: 1,
    iridescence: 0.3, iridescenceIOR: 1.4,
    clearcoat: 1, clearcoatRoughness: 0.03,
    envMap, envMapIntensity: 1.6,
    emissive: 0x6e0820, emissiveIntensity: 0.12, // never quite vanishes against the sky
    flatShading: true,
  });
  const BLADE_EDGE_MAT = new THREE.LineBasicMaterial({ color: 0xffd0dc, transparent: true, opacity: 0.6 });
  const swordPivot = joints.sword = pivot(joints.wristR, 0, -0.06, -0.005); // centre of the fist
  {
    // Blade: an uneven, broken-glass outline (x = width, y = along the
    // blade, as fractions), tapering to an off-centre point, then
    // extruded thin with a bevel so it has a ridge and sharp edges.
    const R = [[0.5, 0], [0.6, 0.16], [0.5, 0.42], [0.38, 0.63], [0.2, 0.84], [0.08, 1]];
    const L = [[-0.44, 0.78], [-0.4, 0.5], [-0.5, 0.2], [-0.46, 0]];
    const outline = new THREE.Shape();
    [...R, ...L].forEach(([fx, fy], i) => (i ? outline.lineTo : outline.moveTo).call(outline, fx * BLADE_W, fy * BLADE_LEN));
    const g = new THREE.ExtrudeGeometry(outline, {
      depth: 0.002, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 1,
    });
    g.translate(0, 0, -0.001);
    g.rotateX(-Math.PI / 2);     // length runs forward (-Z), thickness up (Y)
    g.rotateZ(Math.PI / 2);      // stand it on edge: width up and down, flat faces to the sides
    g.computeVertexNormals();
    sword.bladeGeo = g;
    const blade = new THREE.Mesh(g, BLADE_MAT);
    blade.position.z = -0.075;   // starts just past the guard
    blade.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), BLADE_EDGE_MAT));
    swordPivot.add(blade);       // no shadow: clear glass shouldn't cast a solid one
  }
  // Grip, guard and pommel. The fist sits just behind the guard; the
  // handle (HANDLE_LEN, twice the original 0.13) runs back from the guard
  // past the fist, so the blade stays where it was in her hand.
  const HANDLE_LEN = 0.26;
  const grip = part(new THREE.CylinderGeometry(0.013, 0.015, HANDLE_LEN, 6).rotateX(Math.PI / 2), MAT.trim, 0, 0, -0.07 + HANDLE_LEN / 2);
  swordPivot.add(grip);
  for (const s of [-1, 1]) {
    const prong = part(shard(0.011, 0.03, 0.009), armor(), 0, s * 0.031, -0.07); // guard: crystal prongs above and below the blade
    prong.rotation.x = s * 0.35;                                                  // swept slightly forward
    swordPivot.add(prong);
  }
  const pommel = part(shard(0.014, 0.024, 0.014), armor(), 0, 0, -0.07 + HANDLE_LEN + 0.018);
  pommel.rotation.x = Math.PI / 2; // points back out of the fist
  swordPivot.add(pommel);
  Object.assign(sword, { pivot: swordPivot, material: BLADE_MAT });
}

// A point a fraction `f` of the way along the blade (past 1 = beyond the
// tip), in world space.
export const bladeAt = (f) => sword.pivot.localToWorld(new THREE.Vector3(0, 0, -0.075 - BLADE_LEN * f));

// ---- Energy glow: while she's channelling energy (Q held for energy
//      slashes or an orb, or the beam) the blade burns with the beam's
//      colours, in shells grown from the blade's own shape: a white-hot
//      core down its middle, a thin seam of Black Hole Purple, then pink,
//      then a soft cherry halo. The outer shells draw first, then the
//      glass, then the core over it (renderOrder). ----
const BLADE_GLOW_LAYERS = [ // [colour, opacity, thickness ×, width ×, length ×, solid?]
  [0xffffff, 0.9, 1.4, 0.6, 0.97],                // white-hot core down the middle, drawn over the glass
  [BLACK_HOLE_PURPLE, 0.75, 2.6, 1.22, 1.02, true],
  [0xffb8cc, 0.45, 4.5, 1.6, 1.05],
  [0xe8476a, 0.2, 8, 2.3, 1.09],
];
let bladeGlowParts = [], BLADE_EMISSIVE, BLADE_EMISSIVE_HOT;
// Added after the body is built and merged.
export function addSwordGlow() {
  BLADE_EMISSIVE = BLADE_MAT.emissive.clone();
  BLADE_EMISSIVE_HOT = new THREE.Color(0xfff0f4);
  const bladeGlow = new THREE.Group();
  bladeGlow.position.z = -0.075; // where the blade starts
  sword.pivot.add(bladeGlow);
  bladeGlowParts = BLADE_GLOW_LAYERS.map(([color, opacity, sx, sy, sz, solid], i) => {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0, blending: solid ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(sword.bladeGeo, mat);
    m.scale.set(sx, sy, sz);
    m.renderOrder = i ? -i : 1; // outer layers first, then the glass, then the core over it
    m.visible = false;
    bladeGlow.add(m);
    return { m, opacity };
  });
}
// `charged`: is she channelling energy this frame?
export function updateSwordGlow(dt, charged) {
  sword.glow += ((charged ? 1 : 0) - sword.glow) * (1 - Math.exp(-10 * dt));
  const g = sword.glow, t = time.elapsed;
  BLADE_MAT.emissive.lerpColors(BLADE_EMISSIVE, BLADE_EMISSIVE_HOT, g);
  BLADE_MAT.emissiveIntensity = 0.12 + 1.6 * g;
  const flicker = 1 + 0.1 * Math.sin(t * 29) * Math.sin(t * 17);
  for (const { m, opacity } of bladeGlowParts) {
    m.visible = g > 0.01;
    m.material.opacity = opacity * g * flicker;
  }
  if (g > 0.01) requestFxLight(bladeAt(0.5), 1.5 * g, 4);
}
