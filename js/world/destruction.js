// =====================================================================
// Destruction: rocks and boulders can be sliced, burned, toppled and
// blown apart.
//   • cutObject() splits a rock (or loose piece) cleanly along a plane:
//     its own geometry is cut in two and the cut faces filled in (fresh,
//     paler rock inside). The halves come loose and fall. Cutting a hoodoo
//     frees everything above the cut, so the column topples the way the
//     swing was going.
//   • A "lava" cut (energy slashes, the beam) does the same, but the cut
//     faces glow molten and slowly cool, with embers and smoke rising.
//   • blast() is an explosion's damage: any rock inside it shatters into
//     flying fragments (and towers above it collapse); small loose bits
//     get flung. Bare ground takes no damage.
//   Loose pieces get simple physics: gravity, bouncing and sliding on the
//   ground, bumping off standing rocks and each other, and going to sleep
//   once they settle.
//
// What does the cutting (swords, beams, orbs) lives in combat/; this file
// only knows how rocks break.
// =====================================================================
import * as THREE from "three";
import { UP, rnd } from "../core/math.js";
import { world, GRAVITY } from "./world.js";
import { makeRockGeometry } from "./scenery.js";
import { emitEmbers, emitPuffs, SMOKE_RGB, DUST_RGB } from "../fx/particles.js";

const CUT_MAT = new THREE.MeshStandardMaterial({ color: 0xd9a06e, flatShading: true, roughness: 0.9 }); // fresh-cut rock
const LAVA_COOL = 5;                     // seconds for a lava cut to cool to a dull glow (e-folding time)
export const MIN_CUT_R = 0.12;           // pieces smaller than this can't be cut again
const MAX_PIECES = 260;                  // loose pieces kept; the oldest settled ones are cleared beyond this
export const pieces = []; // loose debris: { mesh, vel, spin, r, sleep, still, slashId, ownGeo, hot }
const hotMats = []; // lava-cut faces cooling: { mat, t }
const smolders = []; // things still smoking: { piece, t }
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), qSpin = new THREE.Quaternion();

// Every cut (one slash, one beam pulse, one tornado turn …) gets a fresh
// id; a rock or piece remembers the last id that cut it, so each thing is
// cut at most once per cut.
let cutCounter = 0;
export const nextCutId = () => ++cutCounter;

