// =====================================================================
// Animation: each frame we pick a target angle for every joint based on
// what she's doing (moving, slashing, casting), then ease the real
// angles toward the targets — so poses blend smoothly instead of
// snapping. Also aims the sword in her hand.
//
// Rotation reminders (character faces -Z):
//   joint.rotation.x > 0 swings a hanging limb FORWARD; knees bend with x < 0.
//   rig.rotation.x < 0 leans the body forward; rig.rotation.z < 0 banks right.
//   Left arm out to the side = shoulderL.rotation.z < 0 (right arm: > 0).
// =====================================================================
import * as THREE from "three";
import { time } from "../core/engine.js";
import { look } from "../core/input.js";
import { UP, ease, lerp, smoothstep } from "../core/math.js";
import { HIP_Y } from "./config.js";
import { character } from "./body.js";
import { player, WALK_SPEED, FLY_SPEED } from "./movement.js";
import { combo, currentSlash } from "../combat/combo.js";
import { TORNADO, pathPoint } from "../combat/slashes.js";
import { sword, GRIPS } from "../combat/sword.js";
import { SLASH_REACH } from "../combat/trails.js";
import { BEAM_SWORD_DIR, BEAM_SWORD_EDGE } from "../combat/beam.js";
import { isCasting } from "../combat/combat.js";

export const pose = {   // current (smoothed) values
  lean: 0, bank: 0, bob: 0, headX: 0, tail: 0, twist: 0,
  pullX: 0, pullY: 0, pullZ: 0,                 // a slash dragging her whole body after the sword
  palm: 0,                                      // 0 relaxed hands … 1 palms open, facing forward (the beam)
  tiltX: 0, tiltZ: 0,                           // tornado tilt: which way (body space x/z) and how far (length, radians) her spin axis tips
  shLx: 0, shLz: 0, elL: 0, shRx: 0, shRz: 0, elR: 0,
  hipL: 0, hipLz: 0, kneeL: 0, hipR: 0, hipRz: 0, kneeR: 0,
};
const goal = { ...pose }; // targets, recomputed every frame
let lastYaw = 0;
const qRig = new THREE.Quaternion(), qHand = new THREE.Quaternion();
const qTilt = new THREE.Quaternion(), vTiltAxis = new THREE.Vector3();
const swordRel = new THREE.Quaternion();  // sword orientation in rig space (smoothed)
const qSwordGoal = new THREE.Quaternion(), mBasis = new THREE.Matrix4();
const vX = new THREE.Vector3(), vY = new THREE.Vector3(), vZ = new THREE.Vector3();
const gripDir = new THREE.Vector3(), gripEdge = new THREE.Vector3(); // the grip's blade direction / edge, in body space this frame
const pathAhead = new THREE.Vector3();
const qRest = new THREE.Quaternion();
const qPalm = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, Math.PI, 0, "YXZ")); // palm forward, fingers up (arm held out ahead)

// How much her body follows the blade mid-slash: `turn` = fraction of the
// blade's left/right angle she turns to face it; `bank` and `lean` =
// radians of tip per unit the blade points sideways / up-down; `pull` =
// how far (body units) the swing drags her toward it.
const BODY_FOLLOW = { turn: 0.45, bank: 0.4, lean: 0.35, pull: 0.14 };
const BODY_KEYS = new Set(["twist", "lean", "bank", "pullX", "pullY", "pullZ"]);
const LEG_KEYS = new Set(["hipL", "hipLz", "kneeL", "hipR", "hipRz", "kneeR"]);
const armSpring = { shLx: { v: 0 }, shLz: { v: 0 }, elL: { v: 0 } }; // free arm: sprung, not eased

