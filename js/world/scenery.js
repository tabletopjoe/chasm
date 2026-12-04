// =====================================================================
// Scenery: boulders, pebbles, rock stacks ("hoodoos") and distant mesas,
// scattered from the level's `scatter` settings. Rocks are icosahedrons
// with their corners randomly pushed in/out.
//
// Every solid rock gets a sphere collider (world.colliders) so we can't
// fly through it, and an entry in world.rocks so it can be destroyed
// (see destruction.js).
// =====================================================================
import * as THREE from "three";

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

// Scatter the level's scenery into `world.root`, filling world.colliders
// and world.rocks. `rand` is the level's seeded random sequence.
export function buildScenery(level, world, rand) {
  const { heightAt, root, colliders, rocks } = world;
  const SCATTER = level.scatter;
  const ROCK_COLORS = SCATTER.rockColors;
  const rockColor = () => ROCK_COLORS[Math.floor(rand() * ROCK_COLORS.length)];

  const boulderGeos = Array.from({ length: 6 }, () => makeRockGeometry(1, 0.6 + rand() * 0.3, rand));
  const stackGeos = Array.from({ length: 6 }, () => makeRockGeometry(1, 0.8, rand));
  const capGeos = Array.from({ length: 3 }, () => makeRockGeometry(1, 0.45, rand));

  // A rock: its mesh, collider { x, y, z, r }, size, and — for hoodoos —
  // the column it belongs to and how high up it sits.
  function addRock(geo, x, y, z, s, color) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.95 }));
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    m.rotation.y = rand() * Math.PI * 2;
    m.castShadow = m.receiveShadow = true;
    root.add(m);
    const col = { x, y, z, r: s * 0.85 };
    colliders.push(col);
    const rock = { mesh: m, col, s, stack: null, level: 0, alive: true };
    rocks.push(rock);
    return rock;
  }

  // A random spot in a ring around the world's centre.
  function ringSpot(minR, maxR) {
    const a = rand() * Math.PI * 2, r = minR + rand() * (maxR - minR);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  // Boulders: mostly small, a few big (rand() cubed skews toward small).
  for (let i = 0; i < SCATTER.boulders.count; i++) {
    const [x, z] = ringSpot(...SCATTER.boulders.ring);
    const s = 0.5 + rand() ** 3 * 3.5;
    if (Math.hypot(x - level.spawn.x, z - level.spawn.z) < 10 + s * 6) continue; // keep big rocks away from spawn so the view opens up
    addRock(boulderGeos[i % boulderGeos.length], x, heightAt(x, z) + s * 0.25, z, s, rockColor());
  }

  // Hoodoos: stacked rocks with a wide flat cap — landmarks to fly around.
  for (let i = 0; i < SCATTER.hoodoos.count; i++) {
    const [x, z] = ringSpot(...SCATTER.hoodoos.ring);
    let y = heightAt(x, z) - 0.5;
    const base = 1.6 + rand() * 1.6;
    const segments = 3 + Math.floor(rand() * 5);
    const stack = []; // bottom to top; knocking one out drops everything above it
    const stackUp = (rock) => { rock.stack = stack; rock.level = stack.length; stack.push(rock); };
    for (let k = 0; k < segments; k++) {
      const s = base * (1 - k * 0.07) * (0.8 + rand() * 0.3);
      y += s * 0.7;
      stackUp(addRock(stackGeos[(i + k) % stackGeos.length], x, y, z, s, k % 2 ? 0xa0522d : 0x8b3a1e));
      y += s * 0.7;
    }
    stackUp(addRock(capGeos[i % capGeos.length], x, y + base * 0.2, z, base * 1.4, 0x5e2c1a));
  }

  // Pebbles: thousands of tiny rocks drawn in ONE draw call with InstancedMesh.
  const PEBBLES = SCATTER.pebbles.count;
  const pebbles = new THREE.InstancedMesh(
    makeRockGeometry(0, 0.6, rand),
    new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }),
    PEBBLES,
  );
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < PEBBLES; i++) {
    const [x, z] = ringSpot(...SCATTER.pebbles.ring);
    const s = 0.06 + rand() ** 2 * 0.3;
    pv.set(x, heightAt(x, z) + s * 0.2, z);
    q.setFromEuler(e.set(rand() * 6, rand() * 6, rand() * 6));
    mtx.compose(pv, q, sv.setScalar(s));
    pebbles.setMatrixAt(i, mtx);
    pebbles.setColorAt(i, c.setHex(rockColor()));
  }
  pebbles.receiveShadow = true;
  root.add(pebbles);

  // Mesas: flat-topped 8-sided towers far out, silhouetted against the sky.
  const MESAS = SCATTER.mesas;
  for (let i = 0; i < MESAS.count; i++) {
    const a = (i / MESAS.count) * Math.PI * 2 + rand() * 0.3;      // evenly round the ring, a little uneven
    const r = MESAS.ring[0] + rand() * (MESAS.ring[1] - MESAS.ring[0]);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const baseY = heightAt(x, z) - 3;
    const mat = new THREE.MeshStandardMaterial({ color: rand() < 0.5 ? 0x6a2e1c : 0x7d3a22, flatShading: true, roughness: 1 });
    const w = 20 + rand() * 25, h = 25 + rand() * 40;
    const tiers = [[w * 0.9, w, h], [w * 0.55, w * 0.65, h * 0.35]]; // [topRadius, bottomRadius, height]
    let y = baseY;
    for (const [rt, rb, th] of tiers) {
      const g = new THREE.CylinderGeometry(rt, rb, th, 8);
      g.translate(0, th / 2, 0);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      m.rotation.y = rand() * Math.PI;
      root.add(m);
      y += th;
      if (rand() < 0.4) break; // some mesas have only one tier
    }
  }
}