// -- Slicing: split a mesh by a plane (world space), filling the cut. --
// World-space triangles of a mesh: positions (9 per triangle) and which
// material each triangle uses (0 = outside, 1 = a cut face).
function worldTris(mesh) {
  let geo = mesh.geometry;
  if (geo.index) geo = geo.toNonIndexed();
  mesh.updateWorldMatrix(true, false);
  const p = geo.attributes.position, n = p.count / 3;
  const tris = new Float32Array(p.count * 3), mats = new Uint8Array(n);
  for (let i = 0; i < p.count; i++) vA.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(tris, i * 3);
  for (const g of geo.groups) for (let t = g.start / 3; t < (g.start + g.count) / 3; t++) mats[t] = g.materialIndex;
  return { tris, mats };
}
// Split triangles by the plane through P with normal n. Returns the two
// sides' triangles (side 0 = in front of the plane) and the points where
// the plane cut through the surface.
function sliceTris({ tris, mats }, P, n) {
  const sides = [{ v: [], m: [] }, { v: [], m: [] }], cut = [];
  const V = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], ds = [0, 0, 0];
  for (let t = 0; t < mats.length; t++) {
    for (let k = 0; k < 3; k++) { V[k].fromArray(tris, t * 9 + k * 3); ds[k] = vB.subVectors(V[k], P).dot(n); }
    for (let side = 0; side < 2; side++) {
      const sgn = side ? -1 : 1, poly = [];
      for (let k = 0; k < 3; k++) {
        const a = V[k], b = V[(k + 1) % 3], da = ds[k] * sgn, db = ds[(k + 1) % 3] * sgn;
        if (da >= 0) poly.push(a.clone());
        if ((da >= 0) !== (db >= 0)) {
          const x = a.clone().lerp(b, da / (da - db));
          poly.push(x);
          if (side === 0) cut.push(x);
        }
      }
      for (let k = 1; k + 1 < poly.length; k++) {
        sides[side].v.push(poly[0], poly[k], poly[k + 1]);
        sides[side].m.push(mats[t]);
      }
    }
  }
  return { sides, cut };
}
// Fill the cut: a fan of triangles over the cut outline, facing out of
// each side's piece (side 0's face looks back along -n, side 1's along +n).
function capTris(cut, n) {
  const pts = [];
  for (const p of cut) if (!pts.some((q) => q.distanceToSquared(p) < 1e-8)) pts.push(p);
  if (pts.length < 3) return [[], []];
  const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize();
  const w = new THREE.Vector3().crossVectors(n, u);
  pts.sort((p, q) => Math.atan2(vA.subVectors(p, c).dot(w), vA.dot(u)) - Math.atan2(vB.subVectors(q, c).dot(w), vB.dot(u)));
  const front = [], back = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    back.push(c, a, b);   // counter-clockwise about +n
    front.push(c, b, a);  // …and the other way about
  }
  return [front, back];
}
// Build a loose piece from world-space triangles: centred on itself,
// outside faces first (material 0), cut faces after (material 1).
function buildPiece(side, cap, outerMat, capMat) {
  const verts = [], order = [];
  for (const pass of [0, 1]) {
    side.m.forEach((m, t) => { if (m === pass) order.push(side.v[t * 3], side.v[t * 3 + 1], side.v[t * 3 + 2]); });
    if (pass === 0) verts.push(order.length);
  }
  const all = order.concat(cap);
  if (all.length < 12) return null;
  const box = new THREE.Box3().setFromPoints(all), centre = box.getCenter(new THREE.Vector3());
  let r = 0;
  const pos = new Float32Array(all.length * 3);
  all.forEach((p, i) => { vA.subVectors(p, centre).toArray(pos, i * 3); r = Math.max(r, vA.length()); });
  if (r < 0.03) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.addGroup(0, verts[0], 0);
  geo.addGroup(verts[0], all.length - verts[0], 1);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, [outerMat, capMat]);
  mesh.position.copy(centre);
  mesh.castShadow = mesh.receiveShadow = true;
  world.root.add(mesh);
  return addPiece(mesh, r * 0.8, true);
}
function addPiece(mesh, r, ownGeo, vel = new THREE.Vector3(), spin = new THREE.Vector3()) {
  const piece = { mesh, vel, spin, r, sleep: false, still: 0, slashId: -1, ownGeo };
  pieces.push(piece);
  if (pieces.length > MAX_PIECES) {   // clear the oldest settled piece
    const i = pieces.findIndex((p) => p.sleep);
    removePiece(pieces[i >= 0 ? i : 0]);
  }
  return piece;
}
function removePiece(piece) {
  const i = pieces.indexOf(piece);
  if (i >= 0) pieces.splice(i, 1);
  piece.mesh.removeFromParent();
  if (piece.ownGeo) piece.mesh.geometry.dispose();
}
const outerMatOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);
const capMatOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material[1] : null);
function lavaMat() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a1610, emissive: 0xff6a1f, emissiveIntensity: 3.2, flatShading: true, roughness: 0.7 });
  hotMats.push({ mat, t: 0 });
  return mat;
}
// Take a standing rock out of the world (its collider too).
function retireRock(rock) {
  rock.alive = false;
  if (!rock.enemy) world.broken.add(rock.id); // stays broken if its chunk unloads and comes back (enemies' parts never come back: no need, and an endless level would pile them up)
  const i = world.colliders.indexOf(rock.col);
  if (i >= 0) world.colliders.splice(i, 1);
}
// A standing rock comes loose (whatever held it up is gone): it stops
// being solid and falls as a loose piece with velocity `vel`, tumbling.
export function loosen(rock, vel = new THREE.Vector3(), spin = new THREE.Vector3(rnd(-2, 2), rnd(-2, 2), rnd(-2, 2))) {
  if (!rock.alive) return;
  retireRock(rock);
  addPiece(rock.mesh, rock.s * 0.8, false, vel.clone(), spin);
}
// Everything stacked above `rock` comes loose and topples toward `dir`
// (higher rocks lean out further, so the column tips rather than drops).
function unsupport(rock, dir) {
  if (!rock.stack) return;
  for (const other of rock.stack) {
    if (other.level <= rock.level || !other.alive) continue;
    retireRock(other);
    const lift = other.level - rock.level;
    const vel = new THREE.Vector3(dir.x, 0, dir.z).normalize().multiplyScalar(0.5 + 0.35 * lift);
    const spin = new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(0.6 + 0.2 * lift);
    addPiece(other.mesh, other.s * 0.8, false, vel, spin);
  }
}
// Cut a rock or loose piece along the plane through P with normal n.
// `push` = the swing's direction; `lava` = an energy cut.
export function cutObject(obj, P, n, push, lava, slashId) {
  const mesh = obj.mesh;
  const { sides, cut } = sliceTris(worldTris(mesh), P, n);
  if (!sides[0].v.length || !sides[1].v.length) return false;   // the plane missed it
  const caps = capTris(cut, n);
  const capMat = lava ? lavaMat() : capMatOf(mesh) || CUT_MAT;
  const halves = [buildPiece(sides[0], caps[0], outerMatOf(mesh), capMat), buildPiece(sides[1], caps[1], outerMatOf(mesh), capMat)];
  if (!halves[0] || !halves[1]) { halves.forEach((h) => h && removePiece(h)); return false; }
  const base = obj.vel ? obj.vel : new THREE.Vector3();
  if (obj.col) { retireRock(obj); mesh.removeFromParent(); unsupport(obj, push); }
  else removePiece(obj);
  // The halves part along the cut; the upper one slides off with the swing.
  const upper = halves[0].mesh.position.y > halves[1].mesh.position.y ? 0 : 1;
  halves.forEach((h, i) => {
    h.slashId = slashId;
    h.vel.copy(base).addScaledVector(n, i === 0 ? 0.9 : -0.9).addScaledVector(push, i === upper ? 1.4 : 0.3);
    if (i === upper) h.vel.y += 1.2;
    h.spin.set(rnd(-1.5, 1.5), rnd(-1.5, 1.5), rnd(-1.5, 1.5));
    if (lava) { h.hot = true; smolders.push({ piece: h, t: 0 }); }
  });
  const mid = cut.length ? cut.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / cut.length) : P;
  if (lava) { emitEmbers(mid, 40, 2.5, 0.2); emitPuffs(mid, 6, 0.3, SMOKE_RGB, 0.55, 1.2); }
  else emitPuffs(mid, 5, 0.25, DUST_RGB, 0.35, 0.4, 1.4);
  return true;
}

