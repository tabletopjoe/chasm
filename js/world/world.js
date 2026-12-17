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
// zone she's in, up to date each frame. A hub (hub.js) is small and
// built whole, with portal doors to other levels (portalAt()). An ocean
// (ocean.js) is open water whose surface is the ground.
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
import { buildHub } from "./hub.js";
import { buildOcean } from "./ocean.js";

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
  portals: [],         // portal doors in this level (the hub's): { to, name, color, x, z, nx, nz, halfWidth, height, arrive }
  map: null,           // how the map (ui/map.js) draws this level, see there: { range, relief, ring?, colorAt(), or fill, grid?, home? }
  sky: null, sun: null, hemi: null, sunDir: null,
  envMap: null,        // the sky as a reflection map, for shiny materials
};

// What the loaded level's kind does each frame and at its edges (set by
// loadLevel): { update(dt, x, z, budgetMs), keepInBounds(pos, vel) }.
let active = null;
const brokenByLevel = new Map(); // level id → broken rock ids, so they stay gone if she comes back

// Take the current level down and free its GPU memory (geometry, materials
// and their textures). Shared shapes are simply re-uploaded if used again.
function unloadLevel() {
  if (!world.root) return;
  scene.remove(world.root);
  world.root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material ?? [])) { m.map?.dispose(); m.dispose(); }
  });
  world.root = null;
}

// Build level `id`. opts.doors: the hub's doors, [{ to, name, color }]
// (game/travel.js decides which areas are open). Starting a level also
// means clearing what belonged to the old one elsewhere (debris, enemies,
// where she stands): game/travel.js does that round this.
export function loadLevel(id, opts = {}) {
  const level = LEVELS[id];
  if (!level) throw new Error(`No level "${id}" in data/levels.js`);
  unloadLevel();

  const root = new THREE.Group();
  root.name = "level:" + id;
  scene.add(root);
  // Fog fades distant things into the horizon colour, which sells the
  // depth — and hides where the streamed-in world stops.
  scene.fog = new THREE.Fog(0, 1, 2);
  if (!brokenByLevel.has(id)) brokenByLevel.set(id, new Set());
  Object.assign(world, {
    id, level, root, rand: mulberry32(level.seed),
    heightAt: () => 0, pathX: () => 0,
    zoneWeights: new Float32Array(level.zones.length), zone: null,
    colliders: [], rocks: [], portals: [], broken: brokenByLevel.get(id),
    spawn: level.spawn,
  });
  Object.assign(world, buildSky(level, root));
  world.envMap ??= buildEnvMap(world.sky); // made once, from the first level: her armour keeps reflecting that sky

  if (level.kind === "hub") active = startHub(level, root, opts.doors ?? []);
  else if (level.kind === "ocean") active = startOcean(level, root);
  else active = startPath(level, root);

  updateWorld(0, level.spawn.x, level.spawn.z, Infinity); // build everything around spawn now
  emit("level:loaded", { id, level });
  return world;
}

// A path level: zones blended along a valley, streamed in chunks.
function startPath(level, root) {
  const weightsAt = makeZoneWeights(level);
  const pathX = makePathX(level);
  const heightAt = makeHeightField(level, weightsAt, pathX);
  Object.assign(world, { heightAt, pathX });
  const ctx = { level, heightAt, weightsAt, pathX, paint: makeGroundPainter(level, weightsAt) };
  world.chunks = makeChunks(ctx, makeSceneryKit(level), world);
  const wLimit = new Float32Array(16), wMap = new Float32Array(16);
  // The map: the ground's own colours; dimmed where she can't go.
  world.map = {
    range: level.map?.range ?? 320, relief: true,
    colorAt(x, z, h, flat, out) {
      ctx.paint(x, z, h, flat, out);
      const w = weightsAt(x, z, wMap);
      const reach = mixNum(w, level.zones, (Z) => Z.halfWidth + Z.bounds.margin);
      const zMax = level.path.start.z + level.path.start.ramp * 0.3, zMin = -(level.path.end.at + level.path.end.ramp * 0.3);
      if (Math.abs(x - pathX(z)) > reach || z > zMax || z < zMin) out.multiplyScalar(0.45);
      return 1;
    },
  };
  return {
    // Blend the sky/fog/light for where she is, stream chunks round her.
    update(dt, x, z, budgetMs) {
      const w = weightsAt(x, z, world.zoneWeights);
      applyAtmosphere(world, scene.fog, w);
      world.pending = world.chunks.update(x, z, scene.fog.far, budgetMs);
    },
    // Within the valley (she can go a zone's `bounds.margin` up its walls),
    // between the closed ends, and under the height limit.
    keepInBounds(pos, vel) {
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
    },
  };
}

