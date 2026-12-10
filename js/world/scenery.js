// =====================================================================
// Scenery: boulders, pebbles, rock stacks ("hoodoos"), mesas and
// trees, scattered per chunk from each zone's `scatter` list
// (data/levels.js).
//
// A chunk's scenery is first PLANNED (what goes where — cheap, and the
// same every time for that chunk, since it's seeded by the chunk's
// position), then BUILT in two parts:
//   near: solid, destructible rocks and pebbles — only close to her
//   far:  mesas and trees — landmarks, built out to the fog
// Solid things get sphere colliders (world.colliders, while the chunk is
// near) and rocks an entry in world.rocks so they can be destroyed (see
// destruction.js). Rocks are icosahedrons with their corners randomly
// pushed in/out.
// =====================================================================
import * as THREE from "three";
import { mulberry32 } from "../core/math.js";
import { mixNum, dominant } from "./zones.js";

export function makeRockGeometry(detail, squash, rand) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const bump = new Map(); // shared corners must move together, or the rock cracks open
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    if (!bump.has(key)) bump.set(key, 0.75 + rand() * 0.5);
    v.multiplyScalar(bump.get(key));
    p.setXYZ(i, v.x, v.y * squash, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// Tree shapes, each 1 unit tall (scaled to the tree's height). `cols`
// are its colliders as [height up the tree, radius] fractions of its size.
function makeTreeKinds(rand) {
  const trunk = (r0, r1, h) => new THREE.CylinderGeometry(r0, r1, h, 5).translate(0, h / 2, 0);
  // A pine: tiers of drooping boughs, as one lathe-turned silhouette.
  const pineCrown = new THREE.LatheGeometry([
    [0.001, 0.14], [0.26, 0.2], [0.11, 0.4], [0.2, 0.43], [0.08, 0.63], [0.14, 0.66], [0.05, 0.84], [0.001, 1.0],
  ].map(([r, y]) => new THREE.Vector2(r, y)), 7);
  const blob = (sx, sy, sz, y) => makeRockGeometry(1, 0.85, rand).scale(sx, sy, sz).translate(0, y, 0);
  return {
    pine: {
      trunk: trunk(0.025, 0.045, 0.3), crown: pineCrown,
      crownColors: [0x2c4a2a, 0x33522c, 0x284026, 0x3a5a30],
      cols: [[0.12, 0.05], [0.45, 0.17]],
    },
    broad: {
      trunk: trunk(0.035, 0.06, 0.55), crown: blob(0.32, 0.28, 0.32, 0.64),
      crownColors: [0x4f6a2a, 0x5a7430, 0x465e26, 0x627a34],
      cols: [[0.2, 0.06], [0.64, 0.28]],
    },
    scrub: {
      trunk: trunk(0.05, 0.07, 0.35), crown: blob(0.46, 0.3, 0.46, 0.5),
      crownColors: [0x6a6a34, 0x5e6230, 0x74703a, 0x56602e],
      cols: [[0.45, 0.38]],
    },
  };
}

// Shapes and materials shared by every chunk of a level.
export function makeSceneryKit(level) {
  const rand = mulberry32(level.seed);
  const mats = new Map(); // one material per rock colour
  return {
    boulderGeos: Array.from({ length: 6 }, () => makeRockGeometry(1, 0.6 + rand() * 0.3, rand)),
    stackGeos: Array.from({ length: 6 }, () => makeRockGeometry(1, 0.8, rand)),
    capGeos: Array.from({ length: 3 }, () => makeRockGeometry(1, 0.45, rand)),
    pebbleGeo: makeRockGeometry(0, 0.6, rand),
    trees: makeTreeKinds(rand),
    plainMat: new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }), // tinted per instance
    rockMat(color) {
      if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.95 }));
      return mats.get(color);
    },
  };
}

