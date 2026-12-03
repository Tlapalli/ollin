# Changelog

## Unreleased

Fixed (behavior changes, no signature changes):

- `.ollin` files check option values: `renderer: webgup`, `filter: nearst`, `frame: 16` or a `#game` with only a
  width fail with the file's line instead of silently doing something else.
- `new World(0)` works (capacity of at least 1), `world.add` on a despawned id does nothing (it used to put a dead
  entity in queries), and `world.query()` with no components throws instead of returning a query that never updates.

- `game.scene` switches run in order: a switch starts after the code that asked for it returns and after the previous
  scene finished loading. Before, a scene still awaiting its assets could register its systems into the next scene and
  lose that scene's cleanup (quick restarts, double saves under hot reload). A scene that fails to load no longer
  blocks the next switch. A scene's setup must not `await game.scene(...)`: it would wait for itself.
- `game.stop()` called from inside a system stops the loop (the frame in progress used to schedule another), and
  `game.start()` called twice no longer runs two loops.
- A `Text` handle kept across a scene change (or after its glyphs were despawned) no longer restyles or despawns the
  entities that reuse their ids.
- `Text`'s docs said to remove it with `destroy`, which does not exist: use `text.set('')`.
- `entityAt` returns the sprite drawn on top: on the same z it follows texture order and y-sorting like the renderer,
  skips points outside a layer's `clip`, and hits interpolated sprites where they are drawn.
- `camera.follow(e)` takes `e`'s generation when called, so an entity despawned before the next frame is never
  followed through its recycled id. The devtools inspector stops showing an entity once it is despawned.
- Rapier: removing `Collider` or `Position` removes the body (it used to keep colliding), and `physics.body(e)` returns
  `undefined` for a recycled id until the new entity's body exists.
- `createGame` rejects a `fixedDt` that is not a positive number, `game.step` a negative or non-finite `dt`, and
  `every` an interval of 0 or less: each used to hang the page. Cancelling `every` from its own callback stops the
  intervals still due in that frame.
- Input: `pressed` is cleared when the page loses focus, so a key pressed right before switching away does not fire
  on return; drags keep their pointer when it leaves the canvas (pointer capture); a gamepad button press shows even
  while another pad holds the same button.
- Tiled: groups pass their offset and visibility down to their layers (tiles in a hidden or shifted group were drawn
  and collided in the wrong place); a layer can have any name, `constructor` included; every tile layer is checked
  before anything spawns, so a bad layer no longer leaves half a map behind; a map or tileset that fails to download
  says so instead of failing to parse.
- Size: where the browser does not report device pixels (Safari), a `devicePixelRatio` change with the same CSS size
  (zoom, another screen) now updates the canvas resolution. A zero-size canvas skips drawing.
- Audio: music started while the page is hidden plays when the page comes back, even before the first gesture; a
  quick hide and show no longer leaves audio suspended; stopping or ending music disconnects it and releases its
  download; blocked `play()` calls no longer log unhandled rejections.
- GPU: a texture whose upload fails (a cross-origin image) no longer shifts texture ids when a lost context is
  restored; restoring builds every texture before switching to the new backend; `webgpu()` falls back to WebGL2 when
  the adapter cannot create a device, and a failed device recovery logs an error instead of an unhandled rejection.
- Browsers without `ArrayBuffer.transfer` (Safari before 17.4, Firefox before 122) grow component storage by copying
  instead of failing when the world outgrows its capacity. The README states the supported browsers.
- Docs: y-sort ties keep last frame's order (not spawn order); `loadAtlas` and `loadFont` filters default to
  `nearest` with `pixelArt`; `tileAt` throws for an unknown layer; `physics.body(e)` says when it is `undefined`;
  `game.get`/`set` and `World.count`/`despawn`/`remove`/`has` are documented.
- `npm create ollin` projects declare Node 22.12 or newer (what Vite 8 needs).
- CI type-checks the packed package as a strict consumer (`skipLibCheck` off, every entry point, internals stripped).

