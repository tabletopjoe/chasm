// =====================================================================
// Levels: each place she can be, described as data. The game builds
// whichever level it's given from its definition: the ground, the sky
// and light, what's scattered over it, and where she can go.
//
// Kinds of level (`kind`):
//   "path"    a long, broad valley she travels along, through a run of
//             zones that blend into one another
//   "guided"  a narrower story area that leads her along (none yet)
//   "ocean"   open water to the horizon; its surface is the ground, so
//             she stands and lands on the swell (world/ocean.js).
//             Endless if it has no bounds.radius.
//
// Open / endless levels are for practice: room to fly and fight with no
// walls. Nothing about them grows as she goes: the ground follows her
// rather than being built out, and monsters come from `spawns`, a few at
// a time round wherever she is, freed again once she's left them behind:
//   spawns: {
//     max       how many roam at once
//     near, far the ring round her they appear in (they fade in)
//     gone      further than this from her and they're removed
//     every     [min, max] seconds between new ones, while under `max`
//     types     [{ type, weight }]: which kinds (data/actors.js), how often
//   }
// The map shows open levels as a drifting grid with a marker back to
// where she came in (map: { range, grid } to change them).
//   "hub"     a small built space with a portal door to every unlocked
//             area (world/hub.js); always reachable from the portal menu
//
// Positions are in world units: x to the right of the spawn view, z
// toward the camera (she starts facing -z, which is "forward" along a
// path), y up. `from` distances in a path's zones are measured forward
// from the start (so a zone `from: 1000` begins around z = -1000).
//
// A path level is only ever partly built: the ground is cut into square
// chunks that are built near her in fine detail, coarser further out,
// and not at all past the fog (world/chunks.js). Scenery is built per
// chunk too. So a level can be as long as you like.
//
// To add a level: add an entry here. Give it a `portal` and it gets a
// door in the hub and a place in the portal menu (P) once it's unlocked:
//   portal: { name, color, unlocked }   unlocked: true = open from the start;
//   otherwise the story opens it with unlockPortal("id") (game/travel.js).
//
// Scatter is random but repeatable: everything comes from the level's
// `seed`, so a level looks the same every time it loads.
// =====================================================================

// Shared colours, so zones that hand over to each other agree.
const SUNSET_SKY = { zenith: 0x1d2150, mid: 0x7a3c66, horizon: 0xe8834f, glow: 0xffc27a };

