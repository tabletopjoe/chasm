// =====================================================================
// The world: whichever level is loaded right now. Everything about the
// place she's in — ground height, solid rocks, sky, light, limits —
// lives on the one `world` object, which loadLevel() fills in. Other code
// always reads it through `world.x` (never copies it), so when a new
// level loads, everyone sees the new one.
//
// A level's meshes and lights all go under world.root, a single Group,
// so a level can be taken down by removing that one group.
//
// A path level is streamed: only the chunks around her are built
// (chunks.js). updateWorld() keeps them, and the sky and fog of whatever
// zone she's in, up to date each frame.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { mulberry32 } from "../core/math.js";
import { emit } from "../core/events.js";
import { LEVELS } from "../data/levels.js";
import { buildSky, buildEnvMap, applyAtmosphere } from "./sky.js";
import { makeHeightField, makeGroundPainter } from "./terrain.js";
import { makeSceneryKit } from "./scenery.js";
import { makeZoneWeights, makePathX, mixNum, dominant } from "./zones.js";
import { makeChunks } from "./chunks.js";

export const GRAVITY = 25; // world units / s², for her jumps and for falling debris
const STREAM_BUDGET_MS = 4; // building time allowed per frame while she travels

export const world = {
  id: null,            // key into LEVELS
  level: null,         // the level's definition (data/levels.js)
  root: null,          // Group holding all of the level's meshes and lights
  rand: null,          // the level's seeded random sequence (rock fragments)
  heightAt: () => 0,   // ground height at (x, z)
  pathX: () => 0,      // the valley's centre line: x at a given z
  zoneWeights: null,   // how much of each zone is where she is (sums to 1)
  zone: null,          // the zone she's mostly in
  colliders: [],       // solid spheres { x, y, z, r } near her
  rocks: [],           // destructible rocks near her { id, mesh, col, s, stack, level, alive }
  broken: new Set(),   // ids of rocks destroyed so far: they stay gone when their chunk reloads
  spawn: null,         // { x, z }
  chunks: null,        // the streaming chunk grid (chunks.js)
  pending: 0,          // chunk jobs still queued
  sky: null, sun: null, hemi: null, sunDir: null,
  envMap: null,        // the sky as a reflection map, for shiny materials
};

let weightsAt = null;

export function loadLevel(id) {
  const level = LEVELS[id];
  if (!level) throw new Error(`No level "${id}" in data/levels.js`);
  if (world.root) scene.remove(world.root); // (old level's GPU resources aren't freed yet)

  const root = new THREE.Group();
  root.name = "level:" + id;
  scene.add(root);
  // Fog fades distant things into the horizon colour, which sells the
  // depth — and hides where the streamed-in world stops.
  scene.fog = new THREE.Fog(0, 1, 2);

  weightsAt = makeZoneWeights(level);
  const pathX = makePathX(level);
  const heightAt = makeHeightField(level, weightsAt, pathX);
  Object.assign(world, {
    id, level, root, rand: mulberry32(level.seed),
    heightAt, pathX,
    zoneWeights: new Float32Array(level.zones.length), zone: null,
    colliders: [], rocks: [], broken: new Set(),
    spawn: level.spawn,
  });
  Object.assign(world, buildSky(level, root));
  world.envMap = buildEnvMap(world.sky);
  const ctx = { level, heightAt, weightsAt, pathX, paint: makeGroundPainter(level, weightsAt) };
  world.chunks = makeChunks(ctx, makeSceneryKit(level), world);

  updateWorld(0, level.spawn.x, level.spawn.z, Infinity); // build everything around spawn now
  emit("level:loaded", { id, level });
  return world;
}

// Each frame (main.js): blend the sky/fog/light for where she is, stream
// chunks around her, and announce when she crosses into another zone.
export function updateWorld(dt, x, z, budgetMs = STREAM_BUDGET_MS) {
  const w = weightsAt(x, z, world.zoneWeights);
  applyAtmosphere(world, scene.fog, w);
  world.pending = world.chunks.update(x, z, scene.fog.far, budgetMs);
  const zone = world.level.zones[dominant(w)];
  if (zone !== world.zone) {
    const from = world.zone;
    world.zone = zone;
    if (from) emit("zone:entered", { zone, from });
  }
}

// Keep a position inside the level: within the valley (she can go a
// zone's `bounds.margin` up its walls), between the closed ends, and
// under the height limit. Cancels velocity pushing outward.
const wLimit = new Float32Array(16);
export function keepInBounds(pos, vel) {
  const { level } = world;
  const w = weightsAt(pos.x, pos.z, wLimit);
  const reach = mixNum(w, level.zones, (Z) => Z.halfWidth + Z.bounds.margin);
  const cx = world.pathX(pos.z);
  if (Math.abs(pos.x - cx) > reach) {
    pos.x = cx + Math.sign(pos.x - cx) * reach;
    if ((pos.x - cx) * vel.x > 0) vel.x = 0;
  }
  const zMax = level.path.start.z + level.path.start.ramp * 0.3, zMin = -(level.path.end.at + level.path.end.ramp * 0.3);
  if (pos.z > zMax) { pos.z = zMax; vel.z = Math.min(vel.z, 0); }
  if (pos.z < zMin) { pos.z = zMin; vel.z = Math.max(vel.z, 0); }
  const ceiling = Math.max(mixNum(w, level.zones, (Z) => Z.bounds.ceiling), world.heightAt(pos.x, pos.z) + 40);
  if (pos.y > ceiling) { pos.y = ceiling; vel.y = Math.min(vel.y, 0); }
}
