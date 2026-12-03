import { describe, expect, it } from 'vitest'
import { createGame, token, withProgress } from './core'
import { defineComponent, f32, u8, World } from './ecs'
import { mat4, ortho } from './math'

const project = (m: Float32Array, x: number, y: number) => [m[0] * x + m[12], m[5] * y + m[13]]

describe('ortho', () => {
  it('maps screen space (top-left origin) to clip space', () => {
    const m = ortho(mat4(), 0, 800, 600, 0, -1, 1)
    const close = ([x, y]: number[], ex: number, ey: number) => {
      expect(x).toBeCloseTo(ex, 5)
      expect(y).toBeCloseTo(ey, 5)
    }
    close(project(m, 0, 0), -1, 1)
    close(project(m, 800, 600), 1, -1)
  })
})

describe('World', () => {
  it('grows storage past capacity; arrays cached from before read as empty instead of stale', () => {
    const Health = defineComponent({ hp: f32 }, { hp: 3 })
    const world = new World(2)
    world.spawn([Health])
    const stale = Health.hp
    const ids = Array.from({ length: 100 }, () => world.spawn([Health]))
    expect(Health.hp[ids[99]]).toBe(3)
    expect(Health.hp[0]).toBe(3) // kept across growth
    expect(stale.length).toBe(0)
    expect(stale[0]).toBeUndefined()
  })

  it('grows by copying where ArrayBuffer.transfer is missing (older Safari and Firefox)', () => {
    const transfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'transfer')!
    Reflect.deleteProperty(ArrayBuffer.prototype, 'transfer')
    try {
      const Mana = defineComponent({ mp: f32 }, { mp: 7 })
      const world = new World(2)
      const first = world.spawn([Mana, { mp: 1 }])
      const ids = Array.from({ length: 100 }, () => world.spawn([Mana]))
      expect([Mana.mp[first], Mana.mp[ids[99]]]).toEqual([1, 7])
    } finally {
      Object.defineProperty(ArrayBuffer.prototype, 'transfer', transfer)
    }
  })

  it('handles capacity 0, ignores components added to a despawned id, and rejects an empty query', () => {
    const Hp = defineComponent({ v: u8 })
    const world = new World(0)
    const e = world.spawn([Hp, { v: 3 }])
    expect(Hp.v[e]).toBe(3)
    const alive = world.query(Hp)
    world.despawn(e)
    world.add(e, Hp)
    expect([alive.entities.length, world.has(e, Hp)]).toEqual([0, false])
    expect(() => world.query()).toThrow('at least one component')
  })

  const Pos = defineComponent({ x: f32, y: f32 })
  const Vel = defineComponent({ x: f32 })
  const Tag = defineComponent({ on: u8 })

  it('keeps queries in sync with spawn, add, remove and despawn', () => {
    const world = new World(2)
    const moving = world.query(Pos, Vel)
    const a = world.spawn([Pos, { x: 1, y: 2 }], [Vel])
    const b = world.spawn([Pos])
    expect(moving.entities).toEqual([a])
    expect([Pos.x[a], Pos.y[a], Vel.x[a]]).toEqual([1, 2, 0])

    world.add(b, Vel, { x: 5 })
    expect(moving.entities).toEqual([a, b])
    world.remove(a, Vel)
    expect(moving.entities).toEqual([b])
    world.despawn(b)
    expect(moving.entities).toEqual([])
    expect(world.count).toBe(1)
  })

  it('grows storage without losing data and fills late queries', () => {
    const world = new World(2)
    const ids = [1, 2, 3, 4, 5].map((x) => world.spawn([Pos, { x }], [Tag]))
    expect(Pos.x.length).toBeGreaterThanOrEqual(5)
    expect(ids.map((e) => Pos.x[e])).toEqual([1, 2, 3, 4, 5])
    expect(world.query(Tag, Pos).entities).toHaveLength(5)
    expect(world.query(Pos, Tag)).toBe(world.query(Tag, Pos))
  })

  it('gives a new World fresh component storage', () => {
    const old = new World()
    old.spawn([Pos, { x: 7 }])
    const world = new World()
    const q = world.query(Pos)
    const e = world.spawn([Pos])
    expect(q.entities).toEqual([e])
    expect(Pos.x[e]).toBe(0)
  })

  it('recycles despawned ids with zeroed data', () => {
    const world = new World()
    const e = world.spawn([Pos, { x: 9 }])
    world.despawn(e)
    const f = world.spawn([Pos])
    expect(f).toBe(e)
    expect(Pos.x[f]).toBe(0)
  })
})

