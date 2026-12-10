// =====================================================================
// Actors: the creatures in the world, as data. Placeholder enemies for
// now: living rock, built from the same rocks as the desert so every
// attack already works on them (they cut, shatter and topple like any
// rock — see actors/enemies.js).
//
// Each type has a `body` (how it's built and moves, interpreted by
// actors/enemies.js) and its tunables:
//   size    [min, max] size of its main rocks (world units; she's ~1.5 tall);
//           skewed toward the small end, so the biggest are rare
//   speed   [min, max] walking / flying speed (units / s)
//   wander  how far from where it started it roams
//
// Bodies:
//   "roller"  one boulder that rolls about
//   "pile"    a stack of rocks that waddles; knock one out and the rest topple
//   "flyer"   a rock floating at height, with smaller rocks orbiting it
//   "golem"   2–4 rock-pile legs joined under a big body, walking
//
// Where they appear is in each level's `enemies` list (data/levels.js).
// =====================================================================

// Rock tones enemies are painted in (each enemy picks one, its parts vary a little).
export const ROCK_TONES = [
  0x8b3a1e, // rust
  0xb5653a, // sandstone
  0x6b4a3a, // umber
  0x7c7670, // grey
  0x55504e, // slate
  0x9a7a4a, // ochre
  0x4e3a30, // dark brown
  0xa08a78, // pale stone
];

export const ENEMIES = {
  rockling: {
    name: "Rockling", body: "roller",
    size: [0.35, 2.4], speed: [2.5, 4.5], wander: 30,
  },
  pile: {
    name: "Rock pile", body: "pile",
    rocks: [3, 6],                    // stacked rocks, the top one a wide cap
    size: [0.45, 2.6], speed: [1.2, 2.2], wander: 30,
  },
  drifter: {
    name: "Drifter", body: "flyer",
    satellites: [0, 3],               // small rocks orbiting the core
    size: [0.35, 2.4], speed: [3, 6], wander: 45,
    altitude: [3, 30],                // height above the ground it floats at (each one picks its own range in here)
  },
  golem: {
    name: "Pile golem", body: "golem",
    legs: [2, 4],                     // rock-pile legs
    legRocks: [3, 4],                 // rocks per leg
    size: [0.9, 4.8], speed: [1.6, 2.6], wander: 60, // up to ~3× the old biggest: a walking hill
  },
};