// The hub: one small built space (hub.js), always the same air.
function startHub(level, root, doors) {
  const hub = buildHub(level, root, doors);
  Object.assign(world, { heightAt: hub.heightAt, colliders: hub.colliders, portals: hub.portals, chunks: null, pending: 0 });
  world.zoneWeights[0] = 1;
  // The map: the floor, nothing round it (the doors are drawn from world.portals).
  const floor = new THREE.Color(level.floor.color), R = level.floor.radius;
  world.map = {
    range: level.map?.range ?? 80, relief: false, ring: { x: 0, z: 0, r: R },
    colorAt(x, z, h, flat, out) { out.copy(floor); return Math.hypot(x, z) <= R ? 1 : 0; },
  };
  return {
    update(dt) { applyAtmosphere(world, scene.fog, world.zoneWeights); hub.update(dt); },
    keepInBounds: hub.keepInBounds,
  };
}

// The ocean: open water (ocean.js) under one sky. The ground is the
// water's surface, waves and all. Endless unless it has a bounds.radius.
function startOcean(level, root) {
  const sea = buildOcean(level, root, world);
  Object.assign(world, { heightAt: sea.heightAt, chunks: null, pending: 0 });
  world.zoneWeights[0] = 1;
  // The map: flat water (the waves move too fast to draw). Endless: a
  // grid drifting past shows her moving, and a marker shows the way back
  // to where she came in. Bounded: darker past where she can go.
  const water = new THREE.Color(level.water.shallow).lerp(new THREE.Color(level.water.deep), 0.4);
  const { radius } = level.bounds, { x: sx, z: sz } = level.spawn;
  world.map = radius ? {
    range: level.map?.range ?? 320, relief: false, ring: { x: sx, z: sz, r: radius },
    colorAt(x, z, h, flat, out) {
      out.copy(water);
      if (Math.hypot(x - sx, z - sz) > radius) out.multiplyScalar(0.45);
      return 1;
    },
  } : { range: level.map?.range ?? 400, fill: water, grid: level.map?.grid ?? 100, home: { x: sx, z: sz } };
  return {
    update(dt, x, z) { applyAtmosphere(world, scene.fog, world.zoneWeights); sea.update(dt, x, z); },
    keepInBounds: sea.keepInBounds,
  };
}

// Each frame (main.js): keep the level up to date round her (sky, fog,
// streaming, animation), and announce when she crosses into another zone.
export function updateWorld(dt, x, z, budgetMs = STREAM_BUDGET_MS) {
  active.update(dt, x, z, budgetMs);
  const zone = world.level.zones[dominant(world.zoneWeights)];
  if (zone !== world.zone) {
    const from = world.zone;
    world.zone = zone;
    if (from) emit("zone:entered", { zone, from });
  }
}

// The portal door she's stepping through, if any: inside the door's
// opening and within half a stride of its surface.
export function portalAt(pos) {
  for (const p of world.portals) {
    const dx = pos.x - p.x, dz = pos.z - p.z;
    const depth = dx * p.nx + dz * p.nz;          // in front (+) / behind (−) the surface
    const side = dx * p.nz - dz * p.nx;           // along the door's width
    if (Math.abs(depth) < 0.5 && Math.abs(side) < p.halfWidth - 0.2 && pos.y < p.height - 0.5) return p;
  }
  return null;
}

// Keep a position inside the level (cancels velocity pushing outward):
// invisible walls at its edges and a height limit.
export function keepInBounds(pos, vel) { active.keepInBounds(pos, vel); }
