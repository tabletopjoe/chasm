// =====================================================================
// Slash data: every sword move, as numbers. The combo logic (combo.js)
// and the posing (player/animate.js) read these; tuning a slash means
// editing it here and nothing else.
//
// Each slash sweeps the blade around `axis` (rig space: +X her right,
// +Y up, -Z forward) from direction `from` through `sweep` radians,
// while the right arm moves between two poses [shoulder x, shoulder z,
// elbow]. Her body follows the blade (see BODY_FOLLOW in animate.js):
// turning, tipping and being pulled toward wherever it points. `legs` is
// the stance she strikes for the slash:
// [hipL fwd, hipL out, kneeL, hipR fwd, hipR out, kneeR] (out: left leg
// < 0, right leg > 0; knees bend < 0). `lean` adds extra forward/back
// tip; `hold` = seconds she freezes in the finishing pose after the
// swing (a stylish beat; a queued slash waits for it, and the chain
// window starts after it); `rise` [start, end] lifts her whole body (body units); `reach`
// scales how far the slash line extends; `slashFrom` delays the sweep
// (the spin's wind-up); `spin` turns her a full circle during the move.
// `path` [start, middle, end] is an alternative to axis/from/sweep: the
// blade follows a smooth curve through those three directions.
// Each grip has its own four-slash set (SLASH_SETS, indexed like GRIPS
// in sword.js); a slash uses the set of the grip she holds as it starts.
// =====================================================================
import * as THREE from "three";

const prepSlash = (s) => s.path
  ? (() => {
      // Curved path: a quadratic curve through start, middle and end
      // (control point solved so it passes through the middle), each
      // point pushed back onto the unit sphere.
      const [p0, pm, p2] = s.path.map((p) => new THREE.Vector3(...p).normalize());
      const c = pm.clone().multiplyScalar(2).addScaledVector(p0, -0.5).addScaledVector(p2, -0.5);
      return { ...s, p0, c, p2 };
    })()
  : { ...s, axisV: new THREE.Vector3(...s.axis).normalize(), fromV: new THREE.Vector3(...s.from).normalize() };
