type TypedArray =
  | Float32Array
  | Float64Array
  | Int8Array
  | Int16Array
  | Int32Array
  | Uint8Array
  | Uint16Array
  | Uint32Array

/** A typed array constructor used as a component field type: `f32`, `u8`, ... */
export type FieldType = new (length: number) => TypedArray
/** Field names and types of a component: `{ x: f32, hp: u8 }`. */
export type Schema = Record<string, FieldType>

/** Field type: 32-bit float. Positions, speeds, timers. */
export const f32 = Float32Array
/** Field type: 64-bit float, for values that need more precision than `f32`. */
export const f64 = Float64Array
/** Field type: signed 32-bit integer. */
export const i32 = Int32Array
/** Field type: unsigned 8-bit integer (0–255). Flags, small counts, enums. */
export const u8 = Uint8Array
/** Field type: unsigned 16-bit integer (0–65535). */
export const u16 = Uint16Array
/** Field type: unsigned 32-bit integer. Colors (0xRRGGBB), texture ids, entity ids. */
export const u32 = Uint32Array

const META = Symbol('component')

interface Meta {
  readonly fields: readonly string[]
  readonly schema: Schema
  readonly defaults: Readonly<Record<string, number>>
  present: Uint8Array
}

/**
 * A component is plain SoA storage indexed by entity: `Position.x[e]`. Arrays are replaced when the world grows past
 * its capacity (16k entities by default), so read `Position.x` inside each system run; never cache it across frames.
 * A cached array from before the growth reads as empty (`undefined`), so the mistake shows up as vanishing sprites.
 */
export type Component<S extends Schema = Schema> = { [K in keyof S]: InstanceType<S[K]> } & {
  readonly [META]: Meta
}

/** Initial values for a component in `world.spawn` / `world.add`: any subset of its fields. */
export type Values<C> = C extends Component<infer S> ? Partial<Record<keyof S, number>> : never
/** An entity is just an id; its data lives in component arrays (`Position.x[e]`). Ids are recycled after `despawn`. */
export type Entity = number

// ponytail: component storage is global, so only one World is live at a time: a new World (game restart, HMR, tests)
// takes the components over with fresh storage. Scope storage per world if several worlds must coexist
/**
 * `defineComponent({ hp: u16, speed: f32 }, { hp: 3 })`. Fields left out of `world.add`/`spawn` take their
 * default, or 0 when there is none.
 */
export function defineComponent<const S extends Schema>(schema: S, defaults: Partial<Record<keyof S, number>> = {}): Component<S> {
  const fields = Object.keys(schema)
  const component: Record<string | symbol, unknown> = {
    [META]: { fields, schema, defaults: defaults as Record<string, number>, present: new Uint8Array(0) } satisfies Meta,
  }
  for (const f of fields) component[f] = new schema[f](0)
  return component as Component<S>
}

const meta = (c: Component) => c[META]

/** @internal 1 at `e` when the entity has `c` (the renderer uploads it). Replaced on growth like the field arrays. */
export const presence = (c: Component) => meta(c).present
const store = (c: Component) => c as unknown as Record<string, TypedArray>

// Growing transfers the old buffer (often without copying) and detaches it, so stale cached arrays read as empty
// instead of silently holding old data. Resizable buffers would keep arrays stable, but V8 runs loops over them ~3x slower.
const grow = <T extends TypedArray>(array: T, capacity: number): T => {
  const Array = array.constructor as new (size: ArrayBuffer | number) => T
  const buffer = array.buffer as ArrayBuffer
  if (buffer.transfer) return new Array(buffer.transfer(capacity * array.BYTES_PER_ELEMENT))
  // ponytail: browsers before ArrayBuffer.transfer (Safari < 17.4, Firefox < 122) copy instead, so a stale cached array
  // keeps its old data rather than reading as empty; drop this branch when they fall out of the supported browsers.
  const next = new Array(capacity)
  next.set(array as never)
  return next
}

function resize(c: Component, capacity: number, keep = true) {
  const m = meta(c)
  for (const f of m.fields) store(c)[f] = keep ? grow(store(c)[f], capacity) : new m.schema[f](capacity)
  m.present = keep ? grow(m.present, capacity) : new Uint8Array(capacity)
}

/** Live set of entities that have every listed component. Iterate `entities`; it stays dense. */
export class Query {
  readonly entities: Entity[] = []
  /** Changes whenever an entity enters or leaves the query, so systems can cache work derived from `entities`. */
  version = 0
  private readonly slot: number[] = []

  constructor(readonly components: readonly Component[]) {}

  /** @internal */
  matches(e: Entity) {
    return this.components.every((c) => meta(c).present[e] === 1)
  }

  /** @internal */
  insert(e: Entity) {
    if ((this.slot[e] ?? -1) >= 0) return
    this.slot[e] = this.entities.push(e) - 1
    this.version++
  }

