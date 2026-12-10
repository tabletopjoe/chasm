// =====================================================================
// The player character's body: a generic low-poly figure built from
// simple shapes, arranged as a "rig" — a tree of pivot Groups placed at
// the joints (shoulders, elbows, hips, knees). Rotating a pivot swings
// everything below it, exactly like a real skeleton. The character faces
// -Z (away from the camera). Her feet are at the mesh's origin.
//
//    mesh (at feet, turns with yaw)
//     └ rig (at hip height — leaning/banking pivots around here)
//        ├ torso ─ head
//        │       ├ shoulderL ─ elbowL ─ wristL      (same for R)
//        ├ hipL ─ kneeL                            (same for R)
//
// buildCharacter() builds her and fills in the exported `character`
// object; animation lives in animate.js. Held items (the sword) are
// attached by the `equip` callback, so the body doesn't know about them.
//
// Armour is reflective cherry-red crystal: each piece gets a shade from
// CHERRY (drawn from its own seeded sequence, so shades don't shift if
// scenery changes). NOTE: the order pieces are built in matters — moving
// or adding an armor() call shifts the shade of every later piece.
// =====================================================================
import * as THREE from "three";
import { smoothstep, mulberry32 } from "../core/math.js";
import { CHAR_SCALE, HIP_Y } from "./config.js";

// Armor palette: reflective cherry reds, darkest to lightest.
export const CHERRY = [0x6e0820, 0x8e0c28, 0xa8102f, 0xc0173a, 0xd6284b, 0xe8476a];

// Filled in by buildCharacter().
export const character = {
  mesh: null,         // the whole figure (Group at her feet)
  rig: null,          // pivot at hip height
  joints: {},         // name → pivot Group (torso, head, shoulderL, elbowL, wristL, fingersL, hipL, kneeL, … sword)
  hairStrands: [],    // pivots at each crystal hair strand's root
  armorMats: [],      // her armour's cherry shades (shared by every armour piece), e.g. to make it glow
};