const SLASHES_STANDARD = [
  // A gently descending sweep: from up past her right shoulder (about
  // +33°), across in front of her, angling down to her left. The arc's
  // plane is tipped 20° about the forward axis (right side up), and
  // `from` sits ~5° above that plane, lifting the whole arc a touch.
  // The right leg kicks out straight to balance the cut; the left tucks.
  { name: "right to left", dur: 0.34, hold: 0.1, axis: [-0.34, 0.94, 0], from: [0.907, 0.62, -0.3], sweep: 2.7,
    arm: [[1.4, 1.35, 0.3], [1.3, -0.55, 0.2]], legs: [0.5, -0.05, -1.1, 0.1, 0.6, -0.05] },
  // The mirror of slash 1: from up past her left shoulder (about +33°),
  // across in front of her, angling down to her right. It crosses
  // slash 1 in front of her, so the two together trace a lemniscate
  // (∞): the blade rising from slash 1's low-left finish to this one's
  // high-left start makes the left loop. Arc plane tipped 20° the other
  // way (left side up). Left leg out, right tucked.
  { name: "left to right", dur: 0.34, hold: 0.1, axis: [0.34, 0.94, 0], from: [-0.907, 0.62, -0.3], sweep: -2.7,
    arm: [[1.8, -0.65, 0.35], [1.2, 1.1, 0.2]], legs: [0.1, -0.6, -0.05, 0.5, 0.05, -1.1] },
  // The chop: wound up high overhead (blade reaching back behind her
  // head, arm straight up), brought down along her centre line; she
  // rises into the wind-up, then drops with the cut, both knees
  // snapping up, crunching into it.
  { name: "top to bottom", dur: 0.42, hold: 0.14, axis: [1, 0, 0], from: [0.03, 1, 0.55], sweep: -3.4,
    arm: [[3.0, 0.06, 0.2], [0.45, 0.05, 0.1]], lean: [0.3, -0.4], rise: [0.12, -0.06], reach: 1.15,
    legs: [0.95, -0.1, -1.5, 0.75, 0.1, -1.3] },
  // The finisher, the power slash: spin, then a rising cut from low
  // down to high overhead, ending with the blade past vertical and her
  // whole body lifted after it; legs straight down and together, pointed.
  { name: "spin, bottom to top (power slash)", dur: 0.62, hold: 0.22, axis: [1, 0, 0], from: [0.1, -1, 0.15], sweep: 3.4,
    spin: true, slashFrom: 0.4,
    arm: [[0.2, 0.3, 0.2], [3.05, 0.15, 0.1]], lean: [-0.25, 0.35], rise: [-0.05, 0.24], reach: 1.45,
    legs: [-0.05, 0.06, -0.05, -0.05, -0.06, -0.05] },
].map(prepSlash);
// Underhand (dagger) grip: rising diagonal cuts out of a reared-back
// wind-up, then the standard 3 and 4 swapped round and bigger — a spin
// into a rising cut, finished by a big overhead chop.
const SLASHES_DAGGER = [
  // Reared back low behind her right hip (blade pointing back and down),
  // then ripping up across in front of her to finish high on her left.
  // She coils to the right for the wind-up and lifts with the cut.
  { name: "rising right to left", dur: 0.36, hold: 0.1, path: [[0.65, -0.55, 0.5], [0.1, -0.12, -1], [-0.75, 0.6, -0.3]],
    arm: [[-0.6, 0.55, 0.9], [2.0, -0.7, 0.35]], lean: [0.15, -0.2], rise: [-0.04, 0.07],
    legs: [0.1, -0.1, -0.5, 0.45, 0.45, -1.0] },
  // The mirror of slash 1: reared back low on her left (arm drawn across
  // her body), rising up across to finish high on her right. The two
  // together make an X in front of her.
  { name: "rising left to right", dur: 0.36, hold: 0.1, path: [[-0.65, -0.55, 0.5], [-0.1, -0.12, -1], [0.75, 0.6, -0.3]],
    arm: [[0.1, -0.7, 1.2], [2.0, 1.25, 0.3]], lean: [0.15, -0.2], rise: [-0.04, 0.07],
    legs: [0.45, -0.45, -1.0, 0.1, 0.1, -0.5] },
  // Standard slash 4's spin into a rising cut, a little lighter (it's
  // not the finisher here).
  { name: "spin, bottom to top", dur: 0.58, hold: 0.14, axis: [1, 0, 0], from: [0.1, -1, 0.15], sweep: 3.1,
    spin: true, slashFrom: 0.4,
    arm: [[0.2, 0.3, 0.3], [2.9, 0.15, 0.15]], lean: [-0.2, 0.3], rise: [-0.05, 0.16], reach: 1.25,
    legs: [-0.05, 0.06, -0.05, -0.05, -0.06, -0.05] },
  // The finisher: standard slash 3's chop, bigger — wound up higher and
  // further back, the whole body hammering down after it.
  { name: "top to bottom (power slash)", dur: 0.46, hold: 0.22, axis: [1, 0, 0], from: [0.03, 1, 0.7], sweep: -3.6,
    arm: [[3.05, 0.06, 0.25], [0.35, 0.05, 0.1]], lean: [0.4, -0.5], rise: [0.22, -0.08], reach: 1.45,
    legs: [1.0, -0.12, -1.6, 0.8, 0.12, -1.4] },
].map(prepSlash);
export const SLASH_SETS = [SLASHES_STANDARD, SLASHES_DAGGER]; // indexed like GRIPS
export const pathPoint = (s, e, out) => out.copy(s.p0).multiplyScalar((1 - e) * (1 - e))
  .addScaledVector(s.c, 2 * e * (1 - e)).addScaledVector(s.p2, e * e).normalize();

// Tornado slash: holding the attack (left mouse, or that slash's number
// key) through a spin slash's wind-up (standard 4, underhand 3) keeps
// her spinning, sword held straight out, for as long as it's held.
// Each full turn is a fresh cut (anything can be hit again), and an
// energy tornado costs `cost` crystal energy per turn (when it runs out
// the tornado carries on as a plain one). On release she finishes the
// turn she's in, then carries on into the slash's rising cut.
export const TORNADO = {
  entry: 0.3,                 // how far into the slash (fraction of its swing) the spin can be held
  speed: 2.6 * Math.PI * 2,   // radians / s (energy tornadoes turn at ENERGY_SLASH_SPEED of this)
  cost: 6,                    // crystal energy per turn, energy tornado
  dir: new THREE.Vector3(1, -0.12, -0.1).normalize(), // blade in body space: straight out to her right, a touch low
  edge: new THREE.Vector3(0, 0, -1),                  // edge leading the turn
  // Her spin axis tilts with her flight: tipped toward the way she's
  // travelling, like a helicopter pushing forward (up to `tiltMax` at
  // full flying speed); upright while rising; and while descending,
  // pitched over head-first into a diving corkscrew: her body lined up
  // with her flight path, head pointing down it (fully so by
  // `diveSpeed` units / s of descent; never more than `diveMax` from
  // upright, so a straight drop isn't quite upside down).
  tiltMax: 0.5, diveMax: 2.6, diveSpeed: 8,
};