  /** @internal Swap-remove: iterate `entities` backwards if a system despawns while iterating. */
  delete(e: Entity) {
    const i = this.slot[e] ?? -1
    if (i < 0) return
    const last = this.entities.pop()!
    if (last !== e) {
      this.entities[i] = last
      this.slot[last] = i
    }
    this.slot[e] = -1
    this.version++
  }
}

// Always a tuple: a `C | [C, values]` union would let TS skip excess-key checks, so typos like `{ X: 1 }` would compile.
type Init<C> = readonly [C, NoInfer<Values<C>>?]

/** Holds the entities and their components. There is one per game: `game.world`. */
export class World {
  private capacity: number
  private next = 0
  // ponytail: ids are recycled and an Entity is a bare number, so a stale id can point at a new entity. Code that holds
  // entities across frames (tweens) compares `world.generation(e)`; pack it into the id if that gets common
  private readonly free: Entity[] = []
  private alive: Uint8Array
  private generations: Uint32Array
  private readonly components = new Set<Component>()
  private readonly queries = new Map<string, Query>()
  private readonly ids = new Map<Component, number>()

  constructor(capacity = 16_384) {
    // At least one slot, so doubling on growth always makes room.
    this.capacity = Math.max(1, Math.floor(capacity) || 1)
    this.alive = new Uint8Array(this.capacity)
    this.generations = new Uint32Array(this.capacity)
  }

  /** Changes every time the id `e` is despawned, so `generation(e) !== saved` means `e` is no longer the same entity. */
  generation(e: Entity) {
    return this.generations[e]
  }

  /** Entities alive right now. */
  get count() {
    return this.next - this.free.length
  }

  /** `world.spawn([Position, { x: 10, y: 20 }], [Tag])` */
  spawn<const T extends readonly Component[]>(...inits: { [K in keyof T]: Init<T[K]> }): Entity {
    const e = this.free.pop() ?? this.allocate()
    this.alive[e] = 1
    for (const [c, values] of inits as readonly Init<Component>[]) this.add(e, c, values)
    return e
  }

  /**
   * Removes an entity and all its components. Its id is reused by a later `spawn`, so code that keeps an entity across
   * frames saves `generation(e)` and checks it. Despawning a dead id does nothing.
   */
  despawn(e: Entity) {
    if (!this.alive[e]) return
    for (const c of this.components) if (meta(c).present[e]) this.remove(e, c)
    this.alive[e] = 0
    this.generations[e]++
    this.free.push(e)
  }

  /** Despawns every entity. Queries and component registrations stay, so plugins keep working. */
  clear() {
    for (let e = 0; e < this.next; e++) this.despawn(e)
  }

  /** Adds (or resets) a component. Fields not given in `values` take the component's defaults (0 if none). Does nothing on a despawned entity. */
  add<C extends Component>(e: Entity, c: C, values?: Values<C>) {
    // A despawned (or never spawned) id takes no components: queries would pick up an entity that does not exist.
    if (!this.alive[e]) return
    this.register(c)
    const m = meta(c)
    for (const f of m.fields) store(c)[f][e] = (values as Record<string, number> | undefined)?.[f] ?? m.defaults[f] ?? 0
    if (m.present[e]) return
    m.present[e] = 1
    for (const q of this.queries.values()) if (q.components.includes(c) && q.matches(e)) q.insert(e)
  }

  /** Removes one component from an entity (it leaves the queries that need it). Does nothing if it does not have it. */
  remove(e: Entity, c: Component) {
    if (!meta(c).present[e]) return
    meta(c).present[e] = 0
    for (const q of this.queries.values()) if (q.components.includes(c)) q.delete(e)
  }

  /** Whether the entity has the component right now. */
  has(e: Entity, c: Component) {
    return meta(c).present[e] === 1
  }

  /** Cached: the same components always return the same Query, kept up to date on add/remove. */
  query(...components: Component[]): Query {
    if (!components.length) throw new Error('world.query needs at least one component')
    for (const c of components) this.register(c)
    const key = components.map((c) => this.ids.get(c)).sort((a, b) => a! - b!).join(',')
    let q = this.queries.get(key)
    if (!q) {
      q = new Query(components)
      for (let e = 0; e < this.next; e++) if (this.alive[e] && q.matches(e)) q.insert(e)
      this.queries.set(key, q)
    }
    return q
  }

  private register(c: Component) {
    if (this.components.has(c)) return
    this.ids.set(c, this.ids.size)
    this.components.add(c)
    resize(c, this.capacity, false)
  }

  private allocate(): Entity {
    if (this.next === this.capacity) {
      this.capacity *= 2
      const alive = new Uint8Array(this.capacity)
      alive.set(this.alive)
      this.alive = alive
      const generations = new Uint32Array(this.capacity)
      generations.set(this.generations)
      this.generations = generations
      for (const c of this.components) resize(c, this.capacity)
    }
    return this.next++
  }
}