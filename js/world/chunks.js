// =====================================================================
// Chunks: streaming a big level in and out around her.
//
// The level's area is cut into square chunks. Each frame, every chunk
// works out how far it is from her and what it should have:
//   • ground at the finest LOD whose `within` covers it (coarser further
//     out), or none past the fog — the fog hides where the world stops
//   • far scenery (trees, mesas) out to the fog
//   • near scenery (rocks, pebbles, colliders) only close by
// Work that's needed is queued nearest-first and done within a small time
// budget per frame, so moving never stalls the game. Things are dropped
// a little further out than they're built (hysteresis), so a chunk on a
// border doesn't flicker between two states.
//
// Built things go under world.root, and solid things into world.colliders
// / world.rocks while the chunk is near.
// =====================================================================
import * as THREE from "three";
import { buildGroundGeometry, makeGroundMaterial } from "./terrain.js";
import { planChunk, buildNear, buildFar } from "./scenery.js";

const KEEP = 50; // drop things this much further out than they're built

// Remove every item in `gone` (a Set) from `arr`, in place.
function removeAll(arr, gone) {
  let k = 0;
  for (const v of arr) if (!gone.has(v)) arr[k++] = v;
  arr.length = k;
}
function disposeGroup(group) {
  group.removeFromParent();
  group.traverse((o) => {
    if (o.isInstancedMesh) o.dispose();             // its per-instance buffers (the shape is shared)
    else if (o.userData.ownGeo) o.geometry.dispose();
  });
}

// ctx = { level, heightAt, weightsAt, pathX, paint }; kit = the scenery kit.
export function makeChunks(ctx, kit, world) {
  const { level } = ctx;
  const { chunk: size, lods, near: nearRange } = level.streaming;
  const material = makeGroundMaterial();
  const [xa, xb] = level.extent.x, [za, zb] = level.extent.z;
  const chunks = [];
  for (let cz = Math.floor(Math.min(za, zb) / size); cz * size < Math.max(za, zb); cz++) {
    for (let cx = Math.floor(xa / size); cx * size < xb; cx++) {
      chunks.push({ id: cx + "," + cz, cx, cz, x0: cx * size, z0: cz * size, size, mesh: null, lod: -1, near: null, far: null, plan: null });
    }
  }

  // Distance from (x, z) to the nearest point of a chunk.
  const distTo = (ch, x, z) => Math.hypot(
    Math.max(ch.x0 - x, 0, x - ch.x0 - size),
    Math.max(ch.z0 - z, 0, z - ch.z0 - size),
  );
  const lodFor = (d) => { for (let k = 0; k < lods.length; k++) if (lods[k].within == null || d < lods[k].within) return k; };

  // ---- the jobs ----
  function setGround(ch, lod) {
    const geo = buildGroundGeometry(ctx.heightAt, ctx.paint, ch.x0, ch.z0, size, lods[lod].segs);
    if (ch.mesh) { ch.mesh.geometry.dispose(); ch.mesh.geometry = geo; }
    else {
      ch.mesh = new THREE.Mesh(geo, material);
      ch.mesh.receiveShadow = true;
      world.root.add(ch.mesh);
    }
    ch.mesh.visible = true;
    ch.lod = lod;
  }
  function dropGround(ch) {
    if (!ch.mesh) return;
    ch.mesh.removeFromParent();
    ch.mesh.geometry.dispose();
    ch.mesh = null; ch.lod = -1;
  }
  const planOf = (ch) => (ch.plan ??= planChunk(ctx, ch.cx, ch.cz, ch.x0, ch.z0, size));
  // Trees' colliders count only while the chunk is near.
  const treeCols = (ch, on) => {
    if (!ch.far || ch.treesSolid === on) return;
    if (on) world.colliders.push(...ch.far.colliders);
    else removeAll(world.colliders, new Set(ch.far.colliders));
    ch.treesSolid = on;
  };
  function loadNear(ch) {
    ch.near = buildNear(ctx, kit, planOf(ch), ch, world.broken);
    world.root.add(ch.near.group);
    world.colliders.push(...ch.near.colliders);
    world.rocks.push(...ch.near.rocks);
    treeCols(ch, true);
  }
  function dropNear(ch) {
    treeCols(ch, false);
    removeAll(world.colliders, new Set(ch.near.colliders));
    removeAll(world.rocks, new Set(ch.near.rocks));
    disposeGroup(ch.near.group);
    ch.near = null;
  }
  function loadFar(ch) {
    ch.far = buildFar(ctx, kit, planOf(ch));
    world.root.add(ch.far.group);
    ch.treesSolid = false;
    if (ch.near) treeCols(ch, true);
  }
  function dropFar(ch) {
    treeCols(ch, false);
    disposeGroup(ch.far.group);
    ch.far = null;
  }

  const jobs = [];
  // Bring the chunks up to date for a viewer at (x, z) with the fog's far
  // distance `fogFar`, spending at most `budgetMs` on building.
  function update(x, z, fogFar, budgetMs) {
    jobs.length = 0;
    for (const ch of chunks) {
      const d = distTo(ch, x, z);
      // Ground.
      if (d > fogFar + KEEP) dropGround(ch);
      else if (d < fogFar) {
        let want = lodFor(d);
        if (ch.lod >= 0 && want > ch.lod && d < (lods[ch.lod].within ?? Infinity) + KEEP) want = ch.lod; // not far enough out to coarsen yet
        if (want !== ch.lod) jobs.push({ ch, d, run: () => setGround(ch, want) });
      }
      // Far scenery.
      if (!ch.far && d < fogFar) jobs.push({ ch, d: d + 1, run: () => loadFar(ch) });
      else if (ch.far && d > fogFar + KEEP) dropFar(ch);
      // Near scenery.
      if (!ch.near && d < nearRange) jobs.push({ ch, d: d + 0.5, run: () => loadNear(ch) });
      else if (ch.near && d > nearRange + KEEP) dropNear(ch);
    }
    if (!jobs.length) return 0;
    jobs.sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    let done = 0;
    for (const job of jobs) {
      if (done && performance.now() - t0 > budgetMs) break; // always do at least one
      job.run();
      done++;
    }
    return jobs.length - done; // still waiting
  }

  return { update, chunks };
}
