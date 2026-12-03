<p align="center"><img src="brand/ollin.png" width="140" alt="Ollin logo"></p>

# Ollin

**Ollin** (Nahuatl: *movement*) is a 2D/2.5D game engine written in TypeScript. In the Mexica calendar, *Nahui Ollin* (4 Movement) is the sign of the Fifth Sun, the era we live in.

**Website and docs:** https://tlapalli.studio/ollin/ (with a live demo). Ollin is made by [Tlapalli](https://tlapalli.studio), a small game studio from Mexico.

> **Alpha:** the API may still change between 0.x releases. See the [changelog](CHANGELOG.md).
>
> **Why 0.1.0-alpha.4 follows alpha.3 so closely:** it is the last round of breaking changes before beta. It makes the
> API consistent (colors, loader names, argument order, what is public) and adds what games ask for first: picking
> sprites, a camera that follows, anchors, shapes, loading progress, music, and tile collision. Beta then freezes the
> API as it stands after alpha.4: from then on it only grows, and an existing API changes only to fix a bug, with the
> change documented. Breaking now, in one release with a one-line migration per change, costs less than breaking
> after people build on it. The [changelog](CHANGELOG.md) lists every change and how to update.

- **Performance first:** data lives in SoA `Float32Array`s that go straight to the GPU and can be shared with WASM.
- **Thin friendly layer:** `createGame`, `spawn`, `query`. The data-oriented core stays exposed for those who need it.
- **Plugins:** plain `(game) => void` functions. Rendering, input, audio, physics (`@tlapalli/ollin/rapier`) and 3D are all optional.
- **Batteries that stay out of the way:** typed asset handles (no global string keys) with `withProgress` for loading bars, spritesheets, a camera that follows, stays in bounds and shakes, and Tiled map import (orthogonal and isometric, flipped tiles, `map.moveAndCollide` and `map.tileAt` for tile collision without a physics engine, `cellAt`/`cellCenter` for grid logic and pathfinding).
- **Smooth on any screen:** a fixed-rate simulation for physics, drawn interpolated so it doesn't judder on 120 Hz displays.
- **Scenes with hot reload:** a level is a function; `game.scene(level)` swaps or restarts it, and Vite HMR restarts it in place when you save.
- **Sprites that do the usual things:** spritesheet animation (`Animation`), tint, alpha and flip per sprite, and bitmap text from any CSS or web font, accents and ñ included (`renderer.loadFont` + `spawnText`), with screen-space layers for HUDs. A sprite without a texture is a solid rectangle in its tint, for panels, bars and fades; `Circle` makes it a smooth disc, `spawnLine` draws lines, `renderer.createTexture` turns any Canvas 2D drawing into a texture, and `Anchor` places sprites by their feet or corner.
- **Gameplay helpers:** `tween` any component field with easing, `after`/`every` timers that end with their scene, GPU particle bursts (`renderer.burst`, no per-frame CPU cost), box `overlaps`/`hit` tests, `entityAt` to click and tap sprites, input from keyboard, multi-touch and gamepads with `input.pressed` for one-shot actions, and audio with music and sound channels, stereo pan and streamed music.
- **WebGL2 or WebGPU:** `webgl2()` runs everywhere; `webgpu()` is a drop-in with the same API and output, and falls back to WebGL2 where WebGPU is missing.
- **Devtools:** `devtools()` shows fps, main-thread ms per frame, entity, sprite and draw call counts, and which of your systems cost the most; click a sprite to inspect its components live. Toggle with the key left of 1.
- **Any screen:** `size: 'auto'` follows the canvas on the page and `size: { width: 1280, height: 720 }` letterboxes a fixed size; both render sharp on HiDPI screens and phones and follow resizes, while the game works in screen pixels.
- **2.5D:** z layers, plus y-sorted layers (`renderer.ySort.add(z)`) so characters walk behind and in front of walls and trees.

```ts
const game = await createGame({ canvas, size: 'auto', plugins: [webgl2(), input()] })
const texture = await game.get(Renderer).loadTexture('ollin.png')
const Velocity = defineComponent({ x: f32, y: f32 })

game.world.spawn([Position, { x: 100, y: 100 }], [Velocity, { x: 60 }], [Sprite, { w: 32, h: 32, texture }])

const moving = game.world.query(Position, Velocity)
game.system((dt) => {
  for (const e of moving.entities) {
    Position.x[e] += Velocity.x[e] * dt
    Position.y[e] += Velocity.y[e] * dt
  }
})
game.start()
```

## Start

```bash
npm create ollin@latest my-game   # a Vite project with a small game to change
```

