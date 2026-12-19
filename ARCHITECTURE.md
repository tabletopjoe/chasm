# chasmRun architecture

Plain ES modules, loaded straight by the browser: no build step, no npm.
Three.js comes from a CDN through the import map in `index.html`. Serve the
folder over HTTP to run it (`python -m http.server`); `file://` won't load
modules.

## Layout

```
index.html            markup only: HUD, menus, import map, <script src="js/main.js">
css/style.css         all styling
js/main.js            start-up and the game loop: the one place that decides order
js/core/              engine-level, game-agnostic
  engine.js           renderer, scene, camera, game time
  input.js            held keys, mouse look, pointer lock, key-handler chain
  events.js           event bus (on / emit)
  settings.js         saved player settings
  save.js             saving the game: systems register a saver; autosave every few seconds and on close
  dev.js              dev-mode values (`dev.x`, readable from any layer) and the control registry
  math.js             seeded RNG, noise, easing
js/data/              content as plain data: no Three.js objects, no logic
  levels.js           level definitions
  actors.js           enemy types (placeholder rock creatures)
js/world/             the place she's in
  world.js            `world` state, loadLevel(id) (unloads the old one), updateWorld() (per frame), keepInBounds(), portalAt()
  hub.js              the hub level kind: grey round floor, a portal door per unlocked area
  ocean.js            the ocean level kind: open water following her; its waves are the ground
  zones.js            zone weights along a path level, the valley's centre line
  chunks.js           streams ground + scenery in chunks around her (LOD by distance, nothing past the fog)
  terrain.js          height field, ground colours, one chunk's mesh
  scenery.js          per-chunk scatter: plan, then build near (rocks) / far (trees, mesas)
  sky.js              sky dome, lights, blending sky/fog/light between zones
  destruction.js      how rocks break (cut, shatter, debris physics)
js/actors/            creatures in the world
  enemies.js          spawns a level's enemies (or keeps a few roaming round her on open levels), wanders them, sends them after her ("player:hit" when one touches her), holds them together as parts break
  shapes.js           creature geometry that isn't rock (the leviathan's head, segments, tail, fins), merged and shared; the scale pattern (addScales)
js/fx/                shared visual effects: particles, the effects light
js/player/            her
  config.js           size constants
  body.js             builds the model and rig → `character`
  animate.js          posing each frame
  movement.js         `player` state, walking / flying / collision
  camera.js           follow camera
  stats.js            health (hurt, healing back), crystal energy
  controls.js         what keys and buttons do in play
js/combat/            her abilities
  combat.js           front door: actions in, state out, rules between abilities
  combo.js slashes.js trails.js hits.js   the sword attacks (slashes.js = data)
  sword.js            sword model, grips, glow
  beam.js orb.js aim.js   energy casts
  wave.js             charged wave: the ripple a charged slash sends out (draws with trails.js)
  impact.js           Q held: her body cuts what it touches; with boost, a rocket spear (energy per contact)
js/game/              ties the lower layers together for whole-game actions
  travel.js           changing level: portal menu + hub doors, unlocked portals, arrival spot, fade events, saving which level
js/dev/               dev tools (a top layer, like ui)
  tools.js            declares every dev control; per-frame dev helpers (collider wireframes, fps, infinite energy)
js/ui/                DOM screens: panels (menus + overlay, portals P), preview, hud, map (top-right; each level kind sets `world.map`),
                      devpanel (bottom-right tile / `: Controls tab, Enemies glossary with a live model)