describe('createGame', () => {
  it('runs fixed then physics on every tick, and reports how far the frame is into the next tick', async () => {
    const log: string[] = []
    const game = await createGame({ canvas: {} as HTMLCanvasElement, fixedDt: 0.1 })
    game.system(() => void log.push('physics'), 'physics')
    game.system(() => void log.push('fixed'), 'fixed')
    game.system(() => void log.push('update'))
    game.step(0.25)
    expect(log).toEqual(['fixed', 'physics', 'fixed', 'physics', 'update'])
    expect(game.fixedAlpha).toBeCloseTo(0.5)
  })

  it('runs plugins, resources and systems in update → render order', async () => {
    const Log = token<string[]>('Log')
    const game = await createGame({
      canvas: {} as HTMLCanvasElement,
      plugins: [(g) => g.set(Log, [])],
    })
    const log = game.get(Log)
    game.system(() => log.push('render'), 'render')
    game.system((dt) => log.push(`update ${dt}`))
    game.step(0.016)
    expect(log).toEqual(['update 0.016', 'render'])
    expect(() => game.get(token('Missing'))).toThrow('Missing')
  })

  it('runs fixed systems at a constant rate and carries the remainder', async () => {
    const game = await createGame({ canvas: {} as HTMLCanvasElement, fixedDt: 0.25 })
    let steps = 0
    game.system(() => steps++, 'fixed')
    game.step(0.625)
    expect(steps).toBe(2)
    game.step(0.125)
    expect(steps).toBe(3)
  })

  it('switches scenes: drops scene systems and entities, runs cleanup, keeps plugin systems', async () => {
    const Tag = defineComponent({ v: u8 })
    const log: string[] = []
    const game = await createGame({ canvas: {} as HTMLCanvasElement, plugins: [(g) => void g.system(() => log.push('plugin'))] })
    const tagged = game.world.query(Tag)

    await game.scene((g) => {
      g.world.spawn([Tag])
      g.world.spawn([Tag])
      g.system(() => log.push('a'))
      return () => log.push('cleanup a')
    })
    game.step(0)
    expect(log).toEqual(['plugin', 'a'])
    expect(tagged.entities.length).toBe(2)

    log.length = 0
    await game.scene(async (g) => {
      await Promise.resolve()
      g.system(() => log.push('b'))
    })
    expect(tagged.entities.length).toBe(0)
    game.step(0)
    expect(log).toEqual(['cleanup a', 'plugin', 'b'])
  })

  it('restarts the current scene from scratch, and does nothing before the first one', async () => {
    const game = await createGame({ canvas: {} as HTMLCanvasElement })
    await game.restart()
    let runs = 0
    let cleanups = 0
    await game.scene((g) => {
      runs++
      g.world.spawn()
      return () => cleanups++
    })
    await game.restart()
    expect([runs, cleanups, game.world.count]).toEqual([2, 1, 1])
  })
})

describe('size', () => {
  // A canvas the page shows at 1000 x 500 CSS pixels on a 2x screen.
  const page = () => {
    let observe!: ResizeObserverCallback
    globalThis.devicePixelRatio = 2
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        observe = cb
      }
      observe() {}
    } as never
    const canvas = { width: 300, height: 150, style: {}, getBoundingClientRect: () => ({ left: 10, top: 20, width: 1000, height: 500 }) }
    const resize = (w: number, h: number) =>
      observe([{ contentBoxSize: [{ inlineSize: w, blockSize: h }], devicePixelContentBoxSize: [{ inlineSize: w * 2, blockSize: h * 2 }] }] as never, null as never)
    return { canvas: canvas as unknown as HTMLCanvasElement, resize }
  }

  it("'auto' measures the game in CSS pixels and renders at device pixels, following resizes", async () => {
    const { canvas, resize } = page()
    const game = await createGame({ canvas, size: 'auto' })
    expect([game.width, game.height, canvas.width, canvas.height, game.viewport.scale]).toEqual([1000, 500, 2000, 1000, 2])
    expect(game.toScreen(510, 270)).toEqual({ x: 500, y: 250 })
    resize(800, 600)
    game.step(0)
    expect([game.width, game.height, canvas.width, canvas.height]).toEqual([800, 600, 1600, 1200])
  })

  it('follows a devicePixelRatio change even where the observer has no device pixels (Safari)', async () => {
    const { canvas } = page()
    const game = await createGame({ canvas, size: 'auto' })
    globalThis.devicePixelRatio = 3 // the window moved to another screen; no resize event comes
    game.step(0)
    expect([canvas.width, canvas.height, game.viewport.scale]).toEqual([3000, 1500, 3])
  })

  it('a fixed size is scaled to fit and centered', async () => {
    const { canvas } = page()
    const game = await createGame({ canvas, size: { width: 320, height: 180 } })
    const scale = 1000 / 180
    expect([game.width, game.height, canvas.width]).toEqual([320, 180, 2000])
    expect(game.viewport).toEqual({ x: Math.round((2000 - 320 * scale) / 2), y: 0, scale })
    const p = game.toScreen(10 + 500, 20 + 250) // the middle of the canvas
    expect([p.x, p.y].map((v) => +v.toFixed(1))).toEqual([160, 90])
  })

  it('without a size, the canvas attributes are the game size', async () => {
    const game = await createGame({ canvas: { width: 640, height: 360 } as HTMLCanvasElement })
    expect([game.width, game.height, game.viewport.scale]).toEqual([640, 360, 1])
  })
})