Then follow [Getting started](https://tlapalli.studio/docs/getting-started/), and keep [the guide](https://tlapalli.studio/docs/guide/) at hand for everything else. Questions and things you made go to [GitHub Discussions](https://github.com/Tlapalli/ollin/discussions); AI assistants can read the whole docs at https://tlapalli.studio/llms-full.txt.

## Install in an existing project

```bash
npm install @tlapalli/ollin
npm install @dimforge/rapier2d-simd-compat   # only if you use @tlapalli/ollin/rapier
```

**Browsers:** the last two versions of Chrome, Edge, Firefox and Safari, on desktop and on phones (iOS and Android). It needs WebGL2; `webgpu()` falls back to it. Older browsers with WebGL2 usually work too: Safari before 17.4 and Firefox before 122 lack `ArrayBuffer.transfer`, so the world grows its storage by copying (still correct).

Ollin ships ES modules with TypeScript types and expects a bundler such as Vite. Rapier's own type definitions need `"skipLibCheck": true` (the Vite templates set it) or `"lib": ["ESNext", "DOM"]` in your `tsconfig.json`.

## Declaring a game

Instead of loading assets by hand, a game can declare them once in a `.ollin` file, one directive per line:

```
#game(width: 1280, height: 720, background: #1b1b1b, pixelArt: true)

#texture tiles ./art/tiles.png  (frame: 16x16)
#atlas   hero  ./art/hero.json
#sound   jump  ./sfx/jump.wav
#font    ui    (family: "monospace", size: 16)
#map     level /maps/level.tmj
```

```ts
// vite.config.ts: plugins: [ollin()] from '@tlapalli/ollin/vite'
import { assets, game } from './game.ollin'

game.world.spawn([Position, { x: 100, y: 100 }], [Sprite, assets.hero.sprite('idle 0')], [Animation, assets.hero.tags.run])
```

The Vite plugin turns the file into a module that creates the game and loads everything in parallel, stops the build with the file and line when a path is wrong, and writes `game.ollin.d.ts` so `assets.hero` is typed. Paths starting with `/` come from `public/` (Tiled maps go there, so their tileset images ship too). Maps load once and spawn per scene: `assets.level.spawn()`.

## Performance

`examples/bench` runs the same bouncing-sprite simulation in Ollin, PixiJS 8.23 and Phaser 4.2.1 on a 1280x720 canvas. PixiJS runs it two ways: one `Sprite` per object in a `Container` (the idiomatic way), and a `ParticleContainer` with only positions dynamic (its fast path, which gives up per-sprite tint, alpha and rotation changes). Phaser runs it with one `Image` per sprite, and with a `SpriteGPULayer` updated with `editMember` every frame.

Each page reports main-thread work per frame: the time spent inside `requestAnimationFrame` callbacks (simulation, engine and WebGL calls). That is what eats the 16.6 ms budget of a 60 fps frame. Measured in Chromium with vsync on, on an Apple M4 Max with the CPU throttled 4x to approximate a mid-range phone (median of 3 runs in random order):

| Sprites | Ollin | Pixi ParticleContainer | Pixi Sprite | Phaser GPU layer | Phaser Image |
| ------: | ----: | ---------------------: | ----------: | ---------------: | -----------: |
| 1,000 | 0.03 ms | 0.04 ms | 0.18 ms | 0.17 ms | 0.24 ms |
| 5,000 | 0.09 ms | 0.12 ms | 1.16 ms | 0.95 ms | 1.64 ms |
| 10,000 | 0.14 ms | 0.23 ms | 2.48 ms | 1.90 ms | 2.83 ms |
| 20,000 | 0.47 ms | 0.62 ms | 6.48 ms | 3.87 ms | 6.77 ms |
| 50,000 | 1.32 ms | 1.58 ms | 18.70 ms | 10.59 ms | 23.93 ms |

At 20,000 sprites Ollin spends 3% of the frame budget, with per-sprite tint, alpha, flip, rotation and frame still free to change every frame. Results under 1 ms are noisy (CPU frequency scaling), so read them as ratios; PixiJS also swings between runs (its ParticleContainer measured 0.41–0.95 ms at 20,000 across sessions, while Ollin stayed at 0.34–0.45 ms).

Ollin does not pack sprites on the CPU. The shader reads each sprite's components by entity id straight from the ECS arrays, which are uploaded as they are; per sprite, the CPU only writes its id into a batch, and skips even that while no sprite was added or removed and no `z` or `texture` changed. The WebGPU backend (`bench/ollin.html?webgpu`) costs the same as WebGL2.

Open `bench/ollin.html?count=N`, `bench/pixi.html?count=N` (`&mode=particle` for the ParticleContainer), `bench/phaser.html?count=N` and `bench/phaser-gpu.html?mode=cpu&count=N` from `npm run dev` to reproduce; each page prints its average and p95 work per frame after a 4 s run. `phaser-gpu.html?mode=gpu` moves sprites with shader tweens instead, a ceiling for static scenery rather than the same workload.

## Development

```bash
npm install
npm run dev        # examples: bunnymark, physics, a Tiled platformer, an isometric map, four small complete games (xolo, ocelotl, mictlan, tenochtitlan) and the PixiJS and Phaser benchmark
npm test
npm run typecheck
```

## Identity

The palette comes from the codices: red `#B5302A` (*tlapalli*), turquoise `#1F9E9A` (*xihuitl*), amate paper `#F3E6C9` (*amatl*), ink `#1B1B1B` (*tlilli*). *In tlilli in tlapalli*, "the black ink, the red ink", is the Nahuatl expression for writing and wisdom. The logo in `brand/ollin.png` is the Ollin day sign drawn as a codex glyph: four lobes turning around a central eye.