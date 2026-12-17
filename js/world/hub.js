// =====================================================================
// The hub (a level of kind "hub", see data/levels.js): a flat grey round
// floor in a grey void, with a ring of portal doors facing the middle.
// Bare on purpose, a place to build on.
//
// Which doors there are isn't part of the level: the caller passes in
// one { to, name, color } per unlocked area (game/travel.js works that
// out), so opening a new area just means one more door next visit.
//
// buildHub() puts everything under `root` and returns what world.js
// needs: the ground, the solid bits, the doors, how to keep her inside,
// and a per-frame update that animates the portals.
// =====================================================================
import * as THREE from "three";

// A door's portal surface: a slow swirl in the destination's colour,
// brightest in the middle, fading out toward the frame.
function portalMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    uniforms: { time: { value: 0 }, color: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float time; uniform vec3 color;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * vec2(1.0, 1.75);            // door-shaped: taller than wide
        float r = length(p), a = atan(p.y, p.x);
        float swirl = 0.5 + 0.5 * sin(a * 3.0 - r * 14.0 + time * 1.6);
        float ripple = 0.5 + 0.5 * sin(r * 22.0 - time * 3.0);
        vec3 col = color * (0.55 + 0.6 * swirl + 0.2 * ripple);
        col += vec3(1.0, 0.95, 0.9) * pow(max(0.0, 1.0 - r * 1.6), 3.0) * 0.9; // a bright heart
        float edge = smoothstep(0.0, 0.08, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
        gl_FragColor = vec4(col, 0.88 * edge);
        #include <colorspace_fragment>
      }`,
  });
}

// A soft glow on the floor in front of a door (a fake light: no real
// light needed, so adding doors never recompiles every shader).
function floorGlowMaterial(color) {
  const c = new THREE.Color(color);
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { color: { value: c }, strength: { value: 0.35 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color; uniform float strength;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - vec2(0.5, 0.0)) * vec2(1.0, 1.4));  // fades out from the door's foot
        gl_FragColor = vec4(color * strength * pow(max(0.0, 1.0 - d * 1.6), 2.0), 1.0);
      }`,
  });
}

// The destination's name, as a texture for a sign over the door.
function labelTexture(text) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 96;
  const g = c.getContext("2d");
  g.font = "600 52px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillStyle = "rgba(255,255,255,0.92)";
  g.fillText(text.toUpperCase().split("").join(" "), 256, 50);  // letter-spaced
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// One door: two posts and a lintel round a portal surface, its name above,
// a glow on the floor. Built facing +z in a group the caller turns.
// Adds sphere colliders down the posts and along the lintel.
function buildDoor(D, door, frameMat, colliders, place) {
  const g = new THREE.Group();
  const { width: W, height: H } = D, post = 0.6;
  const box = (w, h, d, x, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat);
    m.position.set(x, y, 0);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  };
  box(post, H, post, -(W + post) / 2, H / 2);              // posts
  box(post, H, post, (W + post) / 2, H / 2);
  box(W + post * 2 + 0.4, post, post + 0.1, 0, H + post / 2); // lintel
  box(W + post * 2 + 0.8, 0.12, 2.2, 0, 0.06);             // threshold step

  const surface = new THREE.Mesh(new THREE.PlaneGeometry(W, H), portalMaterial(door.color));
  surface.position.y = H / 2;
  g.add(surface);

  const sign = new THREE.Mesh(new THREE.PlaneGeometry(W + 1.6, (W + 1.6) * 96 / 512),
    new THREE.MeshBasicMaterial({ map: labelTexture(door.name), transparent: true, depthWrite: false }));
  sign.position.set(0, H + post + 0.55, 0.05);
  g.add(sign);

  const glow = new THREE.Mesh(new THREE.PlaneGeometry(W * 2.2, 7).rotateX(-Math.PI / 2).translate(0, 0.02, 3.5), floorGlowMaterial(door.color));
  g.add(glow);

  place(g);
  // Colliders, in world space: spheres stacked up each post and along the lintel.
  const v = new THREE.Vector3();
  g.updateMatrixWorld(true);
  const addCol = (x, y, r) => { v.set(x, y, 0).applyMatrix4(g.matrixWorld); colliders.push({ x: v.x, y: v.y, z: v.z, r }); };
  for (const side of [-1, 1]) for (let y = 0.4; y < H + post; y += 0.5) addCol(side * (W + post) / 2, y, 0.42);
  for (let x = -W / 2; x <= W / 2; x += 0.5) addCol(x, H + post / 2, 0.42);
  return surface.material;
}

