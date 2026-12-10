// =====================================================================
// Crystal impact: hold Q and her whole body becomes a weapon.
//   • Crystal body (Q held, not boosting): anything she touches — rocks,
//     enemies, loose pieces — is sliced through along her path, the cut
//     faces molten (a lava cut), the halves parting to either side.
//   • Rocket spear (Q held while boosting, F): an unseen spear reaches
//     ahead of her along her flight, and whatever it meets is torn
//     apart and flung aside, so she rips straight through instead of
//     being stopped.
// Either way, holding Q costs nothing by itself: crystal energy is spent
// only on contact, per thing struck (more for bigger things; loose debris
// costs half, and crumbs are ignored). With too
// little left for a hit, the gauge flashes and she just bumps into it.
// While armed she's outlined in a thin, soft aura of crystal light.
//
// It reads her movement (player.pos / vel / boosting) and breaks things
// through world/destruction.js, like the other attacks.
// =====================================================================
import * as THREE from "three";
import { scene, time } from "../core/engine.js";
import { keys } from "../core/input.js";
import { UP } from "../core/math.js";
import { PLAYER_RADIUS, PLAYER_HEIGHT } from "../player/config.js";
import { character } from "../player/body.js";
import { player } from "../player/movement.js";
import { stats, spendEnergy, energyShort } from "../player/stats.js";
import { cuttables, cutObject, blast, nextCutId, pieces, MIN_CUT_R } from "../world/destruction.js";
import { emitEmbers } from "../fx/particles.js";

// Costs: crystal energy per thing struck = base + size × perSize.
const BODY_COST = { base: 2, perSize: 1.5 };
const SPEAR_COST = { base: 3, perSize: 1.5 };
const BODY_REACH = 0.3;          // how far past her collision capsule her body still cuts
const SPEAR_LEN = [2.2, 5.5];    // spear length at rest … at full boost speed
const SPEAR_WIDTH = 1.1;         // radius at its base (it tapers to the tip)
const MAX_HITS = 6;              // things struck per frame, at most
const RECUT = 0.3;               // s: how soon the same debris can be cut again
const DEBRIS_COST = 0.5;         // loose pieces cost this fraction of a standing rock…
const DEBRIS_MIN_R = 0.3;        // …and crumbs smaller than this are ignored

// mode: null | "body" | "spear"; glow: 0 … 1 eased; cutId: the current
// cut's id (renewed every RECUT seconds so she can keep slicing debris).
export const impact = { mode: null, glow: 0, cutId: 0, cutAge: 99 };

// ---- Her aura: a thin halo of crystal light just outside her outline.
//      Every mesh of hers (not the sword) gets a twin sharing its
//      geometry, pushed out a little along smoothed normals and drawn
//      inside-out (back faces only): her body hides it everywhere except
//      the narrow band past her silhouette. It's brightest against her
//      and fades outward, pink to cherry, far softer than a sword slash.
//      Built on first use. ----
const AURA = {
  thickness: 0.018,   // the halo's width (body units, before CHAR_SCALE)
  inner: 0xffb8cc,    // against her body …
  outer: 0xe8476a,    // … to the halo's outer edge
  strength: 0.5,      // brightness at full glow (a slash's glow is ~2× this)
};
const auraMat = new THREE.ShaderMaterial({
  uniforms: {
    thickness: { value: AURA.thickness },
    inner: { value: new THREE.Color(AURA.inner) },
    outer: { value: new THREE.Color(AURA.outer) },
    strength: { value: 0 },
    time: { value: 0 },
  },
  vertexShader: /* glsl */`
    attribute vec3 auraDir;
    uniform float thickness, time;
    varying vec3 vN, vView;
    varying float vShimmer;
    void main() {
      vec3 p = position + auraDir * thickness;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vN = normalize(normalMatrix * auraDir);
      vView = normalize(-mv.xyz);
      vec4 w = modelMatrix * vec4(p, 1.0);
      vShimmer = 0.75 + 0.25 * sin(w.y * 9.0 - time * 7.0 + w.x * 3.0);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 inner, outer;
    uniform float strength;
    varying vec3 vN, vView;
    varying float vShimmer;
    void main() {
      float edge = 1.0 - abs(dot(normalize(vN), normalize(vView))); // 0 against her … 1 at the outer edge
      float a = pow(1.0 - edge, 0.7);
      gl_FragColor = vec4(mix(inner, outer, edge), a * strength * vShimmer);
    }`,
  side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
});
const auraMeshes = [];

// Average the normals of vertices that share a position, so the shell
// swells smoothly instead of splitting her flat crystal facets apart.
function smoothDirs(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const sum = new Map(), key = (i) => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  const keys = [];
  for (let i = 0; i < p.count; i++) {
    const k = key(i); keys.push(k);
    const a = sum.get(k) || [0, 0, 0];
    a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i);
    sum.set(k, a);
  }
  const dirs = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = sum.get(keys[i]), l = Math.hypot(x, y, z) || 1;
    dirs[i * 3] = x / l; dirs[i * 3 + 1] = y / l; dirs[i * 3 + 2] = z / l;
  }
  return new THREE.BufferAttribute(dirs, 3);
}