// ---------------------------------------------------------------------
// Planning: which scatter items land in this chunk, and where.
// `ctx` = { level, heightAt, weightsAt, pathX }. Returns a list of
// { item, zone, x, z, y, seed }; pebbles come as one entry per zone item
// (with a count) since there are so many of them.
// ---------------------------------------------------------------------
export function planChunk(ctx, cx, cz, x0, z0, size) {
  const { level, heightAt, weightsAt, pathX } = ctx;
  const { zones } = level;
  const rand = mulberry32((level.seed ^ Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0);
  const w = new Float32Array(zones.length);
  const plan = [];
  const area = size * size;
  zones.forEach((zone, zi) => {
    zone.scatter.forEach((item) => {
      const expected = (item.per * area) / 10000;
      let count = Math.floor(expected) + (rand() < expected % 1 ? 1 : 0);
      if (item.kind === "pebble") { plan.push({ item, zone: zi, count, seed: (rand() * 2 ** 32) >>> 0 }); return; }
      while (count-- > 0) {
        const x = x0 + rand() * size, z = z0 + rand() * size, keep = rand(), seed = (rand() * 2 ** 32) >>> 0;
        if (!fits(ctx, item, zi, x, z, keep, w)) continue;
        plan.push({ item, zone: zi, x, z, y: heightAt(x, z), seed });
      }
    });
  });
  return plan;
}

// Does `item` (from zone `zi`) belong at (x, z)? `keep` (0 … 1) thins it
// out where its zone is fading into the next.
function fits({ level, heightAt, weightsAt, pathX }, item, zi, x, z, keep, w) {
  weightsAt(x, z, w);
  if (keep >= w[zi]) return false;
  if (item.where && item.where !== "all") {
    const d = Math.abs(x - pathX(z)), half = mixNum(w, level.zones, (Z) => Z.halfWidth);
    if (item.where === "path" && d > half) return false;
    if (item.where === "sides" && d < half + (item.beyond ?? 0)) return false;
  }
  if (item.below != null && heightAt(x, z) > item.below) return false;
  return true;
}

// ---------------------------------------------------------------------
// Building. Both return { group, colliders, rocks }; the caller adds the
// group to the level and the colliders/rocks to `world` (chunks.js).
// `chunk` = { id, x0, z0, size }; `broken` = ids of rocks already
// destroyed, which stay gone.
// ---------------------------------------------------------------------
export function buildNear(ctx, kit, plan, chunk, broken) {
  const { level, heightAt, weightsAt } = ctx;
  const group = new THREE.Group(), colliders = [], rocks = [];
  const w = new Float32Array(level.zones.length);
  const spawn = level.spawn;
  let n = 0; // rock numbering within the chunk, for `broken`

  // A rock: its mesh, collider { x, y, z, r }, size, and — for hoodoos —
  // the column it belongs to and how high up it sits.
  function addRock(geo, x, y, z, s, color, spin) {
    const id = chunk.id + ":" + n++;
    if (broken.has(id)) return null;
    const m = new THREE.Mesh(geo, kit.rockMat(color));
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    m.rotation.y = spin;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    const col = { x, y, z, r: s * 0.85 };
    colliders.push(col);
    const rock = { id, mesh: m, col, s, stack: null, level: 0, alive: true };
    rocks.push(rock);
    return rock;
  }
  const colorsAt = (x, z) => level.zones[dominant(weightsAt(x, z, w))].rockColors;

  for (const p of plan) {
    const { item } = p;
    const rand = mulberry32(p.seed);
    if (item.kind === "boulder") {
      // Mostly small, a few big (rand() cubed skews toward small).
      const [lo, hi] = item.size;
      const s = lo + rand() ** 3 * (hi - lo);
      if (Math.hypot(p.x - spawn.x, p.z - spawn.z) < 10 + s * 6) continue; // keep big rocks away from spawn so the view opens up
      const cols = colorsAt(p.x, p.z);
      addRock(kit.boulderGeos[p.seed % 6], p.x, p.y + s * 0.25, p.z, s, cols[Math.floor(rand() * cols.length)], rand() * Math.PI * 2);
    } else if (item.kind === "hoodoo") {
      // Stacked rocks with a wide flat cap — landmarks to fly around.
      if (Math.hypot(p.x - spawn.x, p.z - spawn.z) < 18) continue;
      let y = p.y - 0.5;
      const base = 1.6 + rand() * 1.6;
      const segments = 3 + Math.floor(rand() * 5);
      const stack = []; // bottom to top; knocking one out drops everything above it
      const stackUp = (rock) => { if (rock) { rock.stack = stack; rock.level = stack.length; stack.push(rock); } };
      for (let k = 0; k < segments; k++) {
        const s = base * (1 - k * 0.07) * (0.8 + rand() * 0.3);
        y += s * 0.7;
        stackUp(addRock(kit.stackGeos[(p.seed + k) % 6], p.x, y, p.z, s, k % 2 ? 0xa0522d : 0x8b3a1e, rand() * Math.PI * 2));
        y += s * 0.7;
      }
      stackUp(addRock(kit.capGeos[p.seed % 3], p.x, y + base * 0.2, p.z, base * 1.4, 0x5e2c1a, rand() * Math.PI * 2));
    } else if (item.kind === "pebble") {
      group.add(buildPebbles(ctx, kit, p, chunk));
    }
  }
  return { group, colliders, rocks };
}

// Pebbles: hundreds of tiny rocks drawn in ONE draw call with InstancedMesh.
function buildPebbles(ctx, kit, p, { x0, z0, size }) {
  const { heightAt, weightsAt, level } = ctx;
  const rand = mulberry32(p.seed);
  const mesh = new THREE.InstancedMesh(kit.pebbleGeo, kit.plainMat, Math.max(1, p.count));
  const w = new Float32Array(level.zones.length);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  let n = 0;
  for (let i = 0; i < p.count; i++) {
    const x = x0 + rand() * size, z = z0 + rand() * size, keep = rand();
    const s = 0.06 + rand() ** 2 * 0.3;
    q.setFromEuler(e.set(rand() * 6, rand() * 6, rand() * 6));
    const pick = rand();
    weightsAt(x, z, w);
    if (keep >= w[p.zone]) continue;
    pv.set(x, heightAt(x, z) + s * 0.2, z);
    mtx.compose(pv, q, sv.setScalar(s));
    mesh.setMatrixAt(n, mtx);
    const cols = level.zones[p.zone].rockColors;
    mesh.setColorAt(n++, c.setHex(cols[Math.floor(pick * cols.length)]));
  }
  mesh.count = n;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildFar(ctx, kit, plan) {
  const group = new THREE.Group(), colliders = [];
  const trees = {}; // type → [{ x, y, z, s, rand }]
  for (const p of plan) {
    const { item } = p;
    const rand = mulberry32(p.seed);
    if (item.kind === "mesa") {
      // Flat-topped 8-sided towers, silhouetted against the sky.
      const mat = kit.rockMat(rand() < 0.5 ? 0x6a2e1c : 0x7d3a22);
      const w = 20 + rand() * 25, h = 25 + rand() * 40;
      const tiers = [[w * 0.9, w, h], [w * 0.55, w * 0.65, h * 0.35]]; // [topRadius, bottomRadius, height]
      let y = p.y - 3;
      for (const [rt, rb, th] of tiers) {
        const g = new THREE.CylinderGeometry(rt, rb, th, 8);
        g.translate(0, th / 2, 0);
        const m = new THREE.Mesh(g, mat);
        m.position.set(p.x, y, p.z);
        m.rotation.y = rand() * Math.PI;
        m.receiveShadow = true;
        m.userData.ownGeo = true; // freed when the chunk unloads
        group.add(m);
        y += th;
        if (rand() < 0.4) break; // some mesas have only one tier
      }
    } else if (item.kind === "tree") {
      const [lo, hi] = item.size;
      (trees[item.type] ??= []).push({ x: p.x, y: p.y, z: p.z, s: lo + rand() * (hi - lo), rand });
    }
  }
  // Each tree type is two instanced meshes (trunks, crowns) per chunk.
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sv = new THREE.Vector3();
  const c = new THREE.Color(), trunkColor = new THREE.Color(0x4a3222);
  for (const [type, list] of Object.entries(trees)) {
    const kind = kit.trees[type];
    const trunks = new THREE.InstancedMesh(kind.trunk, kit.plainMat, list.length);
    const crowns = new THREE.InstancedMesh(kind.crown, kit.plainMat, list.length);
    list.forEach((t, i) => {
      const lean = 0.06;
      q.setFromAxisAngle(v.set(t.rand() - 0.5, 0, t.rand() - 0.5).normalize(), t.rand() * lean)
        .multiply(new THREE.Quaternion().setFromAxisAngle(v.set(0, 1, 0), t.rand() * Math.PI * 2));
      const wide = 0.85 + t.rand() * 0.3; // some trees stockier than others
      mtx.compose(v.set(t.x, t.y - 0.2, t.z), q, sv.set(t.s * wide, t.s, t.s * wide));
      trunks.setMatrixAt(i, mtx);
      crowns.setMatrixAt(i, mtx);
      trunks.setColorAt(i, c.copy(trunkColor).multiplyScalar(0.8 + t.rand() * 0.4));
      crowns.setColorAt(i, c.setHex(kind.crownColors[Math.floor(t.rand() * kind.crownColors.length)]).multiplyScalar(0.85 + t.rand() * 0.3));
      for (const [up, r] of kind.cols) colliders.push({ x: t.x, y: t.y + up * t.s, z: t.z, r: Math.max(0.35, r * t.s * wide) });
    });
    for (const m of [trunks, crowns]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }
  }
  return { group, colliders, rocks: [] };
}
