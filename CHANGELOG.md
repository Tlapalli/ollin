# Changelog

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
