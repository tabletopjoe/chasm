// =====================================================================
// The world: whichever level is loaded right now. Everything about the
// place she's in — ground height, solid rocks, sky, light, limits —
// lives on the one `world` object, which loadLevel() fills in. Other code
// always reads it through `world.x` (never copies it), so when a new
// level loads, everyone sees the new one.
//
// A level's meshes and lights all go under world.root, a single Group,
// so a level can be taken down by removing that one group.
// =====================================================================
import * as THREE from "three";
import { scene } from "../core/engine.js";
import { mulberry32 } from "../core/math.js";
import { emit } from "../core/events.js";
import { LEVELS } from "../data/levels.js";
import { buildSky, buildEnvMap } from "./sky.js";
import { makeHeightField, buildTerrain } from "./terrain.js";
import { buildScenery } from "./scenery.js";

export const GRAVITY = 25; // world units / s², for her jumps and for falling debris

export const world = {
  id: null,            // key into LEVELS
  level: null,         // the level's definition (data/levels.js)
  root: null,          // Group holding all of the level's meshes and lights
  rand: null,          // the level's seeded random sequence (scenery, rock fragments)
  heightAt: () => 0,   // ground height at (x, z)
  colliders: [],       // solid spheres { x, y, z, r }
  rocks: [],           // destructible rocks { mesh, col, s, stack, level, alive }
  bounds: null,        // { radius, ceiling }
  spawn: null,         // { x, z }
  sky: null, sun: null, sunDir: null,
  envMap: null,        // the sky as a reflection map, for shiny materials
};

export function loadLevel(id) {
  const level = LEVELS[id];
  if (!level) throw new Error(`No level "${id}" in data/levels.js`);
  if (world.root) scene.remove(world.root); // (old level's GPU resources aren't freed yet)

  const root = new THREE.Group();
  root.name = "level:" + id;
  scene.add(root);
  // Fog fades distant things into the horizon color, which sells the depth.
  scene.fog = new THREE.Fog(level.sky.horizon, level.fog.near, level.fog.far);

  const rand = mulberry32(level.seed);
  Object.assign(world, {
    id, level, root, rand,
    heightAt: makeHeightField(level.terrain),
    colliders: [], rocks: [],
    bounds: level.bounds, spawn: level.spawn,
  });
  Object.assign(world, buildSky(level, root));
  world.envMap = buildEnvMap(world.sky);
  buildTerrain(level, world.heightAt, rand, root);
  buildScenery(level, world, rand);

  emit("level:loaded", { id, level });
  return world;
}