// Things that can be cut right now: [obj, centre, radius] for every
// standing rock and every loose piece big enough.
export function cuttables() {
  const out = [];
  for (const rock of world.rocks) if (rock.alive) out.push([rock, rock.mesh.position, rock.col.r]);
  for (const p of pieces) if (p.r > MIN_CUT_R) out.push([p, p.mesh.position, p.r]);
  return out;
}

// -- Blasts: an explosion of radius R at `at`. --
export function blast(at, R) {
  for (const rock of world.rocks.slice()) {
    if (rock.alive && rock.mesh.position.distanceTo(at) - rock.col.r < R) shatter(rock, at, R);
  }
  for (const p of pieces.slice()) {
    const d = p.mesh.position.distanceTo(at);
    if (d - p.r >= R * 1.6) continue;
    if (d - p.r < R && p.r > 0.3) shatter(p, at, R);
    else fling(p, at, R * 1.6, 9);
  }
}
function fling(p, at, reach, power) {
  vA.subVectors(p.mesh.position, at);
  const d = Math.max(0.2, vA.length()), k = Math.max(0, 1 - d / reach);
  p.vel.addScaledVector(vA.normalize(), power * k).add(vB.set(0, power * 0.5 * k, 0));
  p.spin.add(vB.set(rnd(-6, 6), rnd(-6, 6), rnd(-6, 6)).multiplyScalar(k));
  p.sleep = false; p.still = 0;
}
let fragGeos = null;
function shatter(obj, at, R) {
  fragGeos ??= Array.from({ length: 5 }, () => makeRockGeometry(0, 0.7 + Math.random() * 0.3, world.rand));
  const centre = obj.mesh.position.clone(), r = obj.col ? obj.col.r : obj.r, mat = outerMatOf(obj.mesh);
  if (obj.col) { retireRock(obj); obj.mesh.removeFromParent(); unsupport(obj, vA.subVectors(centre, at).setY(0)); }
  else removePiece(obj);
  const n = Math.max(4, Math.min(12, Math.round(r * 5)));
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(fragGeos[i % fragGeos.length], mat);
    const s = r * 0.34 * rnd(0.6, 1.3);
    m.scale.setScalar(s);
    m.position.copy(centre).add(vB.set(rnd(-1, 1), rnd(-0.5, 1), rnd(-1, 1)).multiplyScalar(r * 0.55));
    m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
    m.castShadow = true;
    world.root.add(m);
    const p = addPiece(m, s * 0.8, false);
    fling(p, at, R + r * 2, 11);
    p.vel.y += rnd(2, 5);
  }
  emitPuffs(centre, Math.round(4 + r * 3), r * 0.6, DUST_RGB, 0.5, 0.8, 3);
}

