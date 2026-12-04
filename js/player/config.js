// =====================================================================
// Her size. CHAR_SCALE sizes the whole character: the body is modelled
// at full size (~1.85 tall); the mesh, collision capsule, eye height and
// cameras all multiply by this, so she can be resized from this one number.
// =====================================================================
export const CHAR_SCALE = 0.8;
export const PLAYER_RADIUS = 0.35 * CHAR_SCALE, PLAYER_HEIGHT = 1.85 * CHAR_SCALE, EYE_HEIGHT = 1.75 * CHAR_SCALE; // collision capsule
export const HIP_Y = 0.98; // hip joint height in body units (before CHAR_SCALE)