```

## Rules (keep these and the structure keeps holding)

1. **Layers only import downward.** `core` imports nothing from the game.
   `data` imports nothing. `fx` → core. `world` → core, data, fx.
   `actors` → core, data, world, fx. `player`
   and `combat` → core, world, fx, and each other only where they meet:
   combat reads her `character`, `stats`, `config` and (for impact.js) `player` movement; posing
   (`player/animate.js`) reads combat state; controls call `combat.js`.
   `game` → everything below it (not `ui`); it's where a level change
   reaches across world, actors, player and combat at once.
   Within combat, ability modules (combo, beam, orb) don't import each
   other; `combat.js` holds the rules between them. `ui` can read anything,
   but nothing outside `ui` imports it except `main.js`. `dev/` is the same
   kind of top layer (ui may use it). Lower layers that react to a dev
   switch read `dev.x` from `core/dev.js`; they never import `dev/`.
2. **`main.js` owns the frame.** Modules export `update…(dt)` functions;
   only `main.js` calls them, in the order written in `frame()`. A module
   never calls another module's per-frame update.
3. **Top-level module code only declares.** Anything that depends on a
   level or on another module being ready happens in an `init…()` /
   `build…()` / `load…()` function that `main.js` calls. (Permanent effect
   meshes like the beam and trails may be created at import: they don't
   depend on a level.)
4. **Shared state is an exported object, mutated in place:** `world`,
   `player`, `character`, `combo`, `beam`, `look`, `stats`, `ui`. Read
   it as `world.heightAt(...)`; never copy a field into a local at module
   top level, or level changes won't reach you.
5. **Content is data.** Levels, slashes and, later, quests, dialogue and
   enemies are described in `js/data/` (or a `*-data`-style module like
   `slashes.js`) and interpreted by code. Adding content should mean adding
   data, not editing systems.
6. **Cross-system reactions go through `events.js`.** When one system has
   to react to another it doesn't otherwise depend on (story reacting to a
   rock breaking, a sound when a level loads), `emit` and `on`. Event names
   are `topic:what`; list new ones in the header of `events.js`.
7. **Level content lives under `world.root`.** Anything belonging to a
   level (terrain, rocks, debris) is added there, so unloading a level means
   removing one group. The player and effects live in the scene directly.
8. **Seeded randomness stays in order.** Scenery and armour use seeded
   sequences; inserting a `rand()` / `armor()` call shifts everything after
   it. Use a separate `mulberry32(seed)` for new things.

## Where the story-game systems will go

Not built yet; this is where each belongs so they slot in without
reshaping what's here:

| System | Home | Notes |
|---|---|---|
| Game states (title, playing, paused, dialogue, cutscene) | `core/state.js` + `main.js` | `frame()` picks which updates run per state; input gating via `input.enabled` |
| Level switching / transitions | `game/travel.js` + `world/world.js` (built) | `travelTo(id)`: fade, `loadLevel` (frees the old level), clear debris, enemies, arrival spot, save. Hub doors from levels' `portal` data; story opens areas with `unlockPortal(id)` |
| Story flags, quests | `story/` + `data/quests.js` | flags in one saved object; quests listen to events |
| Dialogue | `data/dialogue/` + `ui/dialogue.js` | data-driven lines and choices; sets flags |
| NPCs, enemies | `actors/` + `data/actors.js` (placeholders built) | enemies are made of ordinary destructible rocks moved each frame, so every attack already hits them; they notice her, chase her and hit her (`attack` in data/actors.js; main.js applies "player:hit": knock back, health, knocked out at none); next: their own hit reactions, telegraphed attacks, streaming them with chunks |
| Save / load | `core/save.js` (built) | systems call `registerSaver(name, { save, load })` from `main.js`; so far only `player` (position, view, flying). `travel` (level id, unlocked portals) is registered before `player`. Story flags and broken rocks go here next |
| Accounts, cloud saves | `core/save.js` storage + a small backend | long-term plan: log in and resume anywhere. Savers already produce plain JSON, so only where `save.js` reads/writes changes (localStorage → the player's account); a server and hosting come with it |
| Audio | `core/audio.js` | triggered from events |
| Assets (models, textures) | `assets/` + a loader in `core/` | when procedural art isn't enough |

## Level kinds and travel

`loadLevel` builds by `kind`: `"path"` (below), `"hub"` (`world/hub.js`) or
`"ocean"` (`world/ocean.js`: one wave sum drives both the water shader and
`heightAt`, so she stands on the swell and never goes under).
Each kind supplies the ground (`heightAt`), solid things, how to keep her
in bounds, and a per-frame update; everything else (sky, fog, light, the
`world` object) is shared. The hub and ocean have one zone each so the sky code is the same.

### Open (endless) levels

Practice spaces with no walls (the Open Sea now; more to come). The rule
that keeps them cheap: **nothing grows with distance travelled.**
- The ground follows her instead of being built out (the ocean's water is
  one fixed mesh snapped under her).
- Monsters come from the level's `spawns` (`actors/enemies.js`): at most
  `max` roam at once, fading in in a ring round her; ones left behind past
  `gone` are removed and their materials freed. Debris is already capped
  (`MAX_PIECES` in destruction.js), and enemy parts aren't added to
  `world.broken`.
- Far out, coordinates get large and 32-bit GPU floats lose detail, so
  shaders that use positions (the water) work relative to their mesh;
  JS (64-bit) hands them per-wave phases and the camera offset each frame.
  Ordinary materials are fine: three.js builds the model-view matrix in
  64-bit, so they only start to wobble around 100 km out (over 40 minutes
  of straight boosting). If that ever matters, the fix is a floating
  origin: shift everything back toward 0 now and then.
- The map draws them as a drifting grid with a marker home (`world.map.fill/grid/home`).

The hub is always reachable from the portal menu (P). Any level with a
`portal` entry gets a menu entry and a hub door once unlocked. Walking
through a door (`portalAt`, checked by `updateTravel` each frame) travels.
Coming into the hub from an area puts her in front of that area's door.
Broken rocks are remembered per level for the session (not saved yet);
enemies respawn on each visit.

## Big levels: zones and streaming

A `"path"` level (data/levels.js) is a long valley running toward -z,
made of zones in order (desert → foothills → woods → mountains). Every
zone carries its own terrain layers, colours, scatter, sky, fog, light
and bounds, and neighbours blend over a soft, wavy band, so a new zone
is data only.

The level is never built whole. It's cut into chunks (`streaming.chunk`
units square). Each frame `updateWorld()` asks every chunk what it
should have at her distance: fine ground close by, coarser further out
(chunk skirts hide the seams), none past the fog; trees and mesas out to
the fog; rocks, pebbles and colliders only within `streaming.near`.
Building is queued nearest-first under a per-frame time budget. The fog
is what hides the edge, so fog distance and streaming distance are the
same number. `world.colliders` / `world.rocks` therefore hold only
what's near; destroyed rock ids go in `world.broken` so they stay gone.
Scenery is seeded per chunk, so a chunk is identical every time it
reloads.

## The frame, in order (see `main.js`)

1. move the player → place her mesh → portal doors (travel) → move enemies
2. advance the combo, stats, sword glow
3. pose her (`animateCharacter`)
4. abilities (trails, beam, orbs, slash hits), then destruction, explosions, particles, effects light
5. camera, world streaming + zone atmosphere (`updateWorld`), sun, HUD, map, render, character preview
