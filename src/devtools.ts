import { Animation, Position, Rotation, Sprite } from './components'
import type { Plugin } from './core'
import type { Component, Entity, World } from './ecs'
import { entityAt, Renderer } from './render'

/** Options for the `devtools()` plugin. */
export interface DevtoolsOptions {
  /** `KeyboardEvent.code` that shows and hides the panel. Default `Backquote` (the key left of 1). */
  key?: string
  /** Your components, by name, for the inspector: `{ Velocity, Health }`. Built-in components are always listed. */
  components?: Record<string, Component>
  /** Start with the panel visible. Default true. */
  open?: boolean
}

// Refreshing the panel a few times per second keeps its own DOM cost out of the numbers it shows.
const REFRESH_MS = 250

/**
 * Development overlay: fps, main-thread ms per frame, entity, sprite and draw call counts, and the systems that cost
 * the most. Click a sprite while the panel is open to inspect its components live. Add it after `webgl2()`. It is DOM, not sprites, so it survives
 * scene changes and never shows up in the counts it measures. It also exposes the game as `ollin.game` in the browser
 * console, for poking at entities while it runs.
 */
export const devtools =
  (options: DevtoolsOptions = {}): Plugin =>
  (game) => {
    const { key = 'Backquote', components = {}, open = true } = options
    const { canvas, world } = game
    const renderer = game.get(Renderer)
    Object.assign(globalThis, { ollin: { game } })
    const named = Object.entries({ Position, Rotation, Sprite, Animation, ...components })

    const panel = document.createElement('pre')
    panel.style.cssText =
      'position:fixed;left:8px;bottom:8px;margin:0;padding:6px 8px;z-index:9999;max-width:calc(100vw - 32px);' +
      'font:12px/1.4 ui-monospace,monospace;color:#f3e6c9;background:#1b1b1bcc;border-left:3px solid #1f9e9a;' +
      'pointer-events:none;white-space:pre-wrap'
    panel.hidden = !open
    document.body.append(panel)
    const off = new AbortController()
    const { signal } = off
    addEventListener(
      'keydown',
      (e) => {
        if (e.code === key) panel.hidden = !panel.hidden
      },
      { signal },
    )

    let selected = -1
    let selectedGeneration = 0
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (panel.hidden) return
        const { x: sx, y: sy } = game.toScreen(e.clientX, e.clientY)
        selected = entityAt(game, sx, sy)
        if (selected >= 0) selectedGeneration = world.generation(selected)
      },
      { signal },
    )

    // Per-system time for systems registered after devtools (scenes, tweens, timers), labeled by the file that registered them and
    // their name or first code, and summed per label, so a scene restart or many tweens from one line add up.
    // Earlier plugins (the renderer, input) show as the rest of the frame. Timed only while the panel is visible.
    const costs = new Map<string, number>()
    const system = game.system
    game.system = (fn, stage) => {
      const label = systemLabel(fn.name, String(fn), new Error().stack ?? '', ENGINE)
      return system((dt) => {
        if (panel.hidden) return fn(dt)
        const t0 = performance.now()
        fn(dt)
        costs.set(label, (costs.get(label) ?? 0) + performance.now() - t0)
      }, stage)
    }

    // Main-thread work = time inside game.step, which covers every stage and the WebGL calls.
    let frames = 0
    let work = 0
    let worst = 0
    let since = performance.now()
    const step = game.step
    game.step = (dt) => {
      const t0 = performance.now()
      step(dt)
      const now = performance.now()
      const ms = now - t0
      frames++
      work += ms
      worst = Math.max(worst, ms)
      if (now - since < REFRESH_MS) return
      if (!panel.hidden) {
        const { drawCalls, sprites: drawn } = renderer.stats
        panel.textContent =
          `${renderer.backend}  ${Math.round((frames * 1000) / (now - since))} fps  ${(work / frames).toFixed(2)} ms/frame (max ${worst.toFixed(2)})\n` +
          `${world.count} entities  ${drawn} sprites  ${drawCalls} draw calls\n` +
          heaviest(costs, work, frames) +
          inspect(world, named, selected >= 0 && world.generation(selected) !== selectedGeneration ? -2 : selected)
      }
      costs.clear()
      frames = work = worst = 0
      since = now
    }
    return () => {
      off.abort()
      panel.remove()
      Reflect.deleteProperty(globalThis, 'ollin')
    }
  }


// Engine code lives next to this file (src/ in the repo, one dist/ folder when published).
const ENGINE = import.meta.url.slice(0, import.meta.url.lastIndexOf('/') + 1)

/**
 * @internal Names a system: the file that registered it (first stack frame outside the engine) and its function name,
 * or the start of its code. Stack line numbers point into the bundled code, not your source, so they are left out.
 */
export const systemLabel = (name: string, source: string, stack: string, engine: string) => {
  const frame = stack
    .split('\n')
    .map((line) => /((?:https?|file):\/\/[^\s()]+?):\d+:\d+/.exec(line))
    .find((m) => m && !m[1].startsWith(engine))
  const file = frame ? frame[1].split('?')[0].split('/').pop() : ''
  const body = source.replace(/\s+/g, ' ').replace(/^(async )?(function\s*[\w$]*\s*)?\([^)]*\) (=> )?\{? ?/, '').replace(/ ?\}$/, '')
  const what = name || (body.length > 48 ? body.slice(0, 47) + '…' : body) || 'system'
  return file ? `${file}: ${what}` : what
}

/** @internal The five costliest systems in ms per frame, and the rest of the frame (renderer, earlier plugins). */
export const heaviest = (costs: Map<string, number>, work: number, frames: number) => {
  if (!costs.size || !frames) return ''
  const top = [...costs].sort((a, b) => b[1] - a[1]).slice(0, 5)
  const timed = [...costs.values()].reduce((a, b) => a + b, 0)
  const row = (label: string, ms: number) => `  ${(ms / frames).toFixed(2).padStart(6)} ms  ${label}\n`
  return `systems\n${top.map(([l, ms]) => row(l, ms)).join('')}${row('rest of the frame (renderer, plugins)', Math.max(0, work - timed))}`
}

const inspect = (world: World, named: [string, Component][], e: Entity) => {
  if (e === -2) return 'the selected entity was despawned; click a sprite to inspect it'
  if (e < 0) return 'click a sprite to inspect it'
  const lines = named
    .filter(([, c]) => world.has(e, c))
    .map(([name, c]) => `${name.padEnd(10)}${Object.keys(c).map((f) => `${f} ${format(f, (c as never as Record<string, ArrayLike<number>>)[f][e])}`).join('  ')}`)
  return `entity ${e}\n${lines.length ? lines.join('\n') : '(despawned)'}`
}

const format = (field: string, v: number) => (field === 'tint' ? `#${v.toString(16).padStart(6, '0')}` : +v.toFixed(2))