New:

- `game.destroy()` ends a game for good: stops the loop, runs the scene's cleanup and lets every plugin release what it
  set up (listeners, overlays, the GPU context, the audio context, the Rapier world). For pages that mount and unmount
  games. A plugin may return such a release function. `game.use(plugin)` adds a plugin after `createGame`, so
  `destroy` releases it too.
- `renderer.textureSize(texture)` gives a texture's image and frame size (for `Tiling`, layouts and scaling).
- The benchmark has workloads the dense default misses: `?sparse`, `?churn=N` and `?textures=K`. Reusing the batch
  snapshot buffers made sprites that come and go every frame 4–6% cheaper (`?churn=200` at 20,000 sprites).
- Devtools lists the five systems that cost the most, in ms per frame, labeled by the file that registered them and
  their function name or first line of code, plus the rest of the frame (renderer and plugins). Systems registered
  before `devtools()` count in the rest.
- Live map editing: with the `ollin()` Vite plugin, saving a map in Tiled (`.tmj`, `.tsj`) during `npm run dev`
  reloads the loaded maps and restarts the scene, without reloading the page.
- `game.restart()` runs the current scene again from scratch.
- `TilemapAsset.reload()` fetches a map and its tilesets again; the next `spawn` uses them.

## 0.1.0-alpha.4

The last round of API changes before beta: beta freezes the API as it stands after this release, and from then on it
only grows. Every breaking change below has a one-line migration.

Breaking:

- `webgl2({ background })` and `webgpu({ background })` take a 0xRRGGBB number like every other color:
  `background: [0.07, 0.05, 0.09, 1]` becomes `background: 0x120d17`.
- `loadTilemap(game, url)` now loads the map without spawning it (it is the old `fetchTilemap`, which is gone): load
  each map once and call `level.spawn()` in every scene that uses it. `const map = await loadTilemap(game, url)`
  becomes `const map = (await loadTilemap(game, url)).spawn()`, but keep the loaded map outside the scene so restarts
  don't fetch it again.
- Functions that spawn take the game first, like `tween` and `loadTilemap`: `spawnText(game, font, ...)`,
  `attach(game, child, parent)` and `spawnTilemap(game, map, tilesets)` (they took `game.world`).
- `audio.load({...})` is `audio.loadSounds({...})`, next to the new `audio.loadSound(url)`, matching
  `renderer.loadTexture`/`loadTextures`.
- `RigidBody.created` is gone: the Rapier plugin tracks its bodies itself.
- No longer exported (internal, and free to change): `createRenderer`, `Backend`, `SpriteData`, `Texture`,
  `LayerState`, `FLOATS_PER_PARTICLE`, `hierarchy`, `animation`, `createCamera`, `mat4`, `ortho`, `Mat4`,
  `parseAtlas`, `AtlasData`, `AtlasFrame`, `Query.insert/delete/matches`, `Camera.viewProj`, and the layout fields
  of `Font` (`cellWidth`, `glyphs`, ...). Custom renderer backends are not supported for now.

New:

- `webgl2({ pixelArt: true })` makes `nearest` filtering the default for every texture, atlas and font, so pixel
  art games stop repeating `filter: 'nearest'`. `.ollin` files with `pixelArt: true` use it.
- `entityAt(game, x, y)`: the topmost sprite under a screen point (`input.pointer`), through the camera or on screen
  layers. Buttons, clicking units, dragging. Devtools picks with it.
- Camera: `camera.follow(player, { lerp: 0.1, deadzone })` trails an entity where it is drawn (smooth with
  `Interpolate`) and stops when it is despawned; `camera.bounds` keeps the view inside the level; `camera.shake(8)`.
- `Anchor`: the point of the sprite that sits on `Position` (`{ x: 0.5, y: 1 }` for characters standing on the
  ground, `{ x: 0, y: 0 }` for UI). Rotation turns around it; collisions, `entityAt` and y-sorting use it.
