import { World } from './ecs'

/** Typed key for a shared resource (renderer, input, physics...). */
export type Token<T> = symbol & { readonly __type?: T }
/** Creates a typed resource key: `const Score = token<number>('Score')`, then `game.set(Score, 0)` and `game.get(Score)`. */
export const token = <T>(name: string) => Symbol(name) as Token<T>

/** A function run every frame (or every fixed tick), with the elapsed time in seconds. Register it with `game.system`. */
export type System = (dt: number) => void
/** Adds a feature to the game: registers resources with `game.set` and systems with `game.system`. Pass plugins to `createGame`. */
/**
 * Adds a feature to a game: registers resources and systems. It may return a function that undoes what it set up
 * outside the game (listeners, DOM, GPU and audio resources), which `game.destroy()` calls.
 */
export type Plugin = (game: Game) => void | (() => void) | Promise<void | (() => void)>
/**
 * A level, menu or screen. It spawns entities and registers systems; it may return a cleanup function
 * for anything else it set up (DOM listeners, timers). See `game.scene`.
 */
export type Scene = (game: Game) => void | (() => void) | Promise<void | (() => void)>
/**
 * `fixed` runs at a constant rate (game logic that must not depend on frame rate, moving kinematic bodies), then
 * `physics` on the same tick (physics plugins step there, after the game's fixed logic), then `update` and `render`
 * once per frame.
 */
export type Stage = 'fixed' | 'physics' | 'update' | 'render'

/** Options for `createGame`. */
export interface GameOptions {
  canvas: HTMLCanvasElement
  plugins?: Plugin[]
  /** Initial entity capacity; the world doubles it when full. Default 16,384. */
  capacity?: number
  /** Seconds per `fixed` step. Default 1/60. */
  fixedDt?: number
  /**
   * The game's size in screen pixels: what the camera shows at zoom 1, and the unit of screen layers, clip rectangles
   * and the pointer. Size the canvas on the page with CSS (`width: 100%; height: 100%` for the whole window).
   * - `'auto'`: follows the canvas's size on the page, in CSS pixels.
   * - `{ width: 1280, height: 720 }`: a fixed size, scaled to fit the canvas and centered, with bars in the
   *   background color, so the game looks the same on every screen.
   *
   * Either way the canvas renders at the screen's full resolution (sharp on HiDPI screens and phones) and follows
   * resizes and rotations. Leave it out to draw the canvas's own `width` x `height` as they are and size it yourself.
   */
  size?: 'auto' | { width: number; height: number }
}

/** Where the game sits on the canvas: canvas pixel = `x + screen pixel * scale`. */
export interface Viewport {
  x: number
  y: number
  scale: number
}

/** The running game: its world, resources, systems, scenes and loop. Created by `createGame`. */
export interface Game {
  readonly canvas: HTMLCanvasElement
  /** The game's size in screen pixels (see `GameOptions.size`). Place HUDs and menus with it, not with the canvas. */
  readonly width: number
  readonly height: number
  /** Where the game is drawn on the canvas, in canvas pixels (renderers and overlays use it). */
  readonly viewport: Readonly<Viewport>
  /** Converts a point on the page (`clientX`, `clientY` of a mouse or touch event) to screen pixels. */
  toScreen(clientX: number, clientY: number): { x: number; y: number }
  readonly world: World
  readonly fixedDt: number
  /**
   * How far the frame is between the last fixed tick and the next, 0–1. The renderer uses it to draw `Interpolate`
   * entities between their last two fixed-tick transforms, so physics looks smooth on 120 Hz screens.
   */
  readonly fixedAlpha: number
  /** Registers a shared resource under a typed token (plugins register theirs): `game.set(Score, { points: 0 })`. */
  set<T>(key: Token<T>, value: T): void
  /** The resource registered under a token: `game.get(Renderer)`. Throws if nothing registered it (a missing plugin). */
  get<T>(key: Token<T>): T
  /** Registers a system; returns a function that removes it (tweens and timers remove themselves when done). */
  system(fn: System, stage?: Stage): () => void
  /**
   * Switches to a scene: removes the systems the previous scene registered, runs its cleanup and despawns every
   * entity, then runs the new scene. Systems and resources from plugins stay. Call it again with the same scene
   * to restart it. For hot reload during development:
   * `import.meta.hot?.accept('./level', (m) => m && game.scene(m.level))`
   *
   * Switches run in order: each one starts after the code that asked for it returns (a system that switches finishes
   * its frame first) and after the previous scene finished loading, so a slow scene never mixes with the next one.
   * A scene's own setup must not `await game.scene(...)`, which would wait for itself; switch from a system or `after`.
   */
  scene(scene: Scene): Promise<void>
  /** Runs the current scene again from scratch, like calling `game.scene` with it. Does nothing before the first scene. */
  restart(): Promise<void>
  /** Advances one frame manually; useful in tests and environments without requestAnimationFrame. */
  step(dt: number): void
  /** Starts the frame loop. Calling it while running keeps a single loop. */
  start(): void
  /** Stops the frame loop, also from inside a system; `start` resumes it. */
  stop(): void
  /**
   * Adds a plugin after the game was created (one the `.ollin` file does not declare, say): `await game.use(debug())`.
   * Same as listing it in `plugins`, so `game.destroy()` releases it too.
   */
  use(plugin: Plugin): Promise<void>
  /**
   * Ends the game for good: stops the loop, runs the scene's cleanup, despawns everything and lets every plugin release
   * what it set up (listeners, overlays, the GPU context, audio). For pages that mount and unmount a game, like a
   * component in React or Vue. Make a new game to play again.
   */
  destroy(): void
}

