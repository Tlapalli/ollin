import { drawnPosition, Position } from './components'
import { token, type Game } from './core'
import type { Entity, World } from './ecs'
import { ortho, type Mat4 } from './math'

/** A world rectangle, for `camera.bounds`. */
export interface CameraBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Options for `camera.follow`. */
export interface FollowOptions {
  /**
   * How quickly the camera catches up, from 0 to 1: the share of the distance it covers per frame at 60 fps (the same
   * at any frame rate). 1, the default, keeps the target centered; 0.1 trails it smoothly.
   */
  lerp?: number
  /** A box around the screen center, in screen pixels, where the target moves without moving the camera. */
  deadzone?: { width: number; height: number }
}

/**
 * 2D camera: `x`/`y` is the world point at the center of the screen, `zoom` scales world pixels.
 * The default view (centered on the canvas, zoom 1) maps world coordinates 1:1 to screen pixels.
 */
// ponytail: no camera rotation; add it to viewProj and toWorld when a game needs it
export interface Camera {
  x: number
  y: number
  zoom: number
  /** View size in screen pixels; the renderer keeps it in sync with the game's size. */
  width: number
  height: number
  /**
   * World rectangle the view stays inside, such as the level's edges; `null` (the default) for none. When the view is
   * bigger than the rectangle, the camera centers on it. `camera.bounds = { x: 0, y: 0, width: map.width, height: map.height }`
   */
  bounds: CameraBounds | null
  /**
   * Keeps an entity in view, where the renderer draws it (so `Interpolate` entities stay smooth). It stops when the
   * entity is despawned; `camera.follow(null)` stops it too. `camera.follow(player, { lerp: 0.1 })`
   */
  follow(e: Entity | null, options?: FollowOptions): void
  /** Shakes the view by up to `intensity` screen pixels, fading out over `duration` seconds (default 0.3): hits, explosions. */
  shake(intensity: number, duration?: number): void
  /** Converts screen pixels (e.g. `Input.pointer`) to world coordinates. */
  toWorld(sx: number, sy: number): { x: number; y: number }
  /** @internal */
  viewProj(out: Mat4): Mat4
  /** @internal Moves the camera for this frame: follow, bounds and shake. The renderer calls it before drawing. */
  update(dt: number, game: Game): void
}

/** Resource key for the camera, created by the renderer plugin: `game.get(Camera)`. */
export const Camera = token<Camera>('Camera')

/** A camera centered on a `width` x `height` canvas at zoom 1. The renderer creates one for you. */
export function createCamera(width: number, height: number, world?: World): Camera {
  let target: { e: Entity; generation: number; lerp: number; deadzone: { width: number; height: number } } | null = null
  let shake = { intensity: 0, duration: 0, left: 0 }
  let ox = 0
  let oy = 0
  return {
    x: width / 2,
    y: height / 2,
    zoom: 1,
    width,
    height,
    bounds: null,
    follow(e, options = {}) {
      // The generation is taken now, so an entity despawned before the next frame (its id recycled) is never followed.
      target = e === null ? null : { e, generation: world ? world.generation(e) : -1, lerp: options.lerp ?? 1, deadzone: options.deadzone ?? { width: 0, height: 0 } }
    },
    shake(intensity, duration = 0.3) {
      shake = { intensity, duration, left: duration }
    },
    toWorld(sx, sy) {
      return { x: this.x + (sx - this.width / 2) / this.zoom, y: this.y + (sy - this.height / 2) / this.zoom }
    },
    viewProj(out) {
      const hw = this.width / 2 / this.zoom
      const hh = this.height / 2 / this.zoom
      const x = this.x + ox
      const y = this.y + oy
      return ortho(out, x - hw, x + hw, y + hh, y - hh, -1000, 1000)
    },
    update(dt, game) {
      const { world } = game
      if (target) {
        const { e } = target
        if (target.generation < 0) target.generation = world.generation(e)
        if (world.generation(e) !== target.generation || !world.has(e, Position)) target = null
        else {
          const at = drawnPosition(game, e)
          // Where the camera must be for the target to sit on the deadzone's edge (or the center, without one).
          const hw = target.deadzone.width / 2 / this.zoom
          const hh = target.deadzone.height / 2 / this.zoom
          const tx = at.x > this.x + hw ? at.x - hw : at.x < this.x - hw ? at.x + hw : this.x
          const ty = at.y > this.y + hh ? at.y - hh : at.y < this.y - hh ? at.y + hh : this.y
          const k = target.lerp >= 1 ? 1 : 1 - Math.pow(1 - Math.max(0, target.lerp), dt * 60)
          this.x += (tx - this.x) * k
          this.y += (ty - this.y) * k
        }
      }
      const b = this.bounds
      if (b) {
        const hw = this.width / 2 / this.zoom
        const hh = this.height / 2 / this.zoom
        this.x = hw * 2 >= b.width ? b.x + b.width / 2 : Math.min(Math.max(this.x, b.x + hw), b.x + b.width - hw)
        this.y = hh * 2 >= b.height ? b.y + b.height / 2 : Math.min(Math.max(this.y, b.y + hh), b.y + b.height - hh)
      }
      shake.left = Math.max(0, shake.left - dt)
      const amount = shake.duration > 0 ? (shake.intensity * shake.left) / shake.duration / this.zoom : 0
      ox = (Math.random() * 2 - 1) * amount
      oy = (Math.random() * 2 - 1) * amount
    },
  }
}