- Shapes: `Circle` draws a sprite as the ellipse that fits it, with smooth edges (solid or textured);
  `spawnLine(game, x1, y1, x2, y2, { width, tint })` and `moveLine` draw lines; `renderer.createTexture(w, h, draw)`
  turns any Canvas 2D drawing (polygons, gradients, rounded panels) into a texture.
- `withProgress([loads...], (done, total) => ...)` waits like `Promise.all` and reports progress for loading bars.
- Audio: `audio.playMusic(url)` streams long tracks instead of decoding them whole; `audio.musicVolume` and
  `audio.soundVolume` set the two channels under the master `volume` (`play(sound, { music: true })` uses the music
  one); `play(sound, { pan })` places a sound left or right.
- `map.moveAndCollide(e, dx, dy, layer)` moves an entity against a tile layer, sliding along walls and never
  tunneling, and tells which axes were blocked: platformers and top-down games without Rapier (orthogonal maps).
- `@experimental` in the reference marks what may still change after beta: `webgpu()`, the `.ollin` Vite plugin and
  the Rapier objects in `Physics`.

## 0.1.0-alpha.3

- Hidden tabs: audio pauses while the page is hidden and resumes when it comes back, keys and pointers held when the
  page goes away are released (their up events never arrive), and the game resumes from where it left instead of
  jumping ahead a tenth of a second.
- Canvas size and HiDPI: `createGame({ canvas, size: 'auto' })` follows the canvas's size on the page and
  `size: { width: 1280, height: 720 }` fixes the game's size, scaled to fit and centered with bars. Either way the canvas
  renders at the screen's full resolution, sharp on phones and HiDPI screens, and follows resizes. The game is measured
  in screen pixels (`game.width`, `game.height`): screen layers, clip rectangles, `input.pointer` and the camera use
  them, so HUDs no longer multiply by `devicePixelRatio`. `game.toScreen(clientX, clientY)` converts page points.
  Without `size` nothing changes. In `.ollin` files, `#game(width, height)` now means a fixed size and leaving them
  out follows the canvas. The examples and the `create-ollin` template use `size: 'auto'`.
- Breaking for custom renderer backends only: `Backend.begin` gets the game's `viewport` (canvas pixels) and must
  clear the whole canvas, then draw into it; `LayerState.clip` is in canvas pixels.
- Games survive a lost GPU context: when the browser drops the WebGL2 context (memory pressure, backgrounded tabs on
  mobile, GPU resets) or the WebGPU device is lost, the renderer gets it back and uploads every texture, font and
  atlas again. Particles alive at that moment are dropped. `createRenderer` returns `restore(backend)` for custom
  backends.
- New example game: `examples/tenochtitlan`, a side-scrolling action platformer in four chapters from the arrival of the
  Spaniards (November 1519) to the night of 30 June 1520, seen from the Mexica side.
- `fetchTilemap(game, url)` loads a Tiled map once without spawning it; `spawn()` it in each scene. `#map` in `.ollin`
  files now gives that asset (`assets.level.spawn()`), so maps survive scene changes. `loadTilemap` is unchanged.
- `Tiling` repeats a sprite's frame to fill it, with a scroll offset: scrolling backgrounds, parallax, water, floors.
- Parent and child: `attach(world, sword, hero, { x: 12, y: -4 })` keeps a child at an offset from its parent, turned
  by the parent's rotation, in chains too; children are despawned with their parent.
- `renderer.clip.set(z, { x, y, w, h })` clips a layer to a rectangle in canvas pixels: scrolling lists, minimaps.
- `debug()` plugin: `game.get(Debug).line/rect/circle/text` draws debug shapes over the game for one frame, in world
  or (`debug.screen`) canvas coordinates.
- Breaking for custom renderer backends only: `Backend.layer(state)` sets screen, additive and clip per z layer;
  `draw` and `drawParticles` lose those arguments.
