// =====================================================================
// Terrain: the level's ground height at any (x, z), how to colour it,
// and how to build one square chunk of it as a mesh.
//
// Height = each zone's own noise layers (blended by zone weight)
//        + walls rising either side of the valley's centre line
//        + the closed-off start and end of the path.
//
// Colour is per triangle: each zone's low / high / steep (/ snow)
// colours by height and slope, blended by zone weight, plus a little
// speckle. The speckle comes from a hash of the triangle's position (not
// a random sequence), so a chunk looks the same each time it's rebuilt.
// =====================================================================
import * as THREE from "three";
import { smoothstep, noise, fbm, hash } from "../core/math.js";

// Ridged noise: sharp crests where smooth noise would have round tops.
function ridged(x, z, octaves) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise(x * freq, z * freq) * 2 - 1);
    sum += n * n * amp; norm += amp;
    amp *= 0.5; freq *= 2.03;
  }
  return sum / norm; // 0 … 1
}

// The kinds of terrain layer a zone can stack up (see data/levels.js).
const LAYERS = {
  dunes: (L, x, z) => (fbm(x * L.scale, z * L.scale, L.octaves ?? 1) - 0.5) * L.height,
  hills: (L, x, z) => fbm(x * L.scale, z * L.scale, L.octaves ?? 1) * L.height,
  lumps: (L, x, z) => (noise(x * L.scale, z * L.scale) - 0.5) * L.height,
  ridges: (L, x, z) => ridged(x * L.scale, z * L.scale, L.octaves ?? 1) * L.height,
};

// heightAt(x, z) for a path level. Used both to BUILD the ground and to
// COLLIDE with it, so what you see is what you stand on. (Coarse far
// chunks only approximate it, but you're never near those.)
export function makeHeightField(level, weightsAt, pathX) {
  const { zones, path } = level;
  const w = new Float32Array(zones.length);
  return function heightAt(x, z) {
    weightsAt(x, z, w);
    let half = 0, wallH = 0, ramp = 0, h = 0;
    for (let i = 0; i < zones.length; i++) {
      if (w[i] < 1e-4) continue;
      const Z = zones[i];
      half += w[i] * Z.halfWidth; wallH += w[i] * Z.walls.height; ramp += w[i] * Z.walls.ramp;
      h += w[i] * Z.terrain.base;
    }
    // 0 on the valley floor … 1 up on the walls.
    const side = smoothstep(Math.abs(x - pathX(z)), half, half + ramp);
    for (let i = 0; i < zones.length; i++) {
      if (w[i] < 1e-4) continue;
      const layers = zones[i].terrain.layers;
      let zh = 0;
      for (let k = 0; k < layers.length; k++) {
        const L = layers[k];
        let v = LAYERS[L.type](L, x + k * 137.1, z - k * 91.7); // offset each layer so they don't line up
        if (L.valley != null) v *= L.valley + (1 - L.valley) * side;
        zh += v;
      }
      h += w[i] * zh;
    }
    h += side * wallH * (0.55 + 0.9 * fbm(x * 0.006 + 7.3, z * 0.006 + 3.1, 4)); // uneven ridgelines, not a trough
    h += smoothstep(z, path.start.z, path.start.z + path.start.ramp) * path.start.height;
    h += smoothstep(-z, path.end.at, path.end.at + path.end.ramp) * path.end.height;
    return h;
  };
}

// paint(x, z, height, flatness, outColor): the ground's colour at a spot.
// `flatness` is the surface normal's y: 1 = flat, lower = steeper.
export function makeGroundPainter(level, weightsAt) {
  const zones = level.zones.map(({ terrain: { colors: C } }) => ({
    low: new THREE.Color(C.low), high: new THREE.Color(C.high), steep: new THREE.Color(C.steep),
    lowAt: C.lowAt, highAt: C.highAt,
    snow: C.snow != null ? new THREE.Color(C.snow) : null, snowAt: C.snowAt,
  }));
  const w = new Float32Array(zones.length), zc = new THREE.Color();
  return function paint(x, z, h, flatness, out) {
    weightsAt(x, z, w);
    out.setRGB(0, 0, 0);
    for (let i = 0; i < zones.length; i++) {
      if (w[i] < 1e-4) continue;
      const P = zones[i];
      zc.copy(P.low).lerp(P.high, smoothstep(h, P.lowAt, P.highAt));
      zc.lerp(P.steep, Math.min(1, Math.max(0, (0.9 - flatness) * 4)));
      if (P.snow) zc.lerp(P.snow, smoothstep(h, P.snowAt, P.snowAt + 50) * smoothstep(flatness, 0.3, 0.55));
      out.r += zc.r * w[i]; out.g += zc.g * w[i]; out.b += zc.b * w[i];
    }
    return out;
  };
}

// One chunk of ground: a `size`-square starting at (x0, z0), `segs` cells
// across. Around its edge hangs a "skirt" — a strip dropped straight
// down — so where it meets a coarser neighbour there's no crack to see
// the sky through.
export function buildGroundGeometry(heightAt, paint, x0, z0, size, segs) {
  const step = size / segs, skirt = 4 + step * 3;
  const n = segs + 3; // grid points across, including the skirt ring
  const P = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const ci = Math.min(segs, Math.max(0, i - 1)), cj = Math.min(segs, Math.max(0, j - 1));
      const x = x0 + ci * step, z = z0 + cj * step;
      let y = heightAt(x, z);
      if (ci !== i - 1 || cj !== j - 1) y -= skirt; // skirt ring: same spot, dropped
      P.set([x, y, z], (j * n + i) * 3);
    }
  }
  const cells = (n - 1) * (n - 1);
  const pos = new Float32Array(cells * 18), col = new Float32Array(cells * 18);
  const c = new THREE.Color();
  let o = 0;
  // A triangle a → b → d (grid indices), wound so it faces up.
  function tri(a, b, d) {
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const bx = P[b * 3] - ax, by = P[b * 3 + 1] - ay, bz = P[b * 3 + 2] - az;
    const dx = P[d * 3] - ax, dy = P[d * 3 + 1] - ay, dz = P[d * 3 + 2] - az;
    const nx = by * dz - bz * dy, ny = bz * dx - bx * dz, nz = bx * dy - by * dx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const cx = ax + (bx + dx) / 3, cy = ay + (by + dy) / 3, cz = az + (bz + dz) / 3;
    paint(cx, cz, cy, ny / len, c);
    const qx = Math.round(cx * 2), qz = Math.round(cz * 2);
    let shade = 0.85 + hash(qx, qz) * 0.25;
    if (hash(qx + 9157, qz - 5303) < 0.08) shade *= 0.7; // occasional dark speckle
    c.multiplyScalar(shade);
    for (const v of [a, b, d]) {
      pos[o] = P[v * 3]; pos[o + 1] = P[v * 3 + 1]; pos[o + 2] = P[v * 3 + 2];
      col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
      o += 3;
    }
  }
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const A = j * n + i, B = A + n, C = A + 1, D = A + n + 1; // B: next row (+z), C: next column (+x)
      tri(A, B, C);
      tri(B, D, C);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function makeGroundMaterial() {
  return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, side: THREE.DoubleSide });
}