// A new level is loading: the old level's debris went with its root group,
// so forget about it here too.
export function clearDestruction() {
  pieces.length = 0; hotMats.length = 0; smolders.length = 0;
}

// -- Each frame: loose pieces, cooling lava, smoke. --
export function updateDestruction(dt) {
  const { heightAt, colliders } = world;
  // Loose pieces.
  for (const p of pieces) {
    if (p.sleep) continue;
    const pos = p.mesh.position;
    p.vel.y -= GRAVITY * dt;
    pos.addScaledVector(p.vel, dt);
    const w = p.spin.length();
    if (w > 1e-4) p.mesh.quaternion.premultiply(qSpin.setFromAxisAngle(vA.copy(p.spin).multiplyScalar(1 / w), w * dt));
    let grounded = false;
    const gy = heightAt(pos.x, pos.z) + p.r * 0.6;
    if (pos.y < gy) {                       // bounce, then slide to a stop
      pos.y = gy;
      if (p.vel.y < 0) p.vel.y *= -0.25;
      const f = Math.max(0, 1 - 3.5 * dt);
      p.vel.x *= f; p.vel.z *= f;
      p.spin.multiplyScalar(Math.max(0, 1 - 3 * dt));
      grounded = true;
    }
    // Bump off standing rocks and other pieces.
    const bump = (cx, cy, cz, reach, other) => {
      vA.set(pos.x - cx, pos.y - cy, pos.z - cz);
      const d = vA.length();
      if (d >= reach || d === 0) return;
      vA.multiplyScalar(1 / d);
      const share = other && !other.sleep ? 0.5 : 1;
      pos.addScaledVector(vA, (reach - d) * share);
      if (other && !other.sleep) other.mesh.position.addScaledVector(vA, -(reach - d) * 0.5);
      const vn = p.vel.dot(vA);
      if (vn < 0) p.vel.addScaledVector(vA, -vn * 1.3);
      if (vA.y > 0.6) grounded = true;
    };
    for (const col of colliders) {
      const reach = col.r + p.r * 0.8;
      if (Math.abs(pos.x - col.x) < reach && Math.abs(pos.z - col.z) < reach) bump(col.x, col.y, col.z, reach, null);
    }
    for (const q of pieces) {
      if (q === p) continue;
      const reach = (p.r + q.r) * 0.8, c = q.mesh.position;
      if (Math.abs(pos.x - c.x) < reach && Math.abs(pos.z - c.z) < reach) bump(c.x, c.y, c.z, reach, q);
    }
    // Settled long enough: go to sleep.
    if (grounded && p.vel.lengthSq() < 0.1 && p.spin.lengthSq() < 0.3) {
      if ((p.still += dt) > 0.6) { p.sleep = true; p.vel.set(0, 0, 0); p.spin.set(0, 0, 0); }
    } else p.still = 0;
  }
  // Lava cuts cool: bright orange → deep red → dark.
  for (let i = hotMats.length - 1; i >= 0; i--) {
    const h = hotMats[i];
    h.t += dt;
    const k = Math.exp(-h.t / LAVA_COOL);
    h.mat.emissive.setRGB(1, 0.05 + 0.37 * k, 0.12 * k);
    h.mat.emissiveIntensity = 3.2 * k;
    if (k < 0.01) { h.mat.emissiveIntensity = 0; hotMats.splice(i, 1); }
  }
  // …smouldering as they do.
  for (let i = smolders.length - 1; i >= 0; i--) {
    const s = smolders[i];
    s.t += dt;
    const k = Math.exp(-s.t / LAVA_COOL);
    if (k < 0.05 || !pieces.includes(s.piece)) { smolders.splice(i, 1); continue; }
    const at = s.piece.mesh.position;
    if (Math.random() < 30 * k * dt) emitEmbers(at, 1, 0.8, s.piece.r * 0.5);
    if (Math.random() < 6 * k * dt) emitPuffs(at, 1, s.piece.r * 0.4, SMOKE_RGB, 0.45 * k + 0.1, 1.4, 3);
  }
}