// Caps catch-up after a stall (tab in background, breakpoint) to a few fixed steps instead of a spiral of death.
const MAX_DT = 0.1

/**
 * Creates a game on a canvas and runs its plugins in order (renderer first, so others can use it).
 * `const game = await createGame({ canvas, plugins: [webgl2(), input(), audio()] })`, then `game.scene(...)` and `game.start()`.
 */
export async function createGame(options: GameOptions): Promise<Game> {
  const { canvas, plugins = [], capacity, fixedDt = 1 / 60, size } = options
  if (!(fixedDt > 0 && fixedDt < Infinity)) throw new Error(`createGame: fixedDt must be a positive number of seconds, got ${fixedDt}`)
  const resources = new Map<symbol, unknown>()
  const stages: Record<Stage, System[]> = { fixed: [], physics: [], update: [], render: [] }
  let accumulator = 0
  let frame = 0
  let last = 0
  // Systems registered while a scene is active belong to it and are removed when the scene changes.
  let owned: Set<System> | undefined
  let cleanup: (() => void) | void
  let current: Scene | undefined
  // Scene switches run one after another, so a scene still loading never registers into the next one.
  let switching: Promise<void> = Promise.resolve()
  // Bumped by start and stop, so a frame from an older loop never schedules another.
  let loop = 0
  // What plugins and the size observer set up outside the game, released by destroy().
  const releases: (() => void)[] = []
  let observer: ResizeObserver | undefined
  const resume = () => (last = 0)

  const viewport: Viewport = { x: 0, y: 0, scale: 1 }
  // The canvas's size on the page, in CSS pixels and in device pixels, kept by a ResizeObserver.
  let css = { w: 0, h: 0 }
  let device = { w: 0, h: 0 }
  // Whether the observer reports exact device pixels; without them (Safari) a devicePixelRatio change with the same CSS
  // size fires no resize, so fit() derives device pixels from the CSS size every frame.
  let exact = false
  const measure = (w: number, h: number, dw?: number, dh?: number) => {
    css = { w, h }
    exact = dw !== undefined
    device = { w: dw ?? Math.round(w * devicePixelRatio), h: dh ?? Math.round(h * devicePixelRatio) }
  }
  /** Updates the game size, the canvas resolution and the viewport; runs at the start of every frame. */
  const fit = () => {
    const g = game as { width: number; height: number }
    if (!size) {
      g.width = canvas.width
      g.height = canvas.height
      return
    }
    if (!exact) device = { w: Math.round(css.w * devicePixelRatio), h: Math.round(css.h * devicePixelRatio) }
    if (canvas.width !== device.w) canvas.width = device.w
    if (canvas.height !== device.h) canvas.height = device.h
    if (size === 'auto') {
      g.width = css.w
      g.height = css.h
      viewport.scale = css.w ? device.w / css.w : 1
      return
    }
    // ponytail: any scale, so pixel art can get uneven pixels; snap the scale to whole steps if a game needs a strict grid
    g.width = size.width
    g.height = size.height
    viewport.scale = Math.min(device.w / size.width, device.h / size.height) || 1
    viewport.x = Math.round((device.w - size.width * viewport.scale) / 2)
    viewport.y = Math.round((device.h - size.height * viewport.scale) / 2)
  }

  const game: Game = {
    canvas,
    width: 0,
    height: 0,
    viewport,
    toScreen(clientX, clientY) {
      const r = canvas.getBoundingClientRect()
      return {
        x: (((clientX - r.left) / r.width) * canvas.width - viewport.x) / viewport.scale,
        y: (((clientY - r.top) / r.height) * canvas.height - viewport.y) / viewport.scale,
      }
    },
    world: new World(capacity),
    fixedDt,
    fixedAlpha: 0,
    set: (key, value) => void resources.set(key, value),
    get(key) {
      if (!resources.has(key)) throw new Error(`Resource not registered: ${key.description}`)
      return resources.get(key) as never
    },
    system(fn, stage = 'update') {
      stages[stage].push(fn)
      const scene = owned
      scene?.add(fn)
      return () => {
        stages[stage] = stages[stage].filter((f) => f !== fn)
        scene?.delete(fn)
      }
    },
    scene(scene) {
      current = scene
      const swap = async () => {
        if (owned) {
          const old = owned
          // New arrays rather than splicing, so a stage that is iterating right now finishes safely.
          for (const stage of Object.keys(stages) as Stage[]) stages[stage] = stages[stage].filter((fn) => !old.has(fn))
        }
        const done = cleanup
        cleanup = undefined
        done?.()
        game.world.clear()
        owned = new Set()
        cleanup = await scene(game)
      }
      // Queued after the switch in progress, and run even if that one failed; the caller still sees its own error.
      const run = switching.then(swap)
      switching = run.catch(() => {})
      return run
    },
    restart: () => (current ? game.scene(current) : Promise.resolve()),
    step(dt) {
      if (!(dt >= 0 && dt < Infinity)) throw new Error(`game.step: dt must be a finite number of seconds, 0 or more, got ${dt}`)
      fit()
      accumulator += dt
      while (accumulator >= fixedDt) {
        for (const fn of stages.fixed) fn(fixedDt)
        for (const fn of stages.physics) fn(fixedDt)
        accumulator -= fixedDt
      }
      ;(game as { fixedAlpha: number }).fixedAlpha = accumulator / fixedDt
      for (const fn of stages.update) fn(dt)
      for (const fn of stages.render) fn(dt)
    },
    start() {
      game.stop()
      const id = loop
      // Hidden tabs get no frames; coming back resumes from that moment instead of jumping ahead by MAX_DT.
      globalThis.document?.addEventListener('visibilitychange', resume)
      const tick = (t: number) => {
        game.step(last ? Math.min((t - last) / 1000, MAX_DT) : 0)
        last = t
        if (id === loop) frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    },
    async use(plugin) {
      const release = await plugin(game)
      if (typeof release === 'function') releases.push(release)
    },
    destroy() {
      game.stop()
      const done = cleanup
      cleanup = undefined
      done?.()
      game.world.clear()
      for (const stage of Object.keys(stages) as Stage[]) stages[stage] = []
      for (const release of releases.reverse()) release()
      releases.length = 0
      observer?.disconnect()
    },
    stop() {
      loop++
      globalThis.cancelAnimationFrame?.(frame) // absent in tests and workers, where the loop never started
      globalThis.document?.removeEventListener('visibilitychange', resume)
      last = 0
    },
  }

  if (size) {
    // A canvas sized only by its width/height attributes would grow each time its resolution is set: pin its CSS size.
    for (const axis of ['width', 'height'] as const) {
      const before = canvas.getBoundingClientRect()[axis]
      canvas[axis] += 1
      const pinned = canvas.getBoundingClientRect()[axis] !== before
      canvas[axis] -= 1
      if (pinned) canvas.style[axis] = `${before}px`
    }
    const r = canvas.getBoundingClientRect()
    measure(r.width, r.height)
    observer = new ResizeObserver(([entry]) => {
      const box = entry.contentBoxSize[0]
      const pixels = entry.devicePixelContentBoxSize?.[0] // exact device pixels; Safari lacks it and gets the rounded estimate
      measure(box.inlineSize, box.blockSize, pixels?.inlineSize, pixels?.blockSize)
    })
    // Observing device pixels also catches devicePixelRatio changes (zoom, moving to another screen).
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' })
    } catch {
      observer.observe(canvas)
    }
  }
  fit()
  for (const plugin of plugins) await game.use(plugin)
  return game
}

/**
 * Waits for several loads like `Promise.all` and reports each one that finishes, for a loading bar:
 * `const [t, s] = await withProgress([renderer.loadTextures({...}), audio.loadSounds({...})], (done, total) => (Sprite.w[bar] = (200 * done) / total))`.
 * Each task counts once, so pass separate loads for a finer bar. Start the game first (`game.start()`) so the bar draws.
 */
export function withProgress<const T extends readonly unknown[]>(tasks: T, onProgress: (done: number, total: number) => void): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  let done = 0
  onProgress(0, tasks.length)
  return Promise.all(tasks.map((task) => Promise.resolve(task).then((value) => (onProgress(++done, tasks.length), value)))) as never
}
