// =====================================================================
// Levels: each place she can be, described as data. The game builds
// whichever level it's given from its definition: the ground, the sky
// and light, what's scattered over it, and where she can go.
//
// Kinds of level (`kind`):
//   "open"    an open zone to roam
//   "guided"  a narrower story area that leads her along (none yet)
//
// Positions are in world units: x to the right of the spawn view, z
// toward the camera (she starts facing -z), y up. Distances in rings are
// measured from the world's centre (0, 0).
//
// To add a level: add an entry here, then load it with loadLevel("id")
// (world/world.js).
//
// Scatter is random but repeatable: everything comes from the level's
// `seed`, so a level looks the same every time it loads.
// =====================================================================
export const LEVELS = {
  desert: {
    name: "Red desert",
    description: "The test ground: rolling rust dunes under a low sunset, boulders and rock stacks to fly round, a ring of mesas at the edge.",
    kind: "open",
    seed: 1337,                       // drives all of its random scenery
    spawn: { x: 0, z: 0 },            // where she starts, on the ground

    // Sky dome colours, top to bottom, and the low sun's direction (it also
    // sets where the sunlight and shadows come from).
    sky: {
      zenith: 0x1d2150,               // indigo overhead
      mid: 0x7a3c66,                  // mauve
      horizon: 0xe8834f,              // dusty orange; the fog fades to this too
      glow: 0xffc27a,                 // the sun's halo
      sunDir: [0.3, 0.12, -1],        // low in the sky, ahead of spawn
    },
    fog: { near: 50, far: 420 },      // distance where fog starts / where it's solid
    light: {
      sky: 0xffa07a, ground: 0x4a2418, fill: 1.0,  // ambient fill: peach from above, rust bounced up
      sun: 0xff9a5c, sunPower: 3.0,                // the warm low sun
    },

    // Ground: a square of rolling height, coloured by height and slope.
    terrain: {
      size: 900, segments: 300,       // world units across, grid cells across (3 units each)
      dunes: { scale: 0.01, octaves: 4, height: 24 },  // big rolling dunes (±height/2)
      lumps: { scale: 0.08, height: 2 },               // small lumps on top
      rim: { from: 190, to: 380, height: 70 },         // the ground rises toward the edge, hiding it
      colors: {
        low: 0xc0703f,                // sandy rust in the lows…
        high: 0x9a4424,               // …deeper rust up high
        steep: 0x6e4636,              // grey-brown rock on steep slopes
        lowAt: -8, highAt: 12,        // heights the low → high blend runs between
      },
    },

    // Where she can go: an invisible circular wall and a height limit.
    bounds: { radius: 165, ceiling: 120 },

    // Scenery scattered in rings round the centre ([from, to] distances).
    scatter: {
      rockColors: [0x8b3a1e, 0xa0522d, 0x7a3b22, 0x5e2c1a, 0x6b4a3a, 0xb5653a],
      boulders: { count: 220, ring: [6, 165] },  // mostly small, a few big; destructible
      hoodoos: { count: 30, ring: [18, 150] },   // stacked rock columns with a wide cap; destructible
      pebbles: { count: 4000, ring: [1, 150] },  // tiny loose rocks, just for looks
      mesas: { count: 16, ring: [200, 280] },    // flat-topped towers far out, against the sky
    },
  },
};