- `spawnText(..., { maxWidth })` wraps text at spaces for dialog boxes; words wider than a line break where they must.
- Fonts: cells fit each glyph's real ink, so accents over capitals and descenders no longer bleed into neighbors as
  stray marks; typographic punctuation (– — ‘ ’ “ ” …) is in every font by default.
- `NineSlice.scale` draws the borders bigger, for pixel art UI scaled to the screen.
- `NineSlice` keeps a frame's borders at their size and stretches the middle: UI panels, buttons, dialog boxes.

## 0.1.0-alpha.2

- Faster sprite rendering: the shaders read each sprite's components by entity id from the ECS arrays, uploaded as
  they are, instead of the CPU packing 11 floats per sprite every frame; batches are reused across frames while no
  sprite is added or removed and no `z` or `texture` changes. 3–4x less main-thread work per frame at 10,000–50,000
  sprites, ahead of PixiJS's ParticleContainer (README, Performance). WebGL2 and WebGPU cost the same.
- Packed spritesheets: `renderer.loadAtlas(url)` loads Aseprite and TexturePacker JSON (array or hash) with frames of
  any size, trimming and Aseprite tags as ready-made animations (`[Animation, atlas.tags.run]`,
  `[Sprite, atlas.sprite('idle 0')]`).
- `.ollin` directive files: declare the game and its assets once (`#game(width: 1280, pixelArt: true)`,
  `#texture tiles ./tiles.png (frame: 16x16)`, `#atlas`, `#sound`, `#font`, `#map`) and
  `import { game, assets } from './game.ollin'`. The `ollin()` Vite plugin (`@tlapalli/ollin/vite`) compiles them,
  checks every file exists (errors point at the line) and writes typed declarations for the editor.
- Additive layers: `renderer.additive.add(z)` draws that layer's sprites and particles with additive blending, for
  glows, fire and sparks.
- `Query.version` changes whenever an entity enters or leaves the query.
- Breaking for custom renderer backends only: `Backend` gains `sprites(data)` and `frames(table)`, `draw` takes
  entity ids and an additive flag, and `FLOATS_PER_SPRITE` is gone.
- `examples/bench` adds PixiJS 8 (`pixi.html`, `?mode=particle` for its ParticleContainer).

## 0.1.0-alpha.1

- Tilemaps: `map.tileAt(layer, x, y)` finds the tile under a world point (diamond cells on isometric maps), and
  `map.cellAt`, `map.cellCenter`, `map.cols`, `map.rows` convert between world points and cells for grid logic and
  pathfinding.
- Tiled horizontal and vertical tile flips become `Sprite.flipX`/`flipY`.
- A `Sprite` without a texture is a solid rectangle in its tint (texture 0 is now a built-in white pixel), for panels,
  bars and fades. Loaded textures start at id 1.
- Doc comments on every public export, published as the API reference at https://tlapalli.github.io/docs/api/readme/.
- New example games: `examples/ocelotl` (isometric waves, flow-field pathfinding) and `examples/mictlan` (side-scrolling
  action platformer with a boss).

## 0.1.0-alpha.0

First public release.

- ECS with SoA typed-array components, cached queries and recycled ids with generations.
- WebGL2 and WebGPU renderers behind one core: batching per (z, texture), y-sorted layers (radix sort), camera, screen layers, render interpolation.
- Sprites: spritesheets, animation, tint, alpha, flip; bitmap text from CSS fonts with accents and Nahuatl macrons.
- GPU particles (`renderer.burst`), tweens and timers, input (keyboard, pointer, multi-touch, gamepads), Web Audio.
- Scenes with hot reload, Tiled maps (orthogonal and isometric), devtools overlay.
- Rapier physics plugin (`@tlapalli/ollin/rapier`): fixed, dynamic and kinematic bodies.
- `npm create ollin` starter template.