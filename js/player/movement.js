// =====================================================================
// The player's position and movement. Three modes:
//    ground — walk; tap Space to jump.
//    air    — a normal jump arc with gravity. Hold Space past
//             HOLD_TO_FLY seconds (on the ground or mid-jump) to lift off.
//    fly    — hover: no gravity. Space rises, Shift sinks, W flies where
//             you look. Let go of everything and you drift to a stop.
//             Sinking onto the ground (or a rock top) lands you.
//
//    Instead of raw accelerations we "steer" the velocity toward a target
//    velocity each frame: vel.lerp(target, 1 - e^(-rate·dt)). Higher rate
//    = snappier. It's frame-rate independent and easy to tune.
// =====================================================================
import * as THREE from "three";
import { keys, look, updateLookDir } from "../core/input.js";
import { dev } from "../core/dev.js";
import { world, GRAVITY, keepInBounds } from "../world/world.js";
import { PLAYER_RADIUS, PLAYER_HEIGHT } from "./config.js";

export const player = {
  pos: new THREE.Vector3(),
  vel: new THREE.Vector3(),
  mode: "ground", // "ground" | "air" (jumping/falling) | "fly" (hovering)
  boosting: false,
  knocked: 0,     // seconds left of being knocked about (flying: her controls barely hold her)
};

// A blow from `from` (a point): thrown away from it, and up a little.
const vK = new THREE.Vector3();
export function knockPlayer(from, strength) {
  vK.subVectors(player.pos, from); vK.y = 0;
  if (vK.lengthSq() < 1e-6) vK.set(Math.random() - 0.5, 0, Math.random() - 0.5);
  vK.normalize(); vK.y = 0.45;
  player.vel.addScaledVector(vK.normalize(), strength);
  if (player.mode === "ground") player.mode = "air";
  player.knocked = 0.5;
}

// Put her on the ground at the level's spawn point, at rest.
export function spawnPlayer() {
  const { x, z } = world.spawn;
  player.pos.set(x, world.heightAt(x, z), z);
  player.vel.set(0, 0, 0);
  player.mode = "ground";
}

// Saving: where she is, which way she's looking, and whether she's flying.
export function savePlayer() {
  const { pos } = player;
  return { x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2), yaw: +look.yaw.toFixed(3), pitch: +look.pitch.toFixed(3), flying: player.mode === "fly" };
}
export function loadPlayer({ x, y, z, yaw, pitch, flying }) {
  const ground = world.heightAt(x, z);
  player.pos.set(x, Math.max(y, ground), z); // never under the ground, even if the ground has changed since
  player.vel.set(0, 0, 0);
  player.mode = flying && y > ground + 0.05 ? "fly" : "ground";
  look.yaw = yaw; look.pitch = pitch;
  keepInBounds(player.pos, player.vel);
}

// Space: tap = jump/hop, hold = fly. The hold is measured in real time
// (performance.now, not game frames), so a laggy frame can't shorten it.
let spaceDownAt = 0;     // when Space went down (ms)
let jumpPressed = false; // set on the frame Space goes DOWN (a "tap"), consumed in updateMovement()
export function pressJump() { jumpPressed = true; spaceDownAt = performance.now(); }

export const WALK_SPEED = 7;
const GROUND_RESPONSE = 10; // how snappy walking is
const AIR_CONTROL = 3;      // steering while jumping (weaker than on the ground)
const JUMP_SPEED = 9;

const HOLD_TO_FLY = 0.2;    // seconds Space must be held to start flying
export const FLY_SPEED = 14;       // max speed from WASD while flying
const RISE_SPEED = 8;       // Space held
const SINK_SPEED = 8;       // Shift held
const FLY_RESPONSE = 4;     // how fast you reach your target speed with input held
const FLY_DRIFT = 2;        // how fast you drift to a stop with no input (lower = floatier)
const HOP_SPEED = 6;        // a Space TAP while flying gives this upward burst

export const BOOST_SPEED = 40;     // top speed while holding F (flying only)
const BOOST_RESPONSE = 1.5; // wind-up: lower = takes longer to reach full boost
const BOOST_COAST = 1.2;    // how fast you slow back down after letting go of F
export const FOV_NORMAL = 75;      // camera field of view (degrees)…
export const FOV_BOOST = 92;       // …widens with speed during boost, for a rush of speed

const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const wish = new THREE.Vector3();
const target = new THREE.Vector3();

