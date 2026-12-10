// =====================================================================
// The renderer, the one scene everything lives in, the main camera and
// the game clock. Created once, when this module first loads.
//
// The scene is permanent: the player, effects and anything that outlives
// a level are added straight to it. Each level's own content goes under
// world.root (see world/world.js) so it can be swapped out.
// =====================================================================
import * as THREE from "three";

export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Tone mapping squashes bright light into a filmic range — sunsets look much richer.
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

export const scene = new THREE.Scene();

// Far clip is large now that the world is big and we can fly high.
export const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 1700);

// Game time: `elapsed` = total seconds of (clamped) frame time so far,
// advanced once per frame by the game loop. Animations that wobble or
// flicker use it, so everything shares one timeline.
export const time = { elapsed: 0 };

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
