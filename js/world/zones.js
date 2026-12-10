// =====================================================================
// Zones: a path level is a run of zones (desert, foothills, …) laid
// one after another along the valley. This works out how much of each
// zone is at any spot — a set of weights that add up to 1 — so ground,
// colours, scenery, sky and fog can all blend from one zone into the next.
//
// The border between two zones is a wide soft band (`blend`), and it
// wanders (`borderWobble`) so it never reads as a straight line.
// =====================================================================
import { smoothstep, noise } from "../core/math.js";

// Returns weightsAt(x, z, out): fills `out` (one number per zone) and
// returns it.
export function makeZoneWeights(level) {
  const { zones, blend, borderWobble } = level;
  const half = blend / 2;
  return function weightsAt(x, z, out) {
    const along = -z + (noise(x * 0.003 + 31.7, z * 0.003 - 17.3) - 0.5) * borderWobble;
    for (let i = 0; i < zones.length; i++) {
      const start = i === 0 ? 1 : smoothstep(along, zones[i].from - half, zones[i].from + half);
      const next = i + 1 < zones.length ? smoothstep(along, zones[i + 1].from - half, zones[i + 1].from + half) : 0;
      out[i] = start - next;
    }
    return out;
  };
}

// The centre line of the valley: x at a given z.
export function makePathX(level) {
  const waves = level.path.meander.map(([amp, wl]) => [amp, (Math.PI * 2) / wl]);
  return (z) => {
    let x = 0;
    for (const [amp, k] of waves) x += amp * Math.sin(z * k);
    return x;
  };
}

// A number blended over the zones, e.g. mixNum(w, zones, (z) => z.halfWidth).
export function mixNum(w, zones, get) {
  let v = 0;
  for (let i = 0; i < zones.length; i++) if (w[i] > 1e-4) v += w[i] * get(zones[i]);
  return v;
}

// The zone with the most weight.
export function dominant(w) {
  let best = 0;
  for (let i = 1; i < w.length; i++) if (w[i] > w[best]) best = i;
  return best;
}