// `envMap`: the sky reflection for the armour (world.envMap).
// `equip(kit)`: called once the body is built, before its parts are
// merged, to attach held items. kit = { joints, part, shard, armor, pivot, MAT, envMap }.
export function buildCharacter(envMap, equip) {
  // ---- Armor palette: reflective cherry reds. Each armor piece gets one of
  //      these shades, so the suit reads as many separate crystal facets
  //      rather than one painted shell (first step toward the lattice). ----
  const armorMats = CHERRY.map((hex) => new THREE.MeshPhysicalMaterial({
    color: hex,
    metalness: 0.4,           // partly metallic: tints reflections red
    roughness: 0.14,          // smooth = sharp reflections
    iridescence: 0.35,        // thin-film shimmer: hue shifts slightly with viewing angle, like cut crystal
    iridescenceIOR: 1.5,
    clearcoat: 1,             // a glassy varnish layer on top — the "crystal" sheen
    clearcoatRoughness: 0.08,
    envMap, envMapIntensity: 1.3,
    emissive: hex, emissiveIntensity: 0.1, // a faint inner glow so she never goes black when backlit
    flatShading: true,        // hard facet edges
  }));
  const armorRand = mulberry32(7); // its own seed, so armor shades don't shift if scenery changes
  const armor = (rnd = armorRand) => armorMats[Math.floor(rnd() * armorMats.length)];
  // Crystals added after the rest of her armor draw from their own
  // sequence, so adding them doesn't shift any earlier piece's shade.
  const accentRand = mulberry32(71);

  const MAT = {
    suit:  new THREE.MeshStandardMaterial({ color: 0x221c26, roughness: 0.65, flatShading: true }), // dark plum-black bodysuit
    trim:  new THREE.MeshStandardMaterial({ color: 0x15111a, roughness: 0.8, flatShading: true }),
    glow:  new THREE.MeshStandardMaterial({ color: 0x66e0ff, emissive: 0x33c0ff, emissiveIntensity: 2.5 }),
  };

  // Crystal edges: armor pieces get thin bright lines along their sharper
  // facet edges (EdgesGeometry keeps only edges where faces meet at more
  // than ~28°), so the facets catch the light like cut crystal.
  const EDGE_MAT = new THREE.LineBasicMaterial({ color: 0xffb0c4, transparent: true, opacity: 0.45 });
  function part(geo, mat, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    if (armorMats.includes(mat)) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), EDGE_MAT));
    return m;
  }
  // Nudge every corner of a shape a little, so its faces become irregular
  // facets — like a cut crystal instead of a perfect primitive.
  function crystalize(geo, amount = 0.12, rnd = armorRand) {
    const p = geo.attributes.position, v = new THREE.Vector3(), moved = new Map();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
      if (!moved.has(key)) moved.set(key, 1 + (rnd() - 0.5) * amount);
      v.x *= moved.get(key); v.z *= moved.get(key); // push in/out sideways only, keeps lengths right
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
  }
  // A crystal shard: a stretched octahedron (two pyramids base to base).
  const shard = (w, h, d, rnd = armorRand) => crystalize(new THREE.OctahedronGeometry(1, 0).scale(w, h, d), 0.25, rnd);

  // A crystal cluster: several shards growing out of one spot, fanned around
  // a direction `dir`. The first shard points straight out and is longest;
  // the rest tilt away by up to `spread` radians at random spins. `rnd`:
  // which random sequence it draws its shapes and shades from.
  const UP = new THREE.Vector3(0, 1, 0);
  // A ring of shoulder-style crystals all the way round a joint, swept
  // along the limb (each points up or down it, tilted a little outward).
  // Sizes range from small to long (skewed toward small). `fold`: which
  // side the joint bends toward (z, -1 front / +1 back); crystals there
  // stay short so they don't stab through the limb when it bends. `along`:
  // which way most point (1 up the limb, -1 down it; every third goes the
  // other way). `inner` (0 … 1) shortens the ones on the inner side (toward
  // her middle), where they'd clip the other leg or her side. `s` mirrors
  // left/right.
  function jointRing(parent, s, { y, r, count, len: [lo, hi], fold, tilt = 0.35, along = 1, inner = 1 }) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (accentRand() - 0.5) * 0.4;   // round the joint, a little uneven
      const ox = Math.sin(a), oz = Math.cos(a);                           // outward direction at this spot
      const inFold = Math.max(0, oz * fold);                              // 1 = right in the crook
      const len = (lo + accentRand() ** 2 * (hi - lo)) * (1 - 0.65 * inFold) * (1 - (1 - inner) * Math.max(0, -ox));
      const up = i % 3 !== 0 ? along : -along;                            // most point one way along the limb, some the other
      const yy = y + (accentRand() - 0.5) * 0.03 + up * 0.008;
      crystalCluster(parent, s * ox * r, yy, oz * r, [s * ox * tilt, up, oz * tilt], 1 + Math.floor(accentRand() * 2), len, 0.3, 0.46, accentRand);
    }
  }
  function crystalCluster(parent, x, y, z, dir, count, len, spread = 0.55, thick = 0.22, rnd = armorRand) {
    const root = pivot(parent, x, y, z);
    root.quaternion.setFromUnitVectors(UP, new THREE.Vector3(...dir).normalize());
    for (let i = 0; i < count; i++) {
      const h = i === 0 ? len : len * (0.45 + rnd() * 0.4);
      const stem = pivot(root, 0, 0, 0);
      // Euler order YXZ: tilt away from the cluster axis (X), then spin around it (Y).
      if (i > 0) stem.rotation.set(spread * (0.4 + rnd() * 0.6), rnd() * Math.PI * 2, 0, "YXZ");
      stem.add(part(shard(h * thick, h, h * thick * 0.8, rnd), armor(rnd), 0, h * 0.8, 0));
    }
    return root;
  }
  // A limb segment that hangs DOWN from its joint (so the pivot is at the top end).
  function limb(len, rTop, rBot, mat, faceted = false) {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, 6);
    if (faceted) crystalize(g);
    g.translate(0, -len / 2, 0);
    return part(g, mat);
  }
  function pivot(parent, x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }

  const playerMesh = new THREE.Group();
  playerMesh.scale.setScalar(CHAR_SCALE);
  const rig = pivot(playerMesh, 0, HIP_Y, 0);
  const joints = {}; // name → pivot Group, for animation

  // ---- Shaped body parts with LatheGeometry: give it a list of radii (an
  //      outline, like the side view of a vase) and it spins that outline
  //      around the vertical axis. Few segments (6–8) keeps it faceted. ----

  // A limb hanging DOWN from its joint, radii listed from the joint downward.
  function shapedLimb(len, radii, mat, faceted = false, segments = 8) {
    const pts = [new THREE.Vector2(0, -len)];               // closed bottom tip
    for (let i = radii.length - 1; i >= 0; i--) {           // lathe wants bottom → top
      pts.push(new THREE.Vector2(radii[i], -len * i / (radii.length - 1)));
    }
    pts.push(new THREE.Vector2(0, 0));                      // closed top
    const g = new THREE.LatheGeometry(pts, segments);
    if (faceted) crystalize(g);
    return part(g, mat);
  }
  // A body section from an outline of [radius, height] pairs (bottom → top),
  // flattened front-to-back by `depth` so it's an oval, not a round tube.
  function shapedBody(outline, mat, depth = 0.72, segments = 8) {
    const g = new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)), segments);
    g.scale(1, 1, depth);
    return part(g, mat);
  }

  // The torso / waist / hip pieces get chosen shades rather than random
  // ones: a mix of mid and dark cherry with light accents, like the rest of
  // her armor. Indices into CHERRY: 0 #6e0820 (darkest) … 5 #e8476a
  // (lightest). (Each piece still draws a random shade first and ignores
  // it, so every other armor piece keeps the colour it had.)
  const SHADE = {
    cuirass: 3,        // #c0173a  chest shell and breastplates
    hipGuard: 2,       // #a8102f  hip guard and seat
    faulds: [1, 4, 1], // #8e0c28 / #d6284b  waist bands, dark-light-dark
    hipPlates: 1,      // #8e0c28  crystal flares at the hips
    belt: 5,           // #e8476a  belt crystal: a bright accent
  };
  const shade = (k) => armorMats[k];

  // Torso: one continuous hourglass — hips, narrow waist, ribcage, bust,
  // sloping shoulders. Heights are relative to the hip joint.
  const TORSO_SCALE = 0.88; // shrink the torso shapes without shrinking head/arms
  const torso = joints.torso = pivot(rig, 0, 0, 0);
  const torsoShape = pivot(torso, 0, 0, 0);
  torsoShape.scale.setScalar(TORSO_SCALE);
  // A human torso rather than a round balloon: the lathe outline is
  // reshaped per height — flatter front-to-back up through the chest
  // (TORSO_DEPTH, depth / width) and squarer in cross-section across the
  // ribcage and shoulders (TORSO_SQUARE: superellipse exponent, 2 = oval,
  // higher = boxier). Both are [height, value] keys, eased between.
  const TORSO_DEPTH = [[-0.08, 0.72], [0.1, 0.72], [0.25, 0.78], [0.35, 0.74], [0.45, 0.69], [0.55, 0.6], [0.64, 0.62]];
  const TORSO_SQUARE = [[-0.08, 2.1], [0.1, 2.0], [0.3, 2.0], [0.44, 2.3], [0.53, 2.45], [0.6, 2.15], [0.64, 2.0]];
  const keyAt = (keys, y) => {
    if (y <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [y1, v1] = keys[i];
      if (y <= y1) { const [y0, v0] = keys[i - 1]; return v0 + (v1 - v0) * smoothstep(y, y0, y1); }
    }
    return keys[keys.length - 1][1];
  };
  // `smooth` > 0 runs the outline through a spline with that many points
  // (a dense, smooth shell that can be sculpted); otherwise the corners
  // are used as given (few, faceted rings). `sculpt(v)` may then move each
  // vertex (body space, after the depth/squareness reshaping).
  // `smooth` may instead be a list of heights: the smooth outline is then
  // sampled at just those heights (closed at both ends), so a few
  // well-placed rings keep the silhouette while staying low-poly.
  function torsoBody(outline, mat, segments, smooth = 0, sculpt = null) {
    let pts = outline.map(([r, y]) => new THREE.Vector2(r, y));
    if (Array.isArray(smooth)) {
      const dense = new THREE.SplineCurve(pts).getPoints(400).filter(q => q.x > 1e-4);
      const at = (h) => {
        const j = dense.findIndex(q => q.y >= h), i = j < 0 ? dense.length - 1 : Math.max(1, j);
        const a = dense[i - 1], b = dense[i], t = b.y > a.y ? Math.min(1, Math.max(0, (h - a.y) / (b.y - a.y))) : 0;
        return new THREE.Vector2(a.x + (b.x - a.x) * t, h);
      };
      pts = [pts[0], ...smooth.map(at), pts[pts.length - 1]];
    } else if (smooth) pts = new THREE.SplineCurve(pts).getPoints(smooth);
    // `segments` may also be a list of angles (degrees from the front
    // centre, 0 … 180) for one side, mirrored to the other: columns of
    // vertices placed where the shape needs them instead of evenly.
    const cols = Array.isArray(segments) ? [...segments.slice(1).reverse().map(d => -d), ...segments] : null;
    const g = new THREE.LatheGeometry(pts, cols ? cols.length - 1 : segments);
    const p = g.attributes.position, v = new THREE.Vector3();
    if (cols) for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getZ(i)), phi = Math.PI + cols[Math.floor(i / pts.length)] * Math.PI / 180;
      p.setX(i, Math.sin(phi) * r); p.setZ(i, Math.cos(phi) * r);
    }
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), n = keyAt(TORSO_SQUARE, y);
      const f = Math.pow(Math.pow(Math.abs(Math.cos(a)), n) + Math.pow(Math.abs(Math.sin(a)), n), -1 / n);
      v.set(x * f, y, z * f * keyAt(TORSO_DEPTH, y));
      if (sculpt) sculpt(v);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return part(g, mat);
  }
  torsoShape.add(torsoBody([
    [0, -0.08], [0.12, -0.08], [0.155, -0.03], [0.172, 0.03], [0.168, 0.09],  // hips
    [0.135, 0.15], [0.1, 0.2], [0.088, 0.25],                               // narrow waist
    [0.1, 0.3], [0.112, 0.35], [0.127, 0.41], [0.139, 0.46], [0.146, 0.5],   // ribcage widening up to the chest
    [0.148, 0.53], [0.125, 0.565], [0.095, 0.585], [0.07, 0.603], [0.045, 0.622], [0, 0.63], // shoulders, trapezius slope to the neck
  ], MAT.suit, 16));
  // Cuirass: one sculpted shell from the waist to the collar, in a light
  // cherry shade (SHADE.cuirass), shaped like a woman's armour:
  //  - it tapers in hard from the chest to a narrow waist, where its lower
  //    edge dips to a shallow point at the front (CUIRASS.dip) over the
  //    faulds, instead of ending in a flat rim;
  //  - rounded shoulders falling in a gentle trapezius slope to a collar
  //    around the neck;
  //  - the breastplates are part of the same forged shell (BUST): two
  //    broad, shallow domes raised out of the front, rising in a long slope
  //    from the upper chest to the peak, with a crisp underline below and a
  //    natural valley between them.
  const CUIRASS = {
    dip: 0.032,                     // how far the lower edge points down at the front
    chestIn: 0.016,                 // how far the upper chest (between collar and breastplates) slopes back in
    size: [1.14, 1.06],             // the whole shell scaled up: girth (width and depth), height
    centre: 0.45,                   // height it scales about (her chest), so it stays seated
    // Low-poly, to match the limbs: a few rings, each at a height that
    // carries the shape (lower edge, waist, breastplate underline, peak
    // and top, shoulder, trapezius, collar), and few sides around.
    rings: [0.25, 0.31, 0.37, 0.397, 0.426, 0.455, 0.493, 0.525, 0.548, 0.585, 0.615, 0.638],
    // Columns (degrees from the front centre): the valley between the
    // breastplates, each peak (~34°, see BUST.x) with a slope either
    // side, then sparser round the sides and back.
    sides: [0, 17, 34, 51, 68, 90, 118, 150, 180],
  };
  const BUST = {
    x: 0.088, y: 0.455,             // each peak's centre (body space): set well apart, toward the sides
    w: 0.081,                       // half-width
    up: 0.093, down: 0.058,         // how far each rises above the peak / falls below it to the underline
    depth: 0.062,                   // how far each stands out of the shell
    under: 0.25,                    // underline crispness (lower = sharper edge below; 2 = soft like the top)
  };
  const cuirass = torsoBody([
    [0, 0.25], [0.097, 0.25], [0.108, 0.3], [0.124, 0.36], [0.142, 0.42], [0.152, 0.47], [0.156, 0.51],  // waist up to the chest
    [0.16, 0.535], [0.155, 0.553], [0.14, 0.569], [0.115, 0.585], [0.088, 0.599], [0.066, 0.613],       // rounded shoulders, trapezius
    [0.054, 0.627], [0.05, 0.638], [0, 0.638],                                                          // collar
  ], (armor(), shade(SHADE.cuirass)), CUIRASS.sides, CUIRASS.rings, (v) => {
    const len = Math.hypot(v.x, v.z) || 1, front = Math.max(0, -v.z / len);
    // Lower edge: pointed down at the front, flaring a touch over the faulds.
    const low = 1 - smoothstep(v.y, 0.25, 0.33);
    if (low > 0) {
      const k = front * front * low;
      v.y -= CUIRASS.dip * k;
      v.x *= 1 + 0.04 * k; v.z *= 1 + 0.04 * k;
    }
    // Upper chest: sloping back in from the breastplates to the collar.
    if (v.z < 0) v.z += CUIRASS.chestIn * front * front * smoothstep(v.y, 0.49, 0.56) * (1 - smoothstep(v.y, 0.6, 0.635));
    // Breastplates: raised out of the front of the shell.
    if (v.z < 0) {
      let b = 0;
      // Across × up/down profiles multiplied: a broad, squarish footprint
      // rather than a round one.
      for (const s of [-1, 1]) {
        const dx = (v.x - s * BUST.x) / BUST.w, dy = v.y - BUST.y, ty = dy / (dy > 0 ? BUST.up : BUST.down);
        if (dx * dx < 1 && ty * ty < 1) b = Math.max(b, (1 - dx * dx) ** 2 * Math.pow(1 - ty * ty, dy > 0 ? 2 : BUST.under));
      }
      v.z -= BUST.depth * b * front;
    }
  });
  // Its facet jitter uses its own random numbers, and the shared sequence is
  // advanced by as many as the old shell + plates used (364), so every
  // other armor piece keeps its colour and facets.
  crystalize(cuirass.geometry, 0.03, mulberry32(4242));
  for (let i = 0; i < 364; i++) armorRand();
  // Flat-shaded: every facet catches the light on its own, like cut
  // crystal, which also shows the breastplates' form from the front.
  cuirass.material = cuirass.material.clone();
  cuirass.material.flatShading = true;
  cuirass.scale.set(CUIRASS.size[0], CUIRASS.size[1], CUIRASS.size[0]);
  cuirass.position.y = CUIRASS.centre * (1 - CUIRASS.size[1]);
  cuirass.clear(); // facet edge lines redrawn on the jittered shape
  cuirass.add(new THREE.LineSegments(new THREE.EdgesGeometry(cuirass.geometry, 28), EDGE_MAT));
  torsoShape.add(cuirass);
  for (const s of [-1, 1]) {
    // Hip plates: angular crystal flares at the hips (see SHADE).
    const hp = part(shard(0.035, 0.08, 0.06), (armor(), shade(SHADE.hipPlates)), s * 0.16, 0.02, 0);
    hp.rotation.z = -s * 0.25;
    torsoShape.add(hp);
  }
  torsoShape.add(part(shard(0.05, 0.045, 0.028), (armor(), shade(SHADE.belt)), 0, 0.08, -0.12));               // belt crystal
  // Faulds: three overlapping crystal bands around the waist, each a short
  // open lathe ring hugging the body outline at its height (see SHADE).
  [[0.12, 0.155, 0.138], [0.168, 0.13, 0.106], [0.212, 0.104, 0.094]].forEach(([y0, r0, r1], k) => {
    const band = shapedBody([[r0, y0], [r1 + 0.004, y0 + 0.045], [r1 - 0.01, y0 + 0.055]], (armor(), shade(SHADE.faulds[k])), 0.75, 10);
    crystalize(band.geometry, 0.06);
    torsoShape.add(band);
  });
  // Hip guard: a faceted cherry-crystal shell over the hips and pelvis,
  // just outside the body outline (a smooth outline through the points,
  // light facet jitter), in the same shade as the seat (see SHADE).
  const HIP_OUTLINE = [[0.11, -0.09], [0.152, -0.045], [0.178, 0.02], [0.18, 0.08], [0.166, 0.125]];
  // Low-poly like the cuirass and limbs (LOW_POLY: sides, rings). The hip
  // guard and seat jitter their facets with their own random numbers and
  // advance the shared sequence by what the old dense versions used (375,
  // 430 each), so every other armor piece keeps its colour.
  const LOW_POLY = { hipGuard: [14, 6], seat: [12, 8] };
  const hipGeo = new THREE.LatheGeometry(
    new THREE.SplineCurve(HIP_OUTLINE.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(LOW_POLY.hipGuard[1]), LOW_POLY.hipGuard[0]);
  hipGeo.scale(1, 1, 0.75);
  crystalize(hipGeo, 0.03, mulberry32(4243));
  for (let i = 0; i < 375; i++) armorRand();
  const hipGuard = part(hipGeo, (armor(), shade(SHADE.hipGuard)));
  hipGuard.material = hipGuard.material.clone();
  hipGuard.material.side = THREE.DoubleSide; // its open bottom rim can show from low angles
  torsoShape.add(hipGuard);
  // Seat: two clear, round buttocks in the same cherry crystal, each its
  // own sculpted shape partly sunk into the hip guard so it grows out of
  // it: fuller and heavier low down, tucked under at the bottom, flattening
  // up into the small of the back, and pressed flat on the inner side so
  // the two meet in a cleft. Tilted so the lower curve sits further back,
  // and turned slightly outward. (Sphere space: +Z back, +X her right.)
  const SEAT = {
    size: [0.115, 0.125, 0.082],   // half-width, half-height, half-depth
    x: 0.072, y: 0.01, z: 0.066,   // where each sits (body space; +Z back): tops level with the hip guard's top edge,
                                   // inner edges nearly touching, deep enough to merge into the hip guard
    tilt: -0.2, turn: 0.12,        // lower curve back; faces turned slightly outward
  };
  const seatRand = mulberry32(4244);
  for (const s of [-1, 1]) {
    const g = new THREE.SphereGeometry(1, ...LOW_POLY.seat), p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      if (v.y < 0) v.z *= 1 + 0.18 * -v.y;                            // fuller low down
      if (v.y > 0.45) v.z *= 1 - 0.6 * (v.y - 0.45);                 // flattening up into the small of the back
      if (v.z < 0) v.z *= 0.55;                                       // flat where it meets the body
      if (v.x * -s > 0.35) v.x = -s * (0.35 + (v.x * -s - 0.35) * 0.35); // pressed flat on the inner side: the cleft
      p.setXYZ(i, v.x * SEAT.size[0], v.y * SEAT.size[1], v.z * SEAT.size[2]);
    }
    g.computeVertexNormals();
    crystalize(g, 0.025, seatRand);
    for (let i = 0; i < 430; i++) armorRand();
    const cheek = part(g, hipGuard.material, s * SEAT.x, SEAT.y, SEAT.z);
    cheek.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 28), EDGE_MAT)); // facet lines like the rest of her armor
    cheek.rotation.set(SEAT.tilt, s * SEAT.turn, 0);
    torsoShape.add(cheek);
  }
  // (No crystals on the back for now; the cuirass is smooth there.)

  // Head: one lathe outline from neck to crown — slim neck, narrow chin,
  // jaw widening to cheekbones, temples, rounded crown — deeper front-to-back
  // than wide, like a real skull. A visor stripe and a frozen crystal ponytail.
  const head = joints.head = pivot(torso, 0, 0.62 * TORSO_SCALE, 0);
  head.add(shapedBody([[0, -0.01], [0.04, -0.01], [0.036, 0.03], [0.034, 0.06], [0, 0.07]], MAT.suit, 1, 8)); // neck
  // headShape scales the skull, visor and cheek guards: narrower (x) and a
  // bit smaller overall, pivoting at the neck so the head stays seated.
  const headShape = pivot(head, 0, 0, 0);
  headShape.scale.set(0.84, 0.9, 0.9);
  const skull = shapedBody([
    [0, 0.045], [0.026, 0.05],                 // chin
    [0.05, 0.075], [0.066, 0.105],             // jaw
    [0.078, 0.14], [0.082, 0.175],             // cheekbones, temples
    [0.078, 0.21], [0.062, 0.245], [0.032, 0.265], [0, 0.27], // crown
  ], armor(), 1.15, 12);
  crystalize(skull.geometry, 0.06);
  skull.position.z = -0.008; // face sits a hair forward of the neck
  headShape.add(skull);
  // Visor: an open curved band (a slice of a cylinder) that wraps around the
  // front of the face, instead of a flat bar. theta = π is straight ahead (-Z).
  const visorGeo = new THREE.CylinderGeometry(0.084, 0.082, 0.026, 16, 1, true, Math.PI - 1.1, 2.2);
  visorGeo.scale(1, 1, 1.15);
  const visor = part(visorGeo, new THREE.MeshStandardMaterial({
    color: 0x66e0ff, emissive: 0x33c0ff, emissiveIntensity: 2.5, side: THREE.DoubleSide,
  }), 0, 0.165, -0.008);
  headShape.add(visor);
  for (const s of [-1, 1]) {
    const cheek = pivot(headShape, s * 0.07, 0.11, -0.02);
    cheek.rotation.set(1.25, 0, -s * 0.35);                      // lie back along the jaw
    cheek.add(part(shard(0.012, 0.05, 0.022), armor(), 0, 0.04, 0));
  }
  // Windswept crystal hair: no tie or ponytail. Shards grow from all over
  // the scalp — crown, hairline, sides and back — and ALL point the same
  // way, up and back, like hair caught in a gust and frozen solid. Each
  // strand sits on its own pivot at its root (collected in hairStrands),
  // so animation can tilt them all back together without lifting the
  // roots off the head: a sway in a hover, swept flatter at speed.
  // HAIR_LEN scales every strand's length; HAIR_DIR is the "wind"
  // direction (+Y up, +Z back). The strands also lean in toward
  // HAIR_POINT (head space, up and behind the crown) so their tips gather
  // to a point; HAIR_CONVERGE is how much (0 = all parallel, 1 = every
  // strand aims straight at the point).
  const HAIR_LEN = 1, HAIR_DIR = [0, 1, 0.9];
  const HAIR_POINT = new THREE.Vector3(0, 0.34, 0.11), HAIR_CONVERGE = 0.55;
  const hairWind = new THREE.Vector3(...HAIR_DIR).normalize();
  const hairStrands = [];
  {
    // The skull's outline (radius at each height), as in `skull` above.
    const outline = [[0.078, 0.14], [0.082, 0.175], [0.078, 0.21], [0.062, 0.245], [0.032, 0.265], [0, 0.27]];
    const radiusAt = (y) => {
      for (let i = 1; i < outline.length; i++) {
        const [r0, y0] = outline[i - 1], [r1, y1] = outline[i];
        if (y <= y1) return r0 + (r1 - r0) * (y - y0) / (y1 - y0);
      }
      return 0;
    };
    const S = headShape.scale;
    // Rows of roots from crown down to nape: [height, how far around the
    // head from the back (radians; π = all the way round to the front),
    // number of strands, strand length].
    for (const [y, arc, n, len] of [
      [0.262, Math.PI, 6, 0.042],
      [0.245, Math.PI, 9, 0.048],
      [0.218, 2.0, 8, 0.05],
      [0.185, 1.3, 6, 0.046],
      [0.15, 0.8, 4, 0.036],
    ]) {
      const r = radiusAt(y) * 0.92; // just inside the surface, so roots are buried
      for (let k = 0; k < n; k++) {
        // θ = 0 at the back (+Z), ±arc around toward the face (-Z).
        const th = arc >= Math.PI ? ((k + 0.5) / n) * Math.PI * 2 : -arc + (2 * arc * k) / Math.max(1, n - 1);
        const x = r * Math.sin(th) * S.x;
        const z = (r * 1.15 * Math.cos(th) - 0.008) * S.z;
        const root = pivot(head, x, y * S.y, z);
        const aim = pivot(root, 0, 0, 0);
        const toPoint = HAIR_POINT.clone().sub(root.position).normalize();
        const dir = hairWind.clone().lerp(toPoint, HAIR_CONVERGE);
        dir.x += (armorRand() - 0.5) * 0.08; // a little unevenness, so it isn't combed
        dir.y += (armorRand() - 0.5) * 0.08;
        dir.z += (armorRand() - 0.5) * 0.1;
        aim.quaternion.setFromUnitVectors(UP, dir.normalize());
        const h = len * HAIR_LEN * (0.8 + armorRand() * 0.4);
        aim.add(part(shard(h * 0.26, h, h * 0.2), armor(), 0, h * 0.8, 0));
        hairStrands.push(root);
      }
    }
  }

  // Arms: long and slender, set close to the body. ARM_THIN scales the
  // thickness of every arm piece (1 = original), leaving lengths alone.
  const ARM_THIN = 0.8;
  const thin = (radii) => radii.map(r => r * ARM_THIN);
  for (const [side, s] of [["L", -1], ["R", 1]]) {
    const shoulder = joints["shoulder" + side] = pivot(torso, s * 0.178 * TORSO_SCALE, 0.555 * TORSO_SCALE, 0);
    // Shoulder: a faceted crystal cap rounding out the deltoid, covered in
    // small, fairly broad crystals growing densely over it (no plates),
    // each cluster pointing its own way — up, out, forward, back — so
    // they read as grown, not combed.
    const SH = 0.75;                                                     // shoulder size (1 = original)
    const CRYSTAL_SIZE = 1.3;                                            // shoulder crystals' overall size (width keeps pace with length)
    shoulder.add(part(crystalize(new THREE.IcosahedronGeometry(1, 1).scale(0.062 * SH, 0.055 * SH, 0.06 * SH), 0.1), armor(), s * 0.012 * SH, 0.0, 0));
    for (const [ox, oy, oz, n, len, dir] of [ // position, shards, length, direction (x = outward)
      [0.0, 0.04, -0.02, 3, 0.034, [0.2, 0.8, -1]],      // top, raking back
      [0.02, 0.045, 0.02, 3, 0.038, [0.5, 1, 0.8]],     // top, leaning forward and out
      [0.045, 0.025, -0.005, 3, 0.03, [1, 0.35, -0.2]], // outer edge, jutting out
      [0.055, -0.01, 0.025, 2, 0.024, [0.8, -0.3, 1]],  // low front, out, forward and a little down
      [0.05, -0.005, -0.03, 2, 0.022, [0.7, 0.1, -1]],  // low back, out and back
      [-0.015, 0.035, 0.035, 2, 0.026, [-0.5, 0.9, 1]],  // inner front, toward the collar
    ]) {
      crystalCluster(shoulder, s * ox * SH, oy * SH, oz * SH, [s * dir[0], dir[1], dir[2]], n, len * SH * CRYSTAL_SIZE, 0.8, 0.46);
    }
    shoulder.add(shapedLimb(0.3, thin([0.046, 0.05, 0.047, 0.042, 0.037]), MAT.suit));
    const rerebrace = shapedLimb(0.235, thin([0.051, 0.054, 0.05, 0.044]), armor(), true);            // upper-arm shell, down to just above the elbow
    rerebrace.position.y = -0.045;
    shoulder.add(rerebrace);
    const elbow = joints["elbow" + side] = pivot(shoulder, 0, -0.3, 0);
    elbow.add(part(new THREE.IcosahedronGeometry(0.038 * ARM_THIN, 0), armor()));                               // elbow joint
    elbow.add(shapedLimb(0.27, thin([0.037, 0.043, 0.04, 0.034, 0.028, 0.025]), armor(), true));                        // gauntlet
    crystalCluster(elbow, 0, -0.005, 0.03 * ARM_THIN, [0, 1, 0.45], 2, 0.03, 0.25);                            // elbow spike (up and back)
    crystalCluster(elbow, s * 0.035 * ARM_THIN, -0.13, 0.005, [s * 0.3, 1, 0.05], 3, 0.038, 0.25, 0.18);        // forearm blades
    // Shoulder-style crystals all round the elbow, swept along the arm.
    jointRing(elbow, s, { y: -0.005, r: 0.034 * ARM_THIN, count: 16, len: [0.012, 0.045], fold: -1 }); // she bends it forward
    elbow.add(part(crystalize(new THREE.CylinderGeometry(0.036 * ARM_THIN, 0.032 * ARM_THIN, 0.035, 8), 0.12), armor(), 0, -0.25, 0)); // wrist cuff
    const wrist = joints["wrist" + side] = pivot(elbow, 0, -0.27, 0);                                // hand pivot
    wrist.add(part(new THREE.BoxGeometry(0.03, 0.065, 0.055), MAT.trim, 0, -0.035, 0));             // palm
    const fingers = part(new THREE.BoxGeometry(0.026, 0.055, 0.05), MAT.trim, 0, -0.09, -0.008);
    fingers.rotation.x = 0.35;                                                                       // relaxed curl
    wrist.add(fingers);
    joints["fingers" + side] = fingers;                                                              // opened flat for the beam
    wrist.add(part(shard(0.012, 0.022, 0.012), armor(), 0, -0.05, -0.03));                          // knuckle crystal
    const thumb = part(new THREE.BoxGeometry(0.018, 0.04, 0.018), MAT.trim, -s * 0.0, -0.04, -0.035);
    thumb.rotation.x = 0.5;
    wrist.add(thumb);
  }

  // ---- Feet ----
  // A foot is lofted from cross-sections, heel to toe: each one a rounded
  // shape with a flat-ish bottom (the sole) and an arched top, narrower at
  // the top than at the sole. FOOT.sections: [t (0 heel … 1 toe tip),
  // width, height]: a rounded heel, the top rising at the ankle to meet the
  // greave, a long low instep, the widest point across the ball, then
  // tapering to an almond toe. Toward the toes it shifts a little to the
  // inside (the big-toe side is straighter), the inner sole is lifted into
  // an arch, and the tip springs up slightly off the ground. Knee space:
  // the sole is at FOOT.soleY (just above the ground), heel at +z.
  const FOOT = {
    soleY: -0.481, heelZ: 0.052, len: 0.222, sole: 0.007,
    sections: [
      [0, 0.022, 0.02], [0.025, 0.034, 0.034], [0.07, 0.043, 0.047], [0.14, 0.047, 0.055], [0.24, 0.049, 0.056],
      [0.36, 0.051, 0.044], [0.5, 0.056, 0.034], [0.64, 0.062, 0.026], [0.76, 0.061, 0.021],
      [0.86, 0.056, 0.017], [0.93, 0.047, 0.013], [0.975, 0.034, 0.01], [1, 0.02, 0.007],
    ],
    ring: 14,          // points around each section
    inset: 0.006,      // how far the toes shift to the inner side
    arch: 0.006,       // lift of the inner sole under the arch
    spring: 0.005,     // toe tip lifted off the ground
  };
  const footRand = mulberry32(4245); // its own facet jitter (see the note below the legs)
  // side `s`: -1 left, 1 right (her inner side is -s·x). `only`: a sole
  // slice this thick instead of the whole foot; `grow`: widen the outline.
  function footGeometry(s, only = 0, grow = 1) {
    const { sections, ring: K } = FOOT, pos = [], idx = [];
    for (const [t, w0, h0] of sections) {
      const w = w0 * grow, h = only || h0;
      const z = FOOT.heelZ - t * FOOT.len;
      const cx = -s * FOOT.inset * smoothstep(t, 0.35, 0.9);
      const spring = FOOT.spring * smoothstep(t, 0.82, 1);
      const base = FOOT.soleY + (only ? 0 : FOOT.sole * 0.6) + spring; // the boot sits on its sole
      for (let j = 0; j < K; j++) {
        const a = (j / K) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
        // Rounded-rectangle outline (superellipse); the bottom flatter than the top.
        const n = sn >= 0 ? 2.6 : 6;
        const ux = Math.sign(c) * Math.pow(Math.abs(c), 2 / n), uy = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
        const yN = (uy + 1) / 2;                                   // 0 at the sole … 1 at the top
        let x = cx + ux * (w / 2) * (1 - 0.28 * yN * yN);          // narrower over the top
        let y = base + yN * h;
        // The arch: the inner half of the sole lifts mid-foot.
        if (!only && yN < 0.3 && -s * ux > 0) y += FOOT.arch * (1 - yN / 0.3) * -s * ux * smoothstep(t, 0.18, 0.36) * (1 - smoothstep(t, 0.5, 0.66));
        pos.push(x, y, z);
      }
    }
    const S = sections.length;
    for (let i = 0; i < S - 1; i++) {
      for (let j = 0; j < K; j++) {
        const a = i * K + j, b = i * K + ((j + 1) % K), c = a + K, d = b + K;
        idx.push(a, c, b, b, c, d);
      }
    }
    // Close the heel and the toe tip with a fan around each end's centre.
    for (const [i, flip] of [[0, false], [S - 1, true]]) { // (wound to face out: +z at the heel, -z at the toe)
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < K; j++) { x += pos[(i * K + j) * 3]; y += pos[(i * K + j) * 3 + 1]; z += pos[(i * K + j) * 3 + 2]; }
      const centre = pos.length / 3;
      pos.push(x / K, y / K, z / K);
      for (let j = 0; j < K; j++) {
        const a = i * K + j, b = i * K + ((j + 1) % K);
        idx.push(...(flip ? [centre, b, a] : [centre, a, b]));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return only ? (g.computeVertexNormals(), g) : crystalize(g, 0.035, footRand);
  }

  // Legs: long, with shaped thighs and calves.
  for (const [side, s] of [["L", -1], ["R", 1]]) {
    const hip = joints["hip" + side] = pivot(rig, s * 0.092, -0.02, 0);
    hip.add(shapedLimb(0.47, [0.084, 0.083, 0.077, 0.069, 0.06, 0.051, 0.044], MAT.suit));                        // thigh
    const cuisse = shapedLimb(0.405, [0.088, 0.087, 0.08, 0.071, 0.06, 0.05], armor(), true);  // thigh shell (tapers like the thigh), down to the knee
    cuisse.position.y = -0.03;
    hip.add(cuisse);
    // Shoulder-style crystals round the top of the thigh, mostly pointing
    // down the leg; short on the inside, where the legs meet.
    jointRing(hip, s, { y: -0.07, r: 0.095, count: 7, len: [0.014, 0.04], fold: -1, along: -1, inner: 0.25 });
    // Tasset: an angled plate hanging over the outer front of the hip.
    const tasset = part(crystalize(new THREE.OctahedronGeometry(1, 0).scale(0.06, 0.085, 0.02), 0.2), armor(), s * 0.045, -0.04, -0.07);
    tasset.rotation.set(0.15, -s * 0.5, s * 0.15);
    hip.add(tasset);
    const knee = joints["knee" + side] = pivot(hip, 0, -0.47, 0);
    knee.add(part(shard(0.045, 0.06, 0.035), armor(), 0, 0, -0.05));                                // knee guard
    crystalCluster(knee, 0, 0.01, -0.055, [0, 1, -0.4], 3, 0.03, 0.3);                               // knee crystals
    // Shoulder-style crystals all round the knee, swept along the leg.
    jointRing(knee, s, { y: 0.0, r: 0.048, count: 20, len: [0.014, 0.055], fold: 1 }); // it bends backward
    // …and round the ankle, mostly pointing up the shin.
    jointRing(knee, s, { y: -0.38, r: 0.034, count: 6, len: [0.008, 0.024], fold: -1, inner: 0.6 });
    crystalCluster(knee, s * 0.04, -0.14, -0.01, [s * 0.3, 1, 0], 2, 0.025, 0.25, 0.18);             // shin fins
    knee.add(shapedLimb(0.43, [0.043, 0.05, 0.054, 0.05, 0.042, 0.034, 0.028, 0.025], armor(), true));                  // greave (calf curve)
    // Foot: a sculpted armored boot (see footGeometry) on a thin dark sole,
    // with a small crystal lying along the instep.
    knee.add(part(footGeometry(s, 0, 1), armor()));
    knee.add(part(footGeometry(s, FOOT.sole, 1.03), MAT.suit));
    const instep = part(shard(0.011, 0.007, 0.032), armor(), -s * 0.002, FOOT.soleY + 0.05, -0.045);
    instep.rotation.x = -0.45;                                                                      // follows the slope of the instep
    knee.add(instep);
    for (let i = 0; i < 8; i++) armorRand(); // the old box boot + toe cap used 16 draws: keep every later shade (the sword's) the same
  }

  equip?.({ joints, part, shard, armor, pivot, MAT, envMap });

  mergeStaticParts(playerMesh,
    new Set([...Object.values(joints), ...hairStrands, rig]),
    new Set([joints.fingersL, joints.fingersR]));

  return Object.assign(character, { mesh: playerMesh, rig, joints, hairStrands, armorMats });
}