it('a hidden tab resumes from where it left instead of jumping ahead', async () => {
  const frames: FrameRequestCallback[] = []
  const page = Object.assign(new EventTarget(), { hidden: false })
  Object.assign(globalThis, { document: page, requestAnimationFrame: (f: FrameRequestCallback) => frames.push(f), cancelAnimationFrame() {} })
  const game = await createGame({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  const steps: number[] = []
  game.system((dt) => void steps.push(+dt.toFixed(3)))
  game.start()
  const frame = (t: number) => frames.shift()!(t)
  frame(1000)
  frame(1016)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange')) // no frames while hidden
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  frame(60_000)
  frame(60_016)
  game.stop()
  Reflect.deleteProperty(globalThis, 'document')
  expect(steps).toEqual([0, 0.016, 0, 0.016])
})

it('rejects a fixed step or a frame delta that would hang the loop', async () => {
  await expect(createGame({ canvas: {} as HTMLCanvasElement, fixedDt: 0 })).rejects.toThrow('fixedDt')
  const game = await createGame({ canvas: {} as HTMLCanvasElement })
  expect(() => game.step(Infinity)).toThrow('dt')
  expect(() => game.step(-1)).toThrow('dt')
  expect(() => game.step(NaN)).toThrow('dt')
})

it('scene switches run in order: a slow scene never registers into the next one', async () => {
  const game = await createGame({ canvas: {} as HTMLCanvasElement })
  const log: string[] = []
  let loadA!: () => void
  const a = game.scene(async (g) => {
    await new Promise<void>((r) => (loadA = r))
    g.system(() => void log.push('a'))
    return () => log.push('cleanup a')
  })
  const b = game.scene((g) => void g.system(() => void log.push('b')))
  await Promise.resolve()
  loadA()
  await Promise.all([a, b])
  game.step(0)
  expect(log).toEqual(['cleanup a', 'b'])
})

it('a failed scene leaves the next switch working, and a switch from a system waits for the frame to end', async () => {
  const game = await createGame({ canvas: {} as HTMLCanvasElement })
  const log: string[] = []
  await expect(game.scene(() => { game.system(() => void log.push('broken')); throw new Error('no map') })).rejects.toThrow('no map')
  const menu = (g: typeof game) => void g.system(() => void log.push('menu'))
  await game.scene((g) => {
    g.system(() => {
      log.push('level')
      void g.scene(menu)
    })
    g.system(() => void log.push('level, after the switch was asked'))
  })
  game.step(0)
  await new Promise((r) => setTimeout(r))
  game.step(0)
  expect(log).toEqual(['level', 'level, after the switch was asked', 'menu'])
})

it('start keeps a single loop, and stop works from inside a system', async () => {
  const frames: FrameRequestCallback[] = []
  Object.assign(globalThis, { requestAnimationFrame: (f: FrameRequestCallback) => frames.push(f), cancelAnimationFrame: () => frames.shift() })
  const game = await createGame({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  let steps = 0
  let stopAt = Infinity
  game.system(() => void (++steps === stopAt && game.stop()))
  game.start()
  game.start()
  expect(frames.length).toBe(1)
  frames.shift()!(0)
  frames.shift()!(16)
  stopAt = 3
  frames.shift()!(32) // stops in its own frame: nothing more is scheduled
  expect([steps, frames.length]).toEqual([3, 0])
  stopAt = 4
  game.start()
  game.system(() => void (steps === 4 && game.start())) // stop and start again inside one frame
  frames.shift()!(48)
  expect(frames.length).toBe(1)
  game.stop()
})

it('destroy stops the game and lets plugins release what they set up, last plugin first', async () => {
  const log: string[] = []
  const plugin = (name: string) => () => () => void log.push(`release ${name}`)
  const game = await createGame({ canvas: {} as HTMLCanvasElement, plugins: [plugin('renderer')] })
  await game.use(plugin('input')) // added later, released all the same
  await game.scene((g) => {
    g.world.spawn()
    g.system(() => void log.push('system'))
    return () => log.push('scene cleanup')
  })
  game.destroy()
  game.step(0)
  expect(log).toEqual(['scene cleanup', 'release input', 'release renderer'])
  expect(game.world.count).toBe(0)
})

it('withProgress resolves like Promise.all and reports each finished task', async () => {
  const seen: string[] = []
  let finish!: (v: string) => void
  const slow = new Promise<string>((r) => (finish = r))
  const done = withProgress([slow, Promise.resolve(2), 3] as const, (n, total) => seen.push(`${n}/${total}`))
  await Promise.resolve()
  finish('a')
  const result: readonly [string, number, number] = await done
  expect(result).toEqual(['a', 2, 3])
  expect(seen).toEqual(['0/3', '1/3', '2/3', '3/3'])
})