// level: the hub's data; root: the level's group; doors: [{ to, name, color }].
export function buildHub(level, root, doors) {
  const F = level.floor, D = level.doors, R = F.radius;

  // ---- The floor: a grey disc, a lighter middle, faint rings and spokes. ----
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R, 96).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: F.color, roughness: 0.92 }));
  floor.receiveShadow = true;
  root.add(floor);
  const centre = new THREE.Mesh(new THREE.CircleGeometry(6, 48).rotateX(-Math.PI / 2).translate(0, 0.01, 0),
    new THREE.MeshStandardMaterial({ color: F.centre, roughness: 0.85 }));
  centre.receiveShadow = true;
  root.add(centre);
  const pts = [];
  for (let r = F.rings; r < R; r += F.rings) {
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2, b = ((i + 1) / 96) * Math.PI * 2;
      pts.push(Math.cos(a) * r, 0.02, Math.sin(a) * r, Math.cos(b) * r, 0.02, Math.sin(b) * r);
    }
  }
  for (let i = 0; i < F.spokes; i++) {
    const a = (i / F.spokes) * Math.PI * 2;
    pts.push(Math.cos(a) * 6, 0.02, Math.sin(a) * 6, Math.cos(a) * R, 0.02, Math.sin(a) * R);
  }
  const lineGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  root.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: F.lines })));
  // A low kerb round the edge.
  const kerb = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.5, 96, 1, true).translate(0, 0.25, 0),
    new THREE.MeshStandardMaterial({ color: D.frame, roughness: 0.9, side: THREE.DoubleSide }));
  kerb.receiveShadow = true;
  root.add(kerb);

  // ---- The doors: a ring ahead of the spawn point (toward -z), centred,
  //      each facing the middle. ----
  const frameMat = new THREE.MeshStandardMaterial({ color: D.frame, roughness: 0.75, metalness: 0.1 });
  const colliders = [], portals = [], surfaces = [];
  doors.forEach((door, i) => {
    const angle = (i - (doors.length - 1) / 2) * D.spread;       // 0 = straight ahead
    const x = Math.sin(angle) * D.distance, z = -Math.cos(angle) * D.distance;
    const nx = -x / D.distance, nz = -z / D.distance;            // facing the middle
    surfaces.push(buildDoor(D, door, frameMat, colliders, (g) => {
      g.position.set(x, 0, z);
      g.rotation.y = Math.atan2(nx, nz);
      root.add(g);
    }));
    // Where she arrives coming back through this door: a few steps out,
    // facing the middle (yaw 0 faces -z; look dir = (-sin yaw, -cos yaw)).
    portals.push({
      to: door.to, name: door.name, color: door.color, x, z, nx, nz, halfWidth: D.width / 2, height: D.height,
      arrive: { x: x + nx * 5, z: z + nz * 5, yaw: Math.atan2(-nx, -nz) },
    });
  });

  return {
    heightAt: () => 0,
    colliders,
    portals,
    // Inside the floor's edge and under the ceiling.
    keepInBounds(pos, vel) {
      const d = Math.hypot(pos.x, pos.z), max = R - 1;
      if (d > max) {
        const nx = pos.x / d, nz = pos.z / d;
        pos.x = nx * max; pos.z = nz * max;
        const out = vel.x * nx + vel.z * nz;
        if (out > 0) { vel.x -= nx * out; vel.z -= nz * out; }
      }
      if (pos.y > level.ceiling) { pos.y = level.ceiling; vel.y = Math.min(vel.y, 0); }
    },
    update(dt) { for (const m of surfaces) m.uniforms.time.value += dt; },
  };
}
