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
//   giant   optional { chance, scale: [min, max] }: now and then one is
//           this many times bigger again
//   colossus optional { chance, scale: [min, max] }: rarer still, and that
//           many times bigger (checked before giant). A serpent colossus
//           lives in the sea: it surges up out of the water in great arches
//           and dives back under, throwing spray where it breaks the surface
//   speed   [min, max] walking / flying speed (units / s)
//   wander  how far from where it started it roams
//
// Bodies:
//   "roller"  one boulder that rolls about
//   "pile"    a stack of rocks that waddles; knock one out and the rest topple
//   "flyer"   a rock floating at height, with smaller rocks orbiting it
//   "golem"   2–4 rock-pile legs joined under a big body, walking
//   "serpent" a long sky-serpent of many segments, swimming through the air
//             in S-curves (built from actors/shapes.js, not rock)
//
// Optional for any type:
//   turn      how fast it can turn (radians / s; default 2.2)
//   restless  true = never stops to wait between places
//   attack    { notice, damage, cooldown: [min, max], chase }: it goes for
//             her when she comes within `notice` (× its size past
//             ordinary, for serpents), at `chase` × its speed, and hits
//             her (`damage` health, and a knock back) when it touches her
//             (a serpent: with its head, a bite). Then it backs off for
//             `cooldown` seconds (a serpent swoops on past and comes round
//             again). Dev panel: "Enemies attack her" turns it all off.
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
  // The first real monster: an alien sky-serpent from the open sea, long
  // and sinuous like a Chinese dragon (horns, whiskers, mane), covered in
  // dark scales, rowing through the air on two pairs of broad fins. Cut
  // through it and the rest of it behind the cut falls away.
  leviathan: {
    name: "Leviathan", body: "serpent",
    size: [0.9, 2.2],                 // body thickness (radius of its fullest segments)
    giant: { chance: 0.2, scale: [2.5, 5] }, // 1 in 5 is a giant, 2.5–5× bigger again
    colossus: { chance: 0.07, scale: [11, 13] }, // about 1 in 14: ~12×, rising out of the sea
    segments: [22, 32],               // head + body + tail: about 40–110 units long (giants up to ~500)
    speed: [7, 12], wander: 160, turn: 0.8, restless: true,
    attack: { notice: 150, damage: 12, cooldown: [3, 6], chase: 1.8 }, // a bite; giants hit harder (damage × √size)
    altitude: [3, 22],                // height above the water it swims at (bigger ones higher)
    colors: [                         // [skin, glow] — skin shows at the scales' rims and belly; the glow lights its eyes, fins, and the inside when cut
      [0x1b5e63, 0x6ffff0],           // sea teal, cyan
      [0x3a2470, 0xd77bff],           // abyssal violet, orchid
      [0x6e1630, 0xff8a5c],           // deep crimson, ember
      [0x1d3f74, 0x7fd0ff],           // night blue, ice
      [0x2f5a2a, 0xd8ff6a],           // kelp green, acid
    ],
  },
  rockling: {
    name: "Rockling", body: "roller",
    size: [0.35, 2.4], speed: [2.5, 4.5], wander: 30,
    attack: { notice: 28, damage: 6, cooldown: [1.5, 2.5], chase: 1.6 }, // rolls into her
  },
  pile: {
    name: "Rock pile", body: "pile",
    rocks: [3, 6],                    // stacked rocks, the top one a wide cap
    size: [0.45, 2.6], speed: [1.2, 2.2], wander: 30,
    attack: { notice: 22, damage: 8, cooldown: [2, 3], chase: 1.8 },
  },
  drifter: {
    name: "Drifter", body: "flyer",
    satellites: [0, 3],               // small rocks orbiting the core
    size: [0.35, 2.4], speed: [3, 6], wander: 45,
    altitude: [3, 30],                // height above the ground it floats at (each one picks its own range in here)
    attack: { notice: 45, damage: 7, cooldown: [2, 3.5], chase: 1.7 }, // rams her, in the air too
  },
  golem: {
    name: "Pile golem", body: "golem",
    legs: [2, 4],                     // rock-pile legs
    legRocks: [3, 4],                 // rocks per leg
    size: [0.9, 4.8], speed: [1.6, 2.6], wander: 60, // up to ~3× the old biggest: a walking hill
    attack: { notice: 40, damage: 14, cooldown: [2.5, 4], chase: 1.5 }, // tramples
  },
};