// Merge her fixed parts: every mesh is rigidly attached to the nearest
// thing above it that actually moves (a joint, a hair strand, or the
// whole figure) — the little holder groups in between never change. So
// all the meshes riding on the same mover with the same material become
// one mesh on that mover, and their crystal edge lines likewise. Same
// look, far fewer draw calls (and shadow draws).
// `movers`: everything that animates; `keep`: meshes that move by
// themselves (the fingers open for the beam).
function mergeStaticParts(root, movers, keep) {
  const nm = new THREE.Matrix3(), v = new THREE.Vector3();
  // Bake [geometry, matrix] pairs into one non-indexed geometry.
  const bake = (items, withNormals) => {
    const parts = items.map(([g, m]) => [g.index ? g.toNonIndexed() : g, m]);
    const count = parts.reduce((s, [g]) => s + g.attributes.position.count, 0);
    const pos = new Float32Array(count * 3), nor = withNormals ? new Float32Array(count * 3) : null;
    let o = 0;
    for (const [g, m] of parts) {
      const p = g.attributes.position, n = g.attributes.normal;
      nm.getNormalMatrix(m);
      for (let i = 0; i < p.count; i++, o++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(pos, o * 3);
        if (nor && n) v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize().toArray(nor, o * 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    if (nor) geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    return geo;
  };
  root.updateMatrixWorld(true);
  const anchorOf = (o) => { let a = o.parent; while (a !== root && !movers.has(a)) a = a.parent; return a; };
  // mover → (material + shadow) → meshes
  const byAnchor = new Map();
  root.traverse((m) => {
    if (!m.isMesh || keep.has(m) || movers.has(m) || Array.isArray(m.material)) return;
    if (m.children.some((c) => !c.isLineSegments)) return;
    const a = anchorOf(m), key = m.material.uuid + (m.castShadow ? "+shadow" : "");
    if (!byAnchor.has(a)) byAnchor.set(a, new Map());
    const groups = byAnchor.get(a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  });
  const inv = new THREE.Matrix4();
  for (const [anchor, groups] of byAnchor) {
    inv.copy(anchor.matrixWorld).invert();
    const rel = (o) => inv.clone().multiply(o.matrixWorld); // o's placement relative to the mover
    const lines = new Map(); // edge-line material → [geometry, matrix]
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const items = [];
      for (const m of list) {
        items.push([m.geometry, rel(m)]);
        for (const l of m.children) {
          if (!lines.has(l.material)) lines.set(l.material, []);
          lines.get(l.material).push([l.geometry, rel(l)]);
        }
        m.removeFromParent();
      }
      const merged = new THREE.Mesh(bake(items, true), list[0].material);
      merged.castShadow = list[0].castShadow;
      anchor.add(merged);
    }
    for (const [mat, items] of lines) if (items.length) anchor.add(new THREE.LineSegments(bake(items, false), mat));
  }
}
