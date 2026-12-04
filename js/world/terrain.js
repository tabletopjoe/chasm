// =====================================================================
// Terrain: the level's ground height function, and a big plane whose
// vertices are lifted by it, with a color per triangle — sandy rust in
// the lows, deeper rust up high, gray-brown rock on steep slopes, plus
// random speckle for "pebbly".
// =====================================================================
import * as THREE from "three";
import { smoothstep, noise, fbm } from "../core/math.js";

// The ground height at any (x, z), from the level's terrain settings.
// Used both to BUILD the terrain mesh and to COLLIDE with it, so what you
// see is what you stand on.
export function makeHeightField(terrain) {
  const { dunes, lumps, rim } = terrain;
  return function heightAt(x, z) {
    let h = (fbm(x * dunes.scale, z * dunes.scale, dunes.octaves) - 0.5) * dunes.height; // big rolling dunes
    h += (noise(x * lumps.scale, z * lumps.scale) - 0.5) * lumps.height;               // small lumps
    const r = Math.hypot(x, z);
    h += smoothstep(r, rim.from, rim.to) * rim.height;                                 // a rising rim that hides the world's edge
    return h;
  };
}

export function buildTerrain(level, heightAt, rand, root) {
  const TERRAIN_SIZE = level.terrain.size, TERRAIN_SEGMENTS = level.terrain.segments;
  let terrainGeo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
  terrainGeo.rotateX(-Math.PI / 2); // lay it flat: now x/z are the ground, y is up
  const tp = terrainGeo.attributes.position;
  for (let i = 0; i < tp.count; i++) tp.setY(i, heightAt(tp.getX(i), tp.getZ(i)));
  // Non-indexed = every triangle has its own 3 vertices, so each can get its own color.
  terrainGeo = terrainGeo.toNonIndexed();
  terrainGeo.computeVertexNormals();

  const TC = level.terrain.colors;
  const SAND = new THREE.Color(TC.low), RUST = new THREE.Color(TC.high), ROCK = new THREE.Color(TC.steep);
  const colors = new Float32Array(terrainGeo.attributes.position.count * 3);
  const pos = terrainGeo.attributes.position, nrm = terrainGeo.attributes.normal;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    const hAvg = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const flatness = nrm.getY(i); // 1 = flat ground, lower = steeper
    c.copy(SAND).lerp(RUST, smoothstep(hAvg, TC.lowAt, TC.highAt));
    c.lerp(ROCK, Math.min(1, Math.max(0, (0.9 - flatness) * 4)));
    let shade = 0.85 + rand() * 0.25;
    if (rand() < 0.08) shade *= 0.7; // occasional dark speckle
    c.multiplyScalar(shade);
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  terrainGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const terrain = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }),
  );
  terrain.receiveShadow = true;
  root.add(terrain);
  return terrain;
}