// Pose her for this frame. `boostFrac`: 0 … 1 how far into a boost.
// Returns { sweeping }: whether the blade is mid-slash (cutting).
export function animateCharacter(dt, boostFrac) {
  const { vel, mode } = player;
  const { rig, joints, hairStrands } = character;
  const { yaw, pitch } = look;
  const fwd = vel.x * -Math.sin(yaw) + vel.z * -Math.cos(yaw); // speed along facing
  const side = vel.x * Math.cos(yaw) - vel.z * Math.sin(yaw);  // speed to the right
  const yawRate = (yaw - lastYaw) / Math.max(dt, 1e-4);
  lastYaw = yaw;

  // One floating pose for every kind of movement — no walking strides.
  // On the ground or in a jump she glides in the same hover pose she
  // uses in flight, just with a gentler lean. `go` = how much she's
  // moving forward (0 still … 1 full speed or boost).
  {
    const flying = mode !== "ground" && mode !== "air";
    const topSpeed = mode === "ground" ? WALK_SPEED : FLY_SPEED;
    const go = flying
      ? Math.min(1, Math.max(0, fwd / FLY_SPEED) * 0.55 + boostFrac * 0.45)
      : Math.min(1, Math.max(0, fwd / topSpeed)) * 0.6;
    // Lean into the flight path, following where you look (dive / climb).
    // Off the wing (ground, jump) she only tips forward a little.
    const lean = flying
      ? Math.min(0.35, Math.max(-2.2, -go * (1.25 - pitch * 0.9) + 0.25 * Math.max(0, -fwd / FLY_SPEED)))
      : -0.35 * go;
    const sway = Math.sin(time.elapsed * 1.6);
    const bobble = Math.sin(time.elapsed * 2) * 0.05 * (1 - go);
    Object.assign(goal, {
      lean,
      bank: Math.max(-0.7, Math.min(0.7, -side / topSpeed * 0.45 + yawRate * 0.12 * go)),
      headX: -lean * 0.6,                       // keep the head looking ahead
      tail: 0.35 + go * 0.85 + sway * 0.08 * (1 - go),     // sways in a hover, sweeps back at speed
      bob: mode === "ground" ? Math.abs(bobble) : bobble,  // on the ground, only bob upward (feet stay out of it)
      // Hover: knees loosely bent, legs dangling. Fast: legs trail, one bent.
      hipL: 0.25 * (1 - go) + sway * 0.06 * (1 - go), hipR: 0.15 * (1 - go) - sway * 0.06 * (1 - go),
      kneeL: -0.5 * (1 - go) - 0.1 * go, kneeR: -0.35 * (1 - go) - 0.45 * go,
      // Hover: arms out for balance. Fast: swept back along the body.
      shLx: 0.1 * (1 - go) - 0.45 * go, shRx: 0.1 * (1 - go) - 0.45 * go,
      shLz: -0.4 * (1 - go) - 0.15 * go, shRz: 0.4 * (1 - go) + 0.15 * go,
      // Hover: forearms float up, bent ~45°, drifting slightly. Fast: nearly straight.
      elL: (0.8 + sway * 0.12) * (1 - go) + 0.15 * go, elR: (0.7 - sway * 0.12) * (1 - go) + 0.15 * go,
      twist: 0,
    });
  }

  Object.assign(goal, { pullX: 0, pullY: 0, pullZ: 0, hipLz: 0, hipRz: 0, palm: 0, tiltX: 0, tiltZ: 0 });

  // Attacking: the slash drives the right arm and the blade, and her
  // whole body follows the blade: she turns toward where it points,
  // tips with it (banking toward its side, leaning into a downward
  // cut, back from an upward one) and is pulled bodily after it. Her
  // free arm flings out the other way to balance, and her legs strike
  // the slash's stance.
  const atk = currentSlash();
  const slashDir = combo.dir, slashEdge = combo.edge;
  let spinAngle = 0, sweeping = false;
  let bladeDir = null, bladeEdge = null; // null = at rest: the current grip decides (see below)
  if (atk) {
    const u = Math.min(1, combo.t / atk.dur);
    const su = atk.slashFrom ? Math.max(0, (u - atk.slashFrom) / (1 - atk.slashFrom)) : u;
    const e = ease(su);
    const [a0, a1] = atk.arm;
    goal.shRx = lerp(a0[0], a1[0], e);
    goal.shRz = lerp(a0[1], a1[1], e);
    goal.elR = lerp(a0[2], a1[2], e);
    if (atk.lean) goal.lean += lerp(atk.lean[0], atk.lean[1], e);
    if (atk.spin) spinAngle = Math.PI * 2 * ease(Math.min(1, u / 0.85)) + combo.spinExtra; // a full turn to the left (+ any tornado turns)
    if (atk.path) {
      pathPoint(atk, e, slashDir);
      pathPoint(atk, Math.min(1, e + 0.02), pathAhead);
      slashEdge.subVectors(pathAhead, slashDir);              // edge leads the swing
      if (slashEdge.lengthSq() < 1e-10) slashEdge.subVectors(slashDir, pathPoint(atk, e - 0.02, pathAhead));
    } else {
      slashDir.copy(atk.fromV).applyAxisAngle(atk.axisV, atk.sweep * e);
      slashEdge.crossVectors(atk.axisV, slashDir).multiplyScalar(Math.sign(atk.sweep)); // edge leads the swing
    }
    bladeDir = slashDir; bladeEdge = slashEdge;
    sweeping = su > 0.08 && su < 0.97;

    // Body follows the blade (BODY_FOLLOW: turn, bank, lean, pull).
    const d = slashDir, flatLen = Math.hypot(d.x, d.z);
    const azimuth = Math.atan2(d.x, -d.z);            // 0 = ahead, + = to her right
    goal.twist = Math.max(-1.1, Math.min(1.1, -azimuth * BODY_FOLLOW.turn * flatLen)); // turn to face it (less when it points straight up/down)
    goal.bank += -d.x * BODY_FOLLOW.bank;
    goal.lean += d.y * BODY_FOLLOW.lean + d.z * BODY_FOLLOW.lean * 0.4;
    vX.copy(d).applyAxisAngle(UP, goal.twist + spinAngle).multiplyScalar(BODY_FOLLOW.pull);
    goal.pullX = vX.x; goal.pullY = vX.y; goal.pullZ = vX.z;
    if (atk.rise) goal.pullY += lerp(atk.rise[0], atk.rise[1], e); // whole-body lift over the slash
    combo.reach = SLASH_REACH * (atk.reach || 1);
    // Free arm: out and away from the blade, up when it cuts down.
    goal.shLz = -1.0 - 0.45 * d.x;
    goal.shLx = 0.3 - 0.45 * d.y;
    goal.elL = 0.5;
    // The slash's leg stance.
    [goal.hipL, goal.hipLz, goal.kneeL, goal.hipR, goal.hipRz, goal.kneeR] = atk.legs;
    // Tornado (see TORNADO): spinning upright with the sword arm straight
    // out to her side and the free arm out the other way, legs together
    // and pointed, lifted a little; the blade cuts the whole way round.
    if (combo.tornado) {
      bladeDir = TORNADO.dir; bladeEdge = TORNADO.edge;
      sweeping = true;
      goal.shRx = 0.15; goal.shRz = 1.45; goal.elR = 0.05;
      goal.shLx = 0.2; goal.shLz = -1.2; goal.elL = 0.3;
      goal.twist = 0; goal.bank = -0.08; goal.lean = -0.05;
      goal.pullX = 0; goal.pullZ = 0; goal.pullY = 0.06;
      [goal.hipL, goal.hipLz, goal.kneeL, goal.hipR, goal.hipRz, goal.kneeR] = [-0.05, 0.04, -0.05, -0.05, -0.04, -0.05];
      // Tilt with her flight (TORNADO.tiltMax / diveMax): toward her
      // horizontal travel (body space: `side` right, `fwd` ahead), less
      // while rising, and over into a dive while descending.
      const rising = smoothstep(vel.y, 1, 6), diving = smoothstep(-vel.y, 1.5, TORNADO.diveSpeed);
      const travel = Math.min(TORNADO.tiltMax, Math.hypot(side, fwd) / FLY_SPEED * TORNADO.tiltMax) * (1 - 0.85 * rising);
      const divePath = Math.PI / 2 + Math.atan2(-vel.y, Math.hypot(side, fwd));    // from upright to head-first along her path
      const ang = Math.min(TORNADO.diveMax, lerp(travel, divePath, diving));
      const dx = side, dz = fwd + 0.5, dl = Math.hypot(dx, dz) || 1; // straight ahead when barely moving
      goal.tiltX = dx / dl * ang; goal.tiltZ = -dz / dl * ang;      // body space: +x right, -z ahead
    }
  }

  // Casting (the beam or an orb): both arms straight out ahead (tilted
  // with where she's looking, and corrected for her lean so they stay on
  // target), hands together, palms open and facing forward. She squares
  // up, and the sword is tucked back along her forearm out of the way.
  const firing = isCasting();
  if (firing) {
    const armX = Math.PI / 2 + Math.max(-1, Math.min(1.2, pitch)) - goal.lean;
    goal.shLx = goal.shRx = armX;
    goal.shLz = 0.18; goal.shRz = -0.18;  // angled in, so the hands meet in front
    goal.elL = goal.elR = 0.08;
    goal.palm = 1;
    goal.twist = 0;
    bladeDir = BEAM_SWORD_DIR; bladeEdge = BEAM_SWORD_EDGE;
  }

  // Ease every joint toward its goal. Slashes run faster: the sword arm
  // snaps, the body follows a beat behind, the legs snap into stance.
  // The free arm is on a spring, so it swings a little past and settles.
  const k = 1 - Math.exp(-10 * dt);
  const kArm = 1 - Math.exp(-35 * dt), kBody = 1 - Math.exp(-18 * dt), kLegs = 1 - Math.exp(-22 * dt);
  for (const key in pose) {
    if (key in armSpring) {
      const sp = armSpring[key], w = 14, zeta = 0.55;
      sp.v += (w * w * (goal[key] - pose[key]) - 2 * zeta * w * sp.v) * Math.min(dt, 0.05);
      pose[key] += sp.v * Math.min(dt, 0.05);
      continue;
    }
    let rate = k;
    if (firing && (key === "shRx" || key === "shRz" || key === "elR" || key === "palm")) rate = kBody;
    else if (atk) {
      if (key === "shRx" || key === "shRz" || key === "elR") rate = kArm;
      else if (BODY_KEYS.has(key)) rate = kBody;
      else if (LEG_KEYS.has(key)) rate = kLegs;
    }
    pose[key] += (goal[key] - pose[key]) * rate;
  }

  rig.position.set(pose.pullX, HIP_Y + pose.bob + pose.pullY, pose.pullZ);
  rig.rotation.set(pose.lean, pose.twist + spinAngle, pose.bank);
  // Tornado tilt: tip the whole (spinning) body over toward (tiltX, tiltZ).
  const tilt = Math.hypot(pose.tiltX, pose.tiltZ);
  if (tilt > 1e-4) rig.quaternion.premultiply(qTilt.setFromAxisAngle(vTiltAxis.set(pose.tiltZ / tilt, 0, -pose.tiltX / tilt), tilt));
  joints.head.rotation.x = pose.headX;
  // Hair rests at HAIR_DIR (body.js) when pose.tail = 0.35 (standing);
  // more tilts every strand further back (+Z), less lets it rise.
  for (const strand of hairStrands) strand.rotation.x = (pose.tail - 0.35) * 0.5;
  joints.shoulderL.rotation.set(pose.shLx, 0, pose.shLz);
  joints.shoulderR.rotation.set(pose.shRx, 0, pose.shRz);
  joints.elbowL.rotation.x = pose.elL;
  joints.elbowR.rotation.x = pose.elR;
  for (const s of ["L", "R"]) {
    joints["wrist" + s].quaternion.copy(qRest).slerp(qPalm, pose.palm);
    joints["fingers" + s].rotation.x = lerp(0.35, -0.1, pose.palm); // relaxed curl … open flat
  }
  joints.hipL.rotation.set(pose.hipL, 0, pose.hipLz);
  joints.hipR.rotation.set(pose.hipR, 0, pose.hipRz);
  joints.kneeL.rotation.x = pose.kneeL;
  joints.kneeR.rotation.x = pose.kneeR;

  // Aim the sword in body space: blade along bladeDir, cutting edge
  // toward bladeEdge. At rest that's the current grip, carried from hand
  // space into body space (so it follows her arm); attacking, the slash
  // arc; casting, tucked away. Sword space: blade along -Z, edge +Y.
  rig.getWorldQuaternion(qRig);
  joints.wristR.getWorldQuaternion(qHand);
  qHand.premultiply(qRig.invert());                 // the hand's turn relative to the rig
  if (!bladeDir) {
    bladeDir = gripDir.copy(GRIPS[sword.grip].dir).applyQuaternion(qHand);
    bladeEdge = gripEdge.copy(GRIPS[sword.grip].edge).applyQuaternion(qHand);
  }
  vZ.copy(bladeDir).negate().normalize();
  vY.copy(bladeEdge).addScaledVector(vZ, -bladeEdge.dot(vZ)).normalize();
  vX.crossVectors(vY, vZ);
  qSwordGoal.setFromRotationMatrix(mBasis.makeBasis(vX, vY, vZ));
  swordRel.slerp(qSwordGoal, 1 - Math.exp(-(atk ? 40 : 12) * dt));
  // Undo the hand's own turn, so the blade goes exactly where aimed.
  sword.pivot.quaternion.copy(qHand.invert()).multiply(swordRel);
  sword.pivot.updateWorldMatrix(true, false);
  return { sweeping };
}