export function updateMovement(dt) {
  const { pos, vel } = player;
  const { heightAt, colliders } = world;
  const yaw = look.yaw, lookDir = look.dir;
  player.knocked = Math.max(0, player.knocked - dt);
  updateLookDir();

  // --- Space: tap = jump/hop, hold = fly ---
  // Measured in real time (not game frames), so a laggy frame can't shorten the hold.
  const spaceHeld = keys.has("Space") ? (performance.now() - spaceDownAt) / 1000 : 0;
  if (jumpPressed) {
    if (player.mode === "ground") { vel.y = JUMP_SPEED; player.mode = "air"; }
    else if (player.mode === "fly") { vel.y = Math.max(vel.y, 0) + HOP_SPEED; }
    jumpPressed = false;
  }
  if (spaceHeld > HOLD_TO_FLY && player.mode !== "fly") player.mode = "fly";

  const rising = keys.has("Space");
  const sinking = keys.has("ShiftLeft") || keys.has("ShiftRight");

  // --- Which way do WASD point? Flying: along the full look direction
  //     (look up + W = climb). Walking: flat, using yaw only. ---
  if (player.mode === "fly") forward.copy(lookDir);
  else forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  wish.set(0, 0, 0);
  if (keys.has("KeyW")) wish.add(forward);
  if (keys.has("KeyS")) wish.sub(forward);
  if (keys.has("KeyD")) wish.add(right);
  if (keys.has("KeyA")) wish.sub(right);
  const moving = wish.lengthSq() > 0;
  if (moving) wish.normalize();

  player.boosting = player.mode === "fly" && keys.has("KeyF");

  if (player.mode === "fly") {
    let rate;
    if (player.boosting) {
      // Boost: rocket toward BOOST_SPEED along your WASD direction — or,
      // with no WASD held, straight where you're looking. The low
      // BOOST_RESPONSE means it takes a moment to wind up (momentum).
      target.copy(moving ? wish : lookDir).multiplyScalar(BOOST_SPEED);
      rate = BOOST_RESPONSE;
    } else {
      target.copy(wish).multiplyScalar(FLY_SPEED);
      // Still faster than normal flight = coasting out of a boost: bleed
      // speed off gently instead of slamming on the brakes.
      if (vel.length() > FLY_SPEED + 0.5) rate = BOOST_COAST;
      else rate = moving || rising || sinking ? FLY_RESPONSE : FLY_DRIFT;
    }
    if (rising) target.y += RISE_SPEED;
    if (sinking) target.y -= SINK_SPEED;
    if (player.knocked > 0) rate = Math.min(rate, 1.2); // reeling from a blow
    vel.lerp(target, 1 - Math.exp(-rate * dt));
  } else {
    // Ground & air: steer horizontally, gravity pulls down.
    target.set(wish.x * WALK_SPEED, 0, wish.z * WALK_SPEED);
    const rate = player.mode === "ground" ? GROUND_RESPONSE : moving ? AIR_CONTROL : 0;
    const k = 1 - Math.exp(-rate * dt);
    vel.x += (target.x - vel.x) * k;
    vel.z += (target.z - vel.z) * k;
    vel.y -= GRAVITY * dt;
  }

  pos.addScaledVector(vel, dt);

  // --- Terrain collision ---
  const ground = heightAt(pos.x, pos.z);
  if (pos.y <= ground) {
    pos.y = ground;
    if (vel.y < 0) vel.y = 0;
    // Jumps always land. Flying only lands if you're deliberately sinking —
    // skimming a dune while flying just slides you up over it.
    if (player.mode === "air" || (player.mode === "fly" && sinking)) player.mode = "ground";
  } else if (player.mode === "ground") {
    // Walking downhill: stick to the slope instead of bouncing into "air".
    if (pos.y - ground < 0.3 && vel.y <= 0) pos.y = ground;
    else player.mode = "air"; // walked off something
  }

  // --- Rock collision: treat the player as a vertical capsule and push
  //     it out of any rock sphere it overlaps. ---
  const segBottom = pos.y + PLAYER_RADIUS, segTop = pos.y + PLAYER_HEIGHT - PLAYER_RADIUS;
  for (const col of colliders) {
    const reach = col.r + PLAYER_RADIUS;
    const dx = pos.x - col.x, dz = pos.z - col.z;
    if (dx * dx + dz * dz > reach * reach) continue; // cheap early-out
    // Closest point on the capsule's center line to the rock's center:
    const cy = Math.min(segTop, Math.max(segBottom, col.y));
    const dy = cy - col.y;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= reach || dist === 0) continue;
    const nx = dx / dist, ny = dy / dist, nz = dz / dist; // push direction
    const push = reach - dist;
    pos.x += nx * push; pos.y += ny * push; pos.z += nz * push;
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn < 0) { vel.x -= nx * vn; vel.y -= ny * vn; vel.z -= nz * vn; } // cancel motion INTO the rock
    // Pushed mostly upward = standing on top of it.
    if (ny > 0.6 && (player.mode === "air" || (player.mode === "fly" && sinking))) player.mode = "ground";
    if (ny > 0.6 && player.mode === "ground") vel.y = Math.max(vel.y, 0);
  }

  // --- World limits ---
  if (!dev.noBounds) keepInBounds(pos, vel); // invisible walls up the valley sides and at its ends, and a height limit
}