function buildAura() {
  const skip = new Set();
  character.joints.sword?.traverse((o) => skip.add(o));
  const targets = [];
  character.mesh.traverse((m) => {
    if (!m.isMesh || skip.has(m) || m.material.transparent || !m.geometry.attributes.normal) return;
    targets.push(m);
  });
  const shared = new Map(); // geometry → aura geometry (parts can share one)
  for (const m of targets) {
    if (!shared.has(m.geometry)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", m.geometry.attributes.position);
      g.setAttribute("auraDir", smoothDirs(m.geometry));
      if (m.geometry.index) g.setIndex(m.geometry.index);
      shared.set(m.geometry, g);
    }
    const a = new THREE.Mesh(shared.get(m.geometry), auraMat);
    a.renderOrder = 2;
    a.visible = false;
    m.add(a);
    auraMeshes.push(a);
  }
}

const dir = new THREE.Vector3(), side = new THREE.Vector3(), base = new THREE.Vector3();
const zone = []; // hit spheres this frame: [x, y, z, r]
const vA = new THREE.Vector3(), vB = new THREE.Vector3();
let warnedAt = -1;

const stillThere = (obj) => (obj.col ? obj.alive : pieces.includes(obj));
const costOf = (C, r) => C.base + r * C.perSize;

export function updateImpact(dt) {
  const armed = keys.has("KeyQ") && stats.energy > 0;
  impact.mode = armed ? (player.boosting ? "spear" : "body") : null;
  const { pos, vel } = player;
  const speed = vel.length();

  // Which way she's going (or facing, if still): the cut runs along it.
  if (speed > 0.5) dir.copy(vel).multiplyScalar(1 / speed);
  else character.mesh.getWorldDirection(dir).negate();
  side.crossVectors(dir, UP);
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();

  // ---- Glow: a soft aura around her while armed, a touch stronger as a
  //      spear. Nothing else on her lights up. ----
  const want = impact.mode === "spear" ? 1 : impact.mode ? 0.75 : 0;
  impact.glow += (want - impact.glow) * (1 - Math.exp(-8 * dt));
  const flicker = 1 + 0.08 * Math.sin(time.elapsed * 23) * impact.glow;
  if (!auraMeshes.length && impact.glow > 0.01) buildAura();
  const auraOn = impact.glow > 0.02 && character.mesh.visible;
  auraMat.uniforms.strength.value = AURA.strength * impact.glow * flicker;
  auraMat.uniforms.time.value = time.elapsed;
  for (const a of auraMeshes) a.visible = auraOn;
  base.set(pos.x, pos.y + 0.75 * PLAYER_HEIGHT, pos.z);
  const len = SPEAR_LEN[0] + (SPEAR_LEN[1] - SPEAR_LEN[0]) * Math.min(1, speed / 40); // the spear's reach (unseen)

  if (!impact.mode) return;

  // ---- What she can hit this frame: spheres along her body, or along
  //      the spear (tapering to its tip). ----
  zone.length = 0;
  if (impact.mode === "body") {
    for (const h of [0.2, 0.5, 0.8]) zone.push([pos.x, pos.y + h * PLAYER_HEIGHT, pos.z, PLAYER_RADIUS + BODY_REACH]);
  } else {
    zone.push([base.x, base.y, base.z, PLAYER_RADIUS + BODY_REACH]); // she's still a weapon herself
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      vA.copy(base).addScaledVector(dir, len * u);
      zone.push([vA.x, vA.y, vA.z, Math.max(0.25, SPEAR_WIDTH * (1 - u) * 0.9)]);
    }
  }

  impact.cutAge += dt;
  if (impact.cutAge > RECUT) { impact.cutId = nextCutId(); impact.cutAge = 0; }

  let hits = 0;
  for (const [obj, c, r] of cuttables()) {
    if (hits >= MAX_HITS) break;
    if (obj.slashId === impact.cutId || !stillThere(obj)) continue;
    if (!obj.col && r < DEBRIS_MIN_R) continue;
    // Touching? Nearest hit sphere to the thing.
    let best = null, bestGap = Infinity;
    for (const s of zone) {
      const gap = Math.hypot(c.x - s[0], c.y - s[1], c.z - s[2]) - (r * 0.9 + s[3]);
      if (gap < bestGap) { bestGap = gap; best = s; }
    }
    if (bestGap > 0) continue;
    const C = impact.mode === "spear" ? SPEAR_COST : BODY_COST;
    const cost = costOf(C, r) * (obj.col ? 1 : DEBRIS_COST);
    if (stats.energy < cost) {
      if (time.elapsed - warnedAt > 0.5) { energyShort(); warnedAt = time.elapsed; }
      continue;
    }
    spendEnergy(cost);
    hits++;
    if (impact.mode === "body" || r <= MIN_CUT_R * 2) {
      // Slice it along her path: a vertical plane through it, turned a
      // little at random so cuts aren't all identical.
      vB.copy(side).addScaledVector(UP, (Math.random() - 0.5) * 0.5).normalize();
      if (!cutObject(obj, c.clone(), vB, dir, true, impact.cutId)) obj.slashId = impact.cutId;
    } else {
      // Tear it apart from where the spear meets it: shattered and flung aside.
      vA.set(best[0], best[1], best[2]);
      vA.lerp(c, Math.min(1, best[3] / Math.max(1e-3, best[3] + r)));
      blast(vA.clone(), best[3] + 0.4);
      emitEmbers(vA, 14, 4, 0.4);
    }
  }
}