export const LEVELS = {
  desert: {
    name: "The long valley",
    description: "From the red desert she starts in, a broad valley runs toward the setting sun: through dry foothills, up into wooded hills, and on into wide mountains.",
    kind: "path",
    seed: 1337,                       // drives all of its random scenery
    spawn: { x: 0, z: 0 },            // where she starts, on the ground
    portal: { name: "Homeland", color: 0xff8a4a, unlocked: true },  // her hub door glows sunset orange

    // The valley's centre line wanders left and right as it goes: a sum of
    // sine waves, [amplitude, wavelength] each. It's always at x = 0 at the
    // start. Its width and walls come from the zones.
    path: {
      meander: [[120, 1700], [45, 620]],
      start: { z: 120, ramp: 220, height: 140 },    // the ground rises behind spawn, closing the valley off
      end: { at: 4700, ramp: 300, height: 500 },    // …and closes at the far end, in the mountains
    },
    extent: { x: [-900, 900], z: [400, -5100] },    // the area chunks are built in
    sunDir: [0.3, 0.12, -1],          // low in the sky, ahead (down the valley); sets the shadows too

    // Enemies (types in data/actors.js): `count` of each, scattered over the
    // valley floor between `along` distances from the start. A few more
    // near the start, then spread down the whole valley for testing.
    enemies: [
      { type: "rockling", count: 10, along: [30, 700] },
      { type: "pile", count: 7, along: [40, 700] },
      { type: "drifter", count: 9, along: [30, 700] },
      { type: "golem", count: 4, along: [60, 700] },
      { type: "rockling", count: 50, along: [700, 4600] },
      { type: "pile", count: 35, along: [700, 4600] },
      { type: "drifter", count: 45, along: [700, 4600] },
      { type: "golem", count: 22, along: [700, 4600] },
    ],

    // How the ground is streamed in. Each chunk is `chunk` units square and
    // is built at the first LOD whose `within` distance covers it (cells
    // across = `segs`). Past the fog it isn't drawn at all. Rocks and
    // pebbles (and anything solid) exist only within `near`.
    streaming: {
      chunk: 160,
      lods: [{ segs: 64, within: 240 }, { segs: 20, within: 600 }, { segs: 8 }],
      near: 220,
    },

    // Zones in order along the path. Neighbours blend over `blend` units,
    // along a wavy border (`borderWobble`), so there's no hard line.
    blend: 400,
    borderWobble: 260,
    zones: [
      {
        id: "desert", name: "Red desert", from: 0,
        // Sky dome colours, top to bottom; the fog fades to `horizon`.
        sky: SUNSET_SKY,
        fog: { near: 70, far: 750 },  // distance where fog starts / where it's solid
        light: {
          sky: 0xffa07a, ground: 0x4a2418, fill: 1.0,   // ambient fill: peach from above, rust bounced up
          sun: 0xff9a5c, sunPower: 3.0,                 // the warm low sun
        },
        // Ground shape: noise layers added up (see world/terrain.js).
        //   dunes  rolling ±height/2       hills  rolling 0 … height
        //   lumps  small ±height/2         ridges sharp-crested 0 … height
        // `valley` (0 … 1) shrinks a layer toward the middle of the path,
        // so peaks stand to the sides and the way through stays open.
        terrain: {
          base: 0,
          layers: [
            { type: "dunes", scale: 0.01, octaves: 4, height: 24 },
            { type: "lumps", scale: 0.08, height: 2 },
          ],
          colors: {
            low: 0xc0703f, high: 0x9a4424, steep: 0x6e4636,   // sandy rust low, deeper rust high, grey-brown rock on slopes
            lowAt: -8, highAt: 12,                            // heights the low → high blend runs between
          },
        },
        halfWidth: 150,               // the open valley floor: this far either side of the centre line
        walls: { height: 90, ramp: 240 },   // past it the ground climbs this high over this distance
        bounds: { margin: 90, ceiling: 170 }, // she can go `margin` past the floor's edge, up the walls; height limit
        scatter: [
          { kind: "boulder", per: 24, where: "path", size: [0.5, 4] },  // mostly small, a few big; destructible
          { kind: "boulder", per: 6, where: "sides", size: [1, 6] },
          { kind: "hoodoo", per: 3.5, where: "path" },                // stacked rock columns with a wide cap; destructible
          { kind: "pebble", per: 550 },                                // tiny loose rocks, just for looks
          { kind: "mesa", per: 0.35, where: "sides", beyond: 60 },     // flat-topped towers up on the valley sides
        ],
        rockColors: [0x8b3a1e, 0xa0522d, 0x7a3b22, 0x5e2c1a, 0x6b4a3a, 0xb5653a],
      },

      {
        id: "foothills", name: "Dry foothills", from: 1000,
        sky: { zenith: 0x232a5a, mid: 0x86466a, horizon: 0xeb9157, glow: 0xffc888 },
        fog: { near: 90, far: 900 },
        light: { sky: 0xffb08a, ground: 0x4a3420, fill: 1.0, sun: 0xffa268, sunPower: 3.0 },
        terrain: {
          base: 8,
          layers: [
            { type: "hills", scale: 0.0045, octaves: 4, height: 70 },
            { type: "dunes", scale: 0.015, octaves: 3, height: 10 },
            { type: "lumps", scale: 0.08, height: 1.5 },
          ],
          colors: { low: 0xa8783e, high: 0x7d6a36, steep: 0x6e4a38, lowAt: 5, highAt: 50 }, // dry grass ochre → olive
        },
        halfWidth: 180,
        walls: { height: 130, ramp: 260 },
        bounds: { margin: 100, ceiling: 230 },
        scatter: [
          { kind: "boulder", per: 10, where: "all", size: [0.5, 3.5] },
          { kind: "pebble", per: 300 },
          { kind: "tree", type: "scrub", per: 9, size: [2.5, 5] },     // low, round desert scrub trees
          { kind: "tree", type: "broad", per: 2.5, size: [5, 9] },
          { kind: "tree", type: "pine", per: 1.5, size: [6, 11], where: "sides" },
        ],
        rockColors: [0x8b4a2a, 0x9a6040, 0x7a5a44, 0x6b4a3a],
      },

      {
        id: "woods", name: "Wooded hills", from: 2000,
        sky: { zenith: 0x232c60, mid: 0x7c4a74, horizon: 0xe49a66, glow: 0xffcf96 },
        fog: { near: 80, far: 850 },
        light: { sky: 0xffb894, ground: 0x2e3a22, fill: 1.0, sun: 0xffa874, sunPower: 2.9 },
        terrain: {
          base: 30,
          layers: [
            { type: "hills", scale: 0.0035, octaves: 5, height: 130, valley: 0.5 },
            { type: "dunes", scale: 0.02, octaves: 2, height: 8 },
          ],
          colors: { low: 0x5f6a2e, high: 0x44562a, steep: 0x5e5048, lowAt: 30, highAt: 120 }, // grass → deep green
        },
        halfWidth: 200,
        walls: { height: 220, ramp: 300 },
        bounds: { margin: 120, ceiling: 360 },
        scatter: [
          { kind: "boulder", per: 5, where: "all", size: [0.6, 3] },
          { kind: "pebble", per: 120 },
          { kind: "tree", type: "broad", per: 14, size: [7, 14] },
          { kind: "tree", type: "pine", per: 12, size: [9, 18] },
          { kind: "tree", type: "pine", per: 10, size: [12, 22], where: "sides" },
        ],
        rockColors: [0x6e6258, 0x7a6a5a, 0x5a5048, 0x84705e],
      },

      {
        id: "mountains", name: "The mountains", from: 2900,
        sky: { zenith: 0x1a2458, mid: 0x6a4a80, horizon: 0xdc9a78, glow: 0xffd2a0 },
        fog: { near: 160, far: 1450 },  // thin, clear mountain air: see a long way
        light: { sky: 0xd8b8b0, ground: 0x2a3030, fill: 1.0, sun: 0xffb080, sunPower: 3.1 },
        terrain: {
          base: 60,
          layers: [
            { type: "ridges", scale: 0.0022, octaves: 6, height: 520, valley: 0.18 },
            { type: "hills", scale: 0.006, octaves: 3, height: 40 },
          ],
          colors: {
            low: 0x4c5a30, high: 0x6c6660, steep: 0x55504c, lowAt: 70, highAt: 200, // forest floor → bare grey rock
            snow: 0xf0ece8, snowAt: 260,                                          // snow on the heights
          },
        },
        halfWidth: 280,
        walls: { height: 160, ramp: 420 },
        bounds: { margin: 180, ceiling: 700 },
        scatter: [
          { kind: "boulder", per: 6, where: "all", size: [0.8, 5] },
          { kind: "pebble", per: 100 },
          { kind: "tree", type: "pine", per: 16, size: [10, 24], below: 260 },   // conifers up to the tree line
        ],
        rockColors: [0x6a6662, 0x7c7670, 0x585452, 0x8a847c],
      },
    ],
  },

  // The hub: a plain grey round floor in a grey void, with a ring of portal
  // doors, one per unlocked area (they're made from the levels' `portal`
  // entries, so there's nothing to list here). Bare on purpose: a place to
  // build on. She arrives at `spawn`, or in front of the door of the
  // place she came from.
  hub: {
    name: "The Hub",
    description: "A quiet grey place between places. Every portal she has opened has a door here.",
    kind: "hub",
    seed: 7,
    spawn: { x: 0, z: 14 },
    sunDir: [0.35, 0.9, 0.25],        // high overhead: short, soft shadows
    floor: {
      radius: 64,                     // the round floor; she can't go past its edge
      color: 0x8c8d92, centre: 0x9c9da2, lines: 0x74757b,
      rings: 8,                       // faint rings every this many units, and spokes, drawn on it
      spokes: 16,
    },
    ceiling: 60,                      // height limit
    doors: {
      distance: 30,                   // from the centre
      spread: 0.42,                   // radians between neighbouring doors round the ring
      width: 4, height: 7,
      frame: 0x5c5d63,
    },
    // One zone, so the sky / fog / light code is the same as for a path level.
    zones: [{
      id: "hub", name: "The Hub",
      sky: { zenith: 0x3c3e46, mid: 0x6a6c74, horizon: 0x9a9ca3, glow: 0xc8c8cc },
      fog: { near: 60, far: 260 },
      light: { sky: 0xe6e8f0, ground: 0x55565c, fill: 1.3, sun: 0xffffff, sunPower: 1.6 },
    }],
  },

  // The open sea: endless ocean under a clear afternoon sky, no land.
  // A practice ground: monsters roam out here wherever she goes.
  ocean: {
    name: "Open Sea",
    description: "Endless open water under a clear sky, and things that don't belong here. Room to practise.",
    kind: "ocean",
    seed: 21,
    spawn: { x: 0, z: 0 },
    portal: { name: "Open Sea", color: 0x3fb0e0, unlocked: true },   // open from the start, for now
    sunDir: [-0.35, 0.22, -1],        // fairly low, ahead: a long glittering path on the water
    bounds: { ceiling: 160 },         // height limit; no radius: endless
    map: { range: 400, grid: 100 },
    // Placeholder monsters (rock creatures) until the sea gets its own.
    spawns: {
      max: 10, near: 160, far: 420, gone: 700, every: [3, 7],
      types: [{ type: "drifter", weight: 4 }, { type: "golem", weight: 1 }],
    },

    // The swell: up to 8 waves added together, each rolling its own way.
    //   amp     height either side of sea level
    //   length  crest to crest
    //   dir     the way it rolls, in degrees: 0 = toward -z (ahead), 90 = toward +x
    //   speed   × the natural speed for that length (longer waves are faster)
    //   sharp   0 = smooth rolling sine; higher = peaked crests and flat
    //           troughs (choppy). Around 0.5–2.
    // Uneven lengths and spread-out directions keep it from looking like a
    // grid; keep each length long next to its amp × (1 + sharp) or the
    // crests get too steep.
    water: {
      level: 0,
      waves: [
        { amp: 1.1, length: 74, dir: 12, sharp: 0.8 },
        { amp: 0.7, length: 43, dir: -31, sharp: 1.2 },
        { amp: 0.45, length: 29, dir: 47, sharp: 1.4 },
        { amp: 0.28, length: 19.3, dir: -68, sharp: 1.5 },
        { amp: 0.17, length: 12.7, dir: 101, sharp: 1.5 },
        { amp: 0.1, length: 8.3, dir: -12, sharp: 1.2 },
        { amp: 0.06, length: 5.9, dir: 163, sharp: 1 },
      ],
      ripples: 1,                     // fine sparkle near her (light only, no height); 0 = glassy
      deep: 0x06243a, shallow: 0x177186, foam: 0xdfeef2,
    },

    zones: [{
      id: "sea", name: "Open sea",
      sky: { zenith: 0x1f4f92, mid: 0x5d93c6, horizon: 0xbcd6e4, glow: 0xffe4b0 },
      fog: { near: 140, far: 820 },   // a soft haze where sea meets sky
      light: { sky: 0xcfe2ff, ground: 0x1d4a64, fill: 1.1, sun: 0xfff0d8, sunPower: 2.8 },
    }],
  },
};
