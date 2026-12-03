import RAPIER from '@dimforge/rapier2d-simd-compat'
import { Interpolate, Position, Rotation } from './components'
import { token, type Plugin } from './core'
import { defineComponent, f32, u8, type Entity } from './ecs'

/**
 * `Dynamic` bodies are moved by physics. `Fixed` ones never move. `Kinematic` ones are moved by the game: set their
 * `Position` (and `Rotation`) in a `fixed` system and physics follows, pushing and carrying dynamic bodies
 * (moving platforms, doors, elevators).
 */
export const BodyType = { Dynamic: 0, Fixed: 1, Kinematic: 2 } as const
/** Collider shapes for `Collider.shape`. */
export const Shape = { Box: 0, Ball: 1 } as const

/**
 * Physics body for an entity with `Position` + `Collider`. The body is created on the next fixed tick. After that,
 * a dynamic body's transform belongs to Rapier, which writes it back to `Position` (and `Rotation`, if present);
 * a kinematic body follows `Position`. Moving bodies get `Interpolate`, so they look smooth on any refresh rate.
 */
export const RigidBody = defineComponent({ type: u8 })

/** Collider in pixels: `w`/`h` for boxes, `w` is the diameter for balls. Zero means Rapier's default. */
export const Collider = defineComponent({ shape: u8, w: f32, h: f32, density: f32, friction: f32, restitution: f32 })

/**
 * The Rapier world and helpers: `game.get(Physics)` after adding the `rapier()` plugin.
 * @experimental `rapier`, `world` and `body` are Rapier's own API, so they change with Rapier's versions.
 */
export interface Physics {
  /** The Rapier module (`Ray`, `ColliderDesc`, ...), so games don't import their own copy. */
  rapier: typeof RAPIER
  /** The Rapier world, for raycasts, joints and anything the components don't cover. */
  world: RAPIER.World
  /**
   * Rapier body of an entity, to apply impulses or read velocities. `undefined` until the next physics tick creates it,
   * and once the entity is despawned or loses `Position`, `RigidBody` or `Collider`.
   */
  body(e: Entity): RAPIER.RigidBody | undefined
  /** Pixels per meter. */
  scale: number
}

/** Resource key for the `Physics` registered by `rapier()`. */
export const Physics = token<Physics>('Physics')

/** Options for the `rapier()` plugin. */
export interface RapierOptions {
  /** Gravity in m/s², positive is down (screen space). */
  gravity?: number
  /** Pixels per meter. Rapier is tuned for objects around 0.1–10 m. */
  scale?: number
}

/**
 * Plugin that runs Rapier 2D physics for entities with `RigidBody` + `Collider`, stepping in the `physics` stage.
 * `createGame({ canvas, plugins: [webgl2(), rapier({ gravity: 25, scale: 32 })] })`
 */
export const rapier = (options: RapierOptions = {}): Plugin =>
  async (game) => {
    const { gravity = 9.81, scale = 50 } = options
    await RAPIER.init()
    const physics = new RAPIER.World({ x: 0, y: gravity })
    physics.timestep = game.fixedDt
    const bodies = new Map<Entity, RAPIER.RigidBody>()
    // Each body's entity generation: a despawned entity's recycled id must not keep the old body.
    const generations = new Map<Entity, number>()
    const pending = game.world.query(Position, RigidBody, Collider)

    const create = (e: Entity) => {
      const type = RigidBody.type[e]
      const desc =
        type === BodyType.Fixed ? RAPIER.RigidBodyDesc.fixed() : type === BodyType.Kinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic()
      desc.setTranslation(Position.x[e] / scale, Position.y[e] / scale)
      if (game.world.has(e, Rotation)) desc.setRotation(Rotation.angle[e])
      const body = physics.createRigidBody(desc)

      const w = Collider.w[e] / scale
      const h = Collider.h[e] / scale
      const collider = Collider.shape[e] === Shape.Ball ? RAPIER.ColliderDesc.ball(w / 2) : RAPIER.ColliderDesc.cuboid(w / 2, h / 2)
      if (Collider.density[e]) collider.setDensity(Collider.density[e])
      if (Collider.friction[e]) collider.setFriction(Collider.friction[e])
      if (Collider.restitution[e]) collider.setRestitution(Collider.restitution[e])
      physics.createCollider(collider, body)

      bodies.set(e, body)
      generations.set(e, game.world.generation(e))
      if (type !== BodyType.Fixed && !game.world.has(e, Interpolate)) game.world.add(e, Interpolate)
    }

    const destroy = (e: Entity) => {
      physics.removeRigidBody(bodies.get(e)!)
      bodies.delete(e)
      generations.delete(e)
    }

    // A recycled id must not hand out the previous entity's body before the next tick removes it.
    game.set(Physics, { rapier: RAPIER, world: physics, body: (e) => (generations.get(e) === game.world.generation(e) ? bodies.get(e) : undefined), scale })

    game.system(() => {
      // A body lives exactly as long as its entity has what created it (Position, RigidBody, Collider): despawning or
      // removing any of them removes the body; a recycled id comes back with a new generation.
      for (const e of bodies.keys()) if (!pending.matches(e) || game.world.generation(e) !== generations.get(e)) destroy(e)
      for (const e of pending.entities) if (!bodies.has(e)) create(e)

      const { x, y } = Position
      const { angle } = Rotation
      for (const [e, body] of bodies) {
        if (!body.isKinematic()) continue
        body.setNextKinematicTranslation({ x: x[e] / scale, y: y[e] / scale })
        if (game.world.has(e, Rotation)) body.setNextKinematicRotation(angle[e])
      }

      physics.step()

      for (const [e, body] of bodies) {
        if (!body.isDynamic() || body.isSleeping()) continue
        const t = body.translation()
        x[e] = t.x * scale
        y[e] = t.y * scale
        if (game.world.has(e, Rotation)) angle[e] = body.rotation()
      }
    }, 'physics')
    return () => physics.free()
  }
