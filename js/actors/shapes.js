// =====================================================================
// Creature shapes: the low-poly geometry enemies are built from, other
// than plain rocks (those come from world/scenery.js). Each shape is made
// once and shared by every creature that uses it (scaled per part).
//
// Every shape is one geometry (pieces merged), facing +z (forward), with
// one material group, so a part can be given [outside, cut-face]
// materials and cut like any rock (world/destruction.js).
// =====================================================================
import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v = new THREE.Vector3(), s3 = new THREE.Vector3();

// One piece of a shape: `geo` moved to `at`, turned by `rot` (Euler xyz), scaled by `scale`.
const piece = (geo, at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) =>
  geo.applyMatrix4(m4.compose(v.set(...at), q.setFromEuler(e3.set(...rot)), s3.set(...scale)));
// A cone or cylinder (built along +y) pointed along `dir` from its base at `at`.
function along(geo, dir, at) {
  geo.translate(0, geo.parameters.height / 2, 0); // base at the origin
  return geo.applyMatrix4(m4.compose(v.set(...at), q.setFromUnitVectors(UP, new THREE.Vector3(...dir).normalize()), s3.set(1, 1, 1)));
}
// Merge pieces into one flat-shaded geometry with a single material group.
function merge(pieces) {
  const flat = pieces.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = flat.reduce((n, g) => n + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3);
  let o = 0;
  for (const g of flat) { pos.set(g.attributes.position.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.computeVertexNormals();
  out.addGroup(0, total, 0);
  return out;
}

// The same shape mirrored left-right (x → -x), its triangles turned back
// the right way out.
function mirrorX(geo) {
  const g = geo.clone(), p = g.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) p[i] = -p[i];
  for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
  g.computeVertexNormals();
  return g;
}

const ball = (detail = 1) => new THREE.IcosahedronGeometry(1, detail);
const cone = (r, h, sides = 5) => new THREE.ConeGeometry(r, h, sides);

// ---- The leviathan (a long sky-serpent, Chinese-dragon-like) ----
export const FIN_MID = [1.05, 0, -0.6]; // a right fin's middle, from its root (unit size; a left fin's x is the other way)
// Unit size: a body segment is about 1 in radius.
export function makeSerpentShapes() {
  // A body segment: a squashed, slightly long ball with a back-swept dorsal spine.
  const segment = merge([
    piece(ball(1), [0, 0, 0], [0, 0, 0], [0.95, 0.8, 1.2]),
    along(cone(0.26, 0.95, 4), [0, 1, -0.75], [0, 0.6, 0.15]),
  ]);
  // The head: skull, long snout, lower jaw (a little open), swept-back
  // horns, long drooping whiskers, a mane of spikes, brow ridges.
  const head = merge([
    piece(ball(1), [0, 0.12, 0], [0, 0, 0], [0.85, 0.68, 0.95]),
    piece(ball(1), [0, 0, 0.95], [0.06, 0, 0], [0.52, 0.38, 0.9]),
    piece(ball(0), [0, 0.02, 1.75], [0, 0, 0], [0.38, 0.26, 0.3]),          // nose
    piece(ball(0), [0, -0.4, 0.75], [0.18, 0, 0], [0.46, 0.18, 0.85]),     // jaw
    ...[-1, 1].flatMap((sd) => [
      along(cone(0.13, 1.6, 5), [sd * 0.35, 0.7, -1], [sd * 0.32, 0.5, -0.2]),     // horn
      along(cone(0.08, 0.7, 4), [sd * 0.5, 0.9, -0.6], [sd * 0.3, 0.75, -0.55]),   // little horn
      along(new THREE.CylinderGeometry(0.012, 0.05, 2.2, 4), [sd * 1, -0.35, -0.55], [sd * 0.38, -0.05, 1.45]), // whisker
      piece(ball(0), [sd * 0.38, 0.42, 0.42], [0, 0, sd * 0.3], [0.28, 0.1, 0.4]), // brow
      piece(cone(0.06, 0.28, 4), [sd * 0.22, -0.3, 1.35], [Math.PI, 0, 0]),       // fang
    ]),
    ...[-0.6, 0, 0.6].map((x) => along(cone(0.12, 0.9, 4), [x * 0.6, 0.45, -1], [x * 0.5, 0.35, -0.6])), // mane
  ]);
  // The tail: a small last segment with a tall, thin fin.
  const tail = merge([
    piece(ball(1), [0, 0, 0], [0, 0, 0], [0.8, 0.7, 1.1]),
    piece(cone(0.9, 2.2, 4), [0, 0.1, -1.6], [-Math.PI / 2, 0, 0], [0.12, 1, 1]),
  ]);
  // A fin: a broad, thin, leaf-shaped membrane reaching out to the side
  // (+x) and swept back, stiffened by spines that fan out past its edge.
  // Its origin is its middle (FIN_MID from the root, which is against the
  // body), so it's hit and cut where it is.
  const fin = merge([
    piece(ball(1), [1.15, 0, -0.55], [0, 0.45, 0], [1.25, 0.07, 0.7]),
    ...[0.05, 0.35, 0.65, 0.95].map((a) => along(cone(0.07, 2.6 - a * 0.9, 4), [Math.cos(a), 0.02, -Math.sin(a) * 1.1], [0.1, 0.02, 0])),
  ]);
  fin.translate(-FIN_MID[0], -FIN_MID[1], -FIN_MID[2]);
  return { segment, head, tail, finRight: fin, finLeft: mirrorX(fin), eye: new THREE.IcosahedronGeometry(1, 1) };
}

// ---- Scales: a pattern drawn on a creature's skin by its shader ----
// Rows of overlapping scales round the body (in the part's own space:
// along z, round the z axis): dark plates (`dark` × the skin colour)
// edged in a little of the skin colour, so the body reads dark with its
// colour glinting between the scales, and a paler belly. No textures
// or UVs needed, and cut pieces keep it.
export function addScales(material, { dark = 0.22, along = 3.4, around = 14 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          float u = vObj.z * ${along.toFixed(2)};
          float row = floor(u);
          float a = atan(vObj.y, vObj.x) / 6.2832 * ${around.toFixed(1)} + 0.5 * row;
          // Each scale is a rounded plate growing from the front of its cell and
          // overlapping the one behind: dark at its root, a little lighter
          // toward its free edge, outlined by a thin rim of the skin colour.
          float k = fract(u), y = fract(a) - 0.5;
          float d = length(vec2((1.0 - k) * 0.8, y * 1.5));                    // from the scale's root
          float inside = 1.0 - smoothstep(0.66, 0.72, d);
          float rim = smoothstep(0.5, 0.66, d) * inside;
          float plate = mix(${dark.toFixed(2)} * 1.25, mix(${dark.toFixed(2)}, ${dark.toFixed(2)} * 1.9, 1.0 - k), inside);
          plate = mix(plate, 0.8, rim);
          float belly = smoothstep(-0.15, -0.7, vObj.y);                       // the underside: paler, no plates
          diffuseColor.rgb *= mix(plate, 1.1, belly);
        }`);
  };
  material.customProgramCacheKey = () => `scales:${dark}:${along}:${around}`;
  return material;
}
