import { expect, it } from 'vitest'
import { Anchor, Interpolate, NineSlice, Position, Sprite, Tiling } from './components'
import { createGame } from './core'
import { Camera } from './camera'
import { Circle } from './components'
import { createRenderer, entityAt, FLOATS_PER_PARTICLE, Renderer, type Backend, type SpriteData } from './render'

// The render core is GPU-free: a fake backend records what it is asked to draw.
class FakeImage {
  width = 32
  height = 16
  src = ''
  decode = () => Promise.resolve()
}
globalThis.Image = FakeImage as never

const setup = async () => {
  const sprites: number[] = []
  const writes: [first: number, count: number][] = []
  const particleDraws: number[] = []
  let data: SpriteData
  const uploads: SpriteData[] = []
  const backend: Backend = {
    name: 'webgl2',
    createTexture: () => ({}),
    begin() {},
    end() {},
    frames() {},
    layer() {},
    sprites: (d) => void uploads.push((data = d)),
    // Records the x each sprite is drawn at, the way the shaders compute it from the uploaded component arrays.
    draw: (ids, count) => {
      const [x, , , , , , , ix] = data.floats as Float32Array[]
      const [, , , ready, interpolated] = data.bytes as Uint8Array[]
      for (const e of ids.subarray(0, count)) {
        expect(e).toBeLessThan(data.count)
        sprites.push(data.blend >= 0 && ready[e] && interpolated[e] ? ix[e] + (x[e] - ix[e]) * data.blend : x[e])
      }
    },
    createParticles: () => ({}),
    writeParticles: (_pool, first, data) => void writes.push([first, data.length / FLOATS_PER_PARTICLE]),
    drawParticles: (_pool, count) => void particleDraws.push(count),
  }
  const game = await createGame({ canvas: { width: 100, height: 100 } as HTMLCanvasElement, fixedDt: 0.1, plugins: [(g) => void createRenderer(g, backend)] })
  const texture = await game.get(Renderer).loadTexture('a.png', { frameWidth: 16, frameHeight: 16 })
  return { game, texture, sprites, writes, particleDraws, uploads }
}

it('draws Interpolate entities between their last two fixed ticks', async () => {
  const { game, texture, sprites } = await setup()
  const e = game.world.spawn([Position], [Sprite, { w: 1, h: 1, texture }], [Interpolate])
  game.system(() => void (Position.x[e] += 10), 'fixed')
  game.step(0.1) // one tick: 0 → 10, frame lands right on the tick, so it draws the previous tick's 0
  game.step(0.05) // half way to the next tick
  expect(sprites).toEqual([0, 5])
})

it('writes bursts into a ring buffer and skips a pool once its particles have died', async () => {
  const { game, texture, writes, particleDraws } = await setup()
  const renderer = game.get(Renderer)
  renderer.burst({ x: 0, y: 0, texture, count: 8000, life: 1 })
  renderer.burst({ x: 0, y: 0, texture, count: 500, life: 1 }) // past the 8192-slot ring: wraps to the start
  expect(writes).toEqual([[0, 8000], [8000, 192], [0, 308]])
  game.step(0.5)
  expect(particleDraws).toEqual([8192])
  game.step(0.6) // every particle lived at most 1 s
  expect(particleDraws).toEqual([8192])
})

it('draws y-sorted layers by bottom edge, negatives included, keeping ties in last frame order', async () => {
  const { game, texture, sprites } = await setup()
  const renderer = game.get(Renderer)
  renderer.ySort.add(0)
  // x tells them apart; bottoms are y + 5.
  const at = (x: number, y: number) => game.world.spawn([Position, { x, y }], [Sprite, { w: 10, h: 10, texture }])
  at(1, 300)
  at(2, -40)
  at(3, 7000)
  at(4, -40) // ties with 2
  at(5, 0.5)
  game.step(0)
  expect(sprites).toEqual([2, 4, 5, 1, 3])
  sprites.length = 0
  game.step(0)
  expect(sprites).toEqual([2, 4, 5, 1, 3])
})

it('sorts thousands of sprites spread over a wide range (several radix passes)', async () => {
  const { game, texture, sprites } = await setup()
  game.get(Renderer).ySort.add(0)
  const ys = new Map<number, number>()
  for (let i = 0; i < 5000; i++) {
    const y = (Math.random() - 0.5) * 200_000
    ys.set(i, y)
    game.world.spawn([Position, { x: i, y }], [Sprite, { w: 1, h: 1, texture }])
  }
  game.step(0)
  const drawn = sprites.map((x) => ys.get(x)!)
  expect(drawn.length).toBe(5000)
  expect(drawn.every((y, i) => i === 0 || drawn[i - 1] <= y + 1 / 16)).toBe(true)
})

it('draws sprites without a texture as solid rectangles (texture 0 is a white pixel)', async () => {
  const { game, texture, sprites } = await setup()
  expect(texture).toBeGreaterThan(0)
  game.world.spawn([Position, { x: 7 }], [Sprite, { w: 10, h: 10, tint: 0xff0000 }])
  game.step(0.1)
  expect(sprites).toEqual([7])
})

it('reuses batches while nothing changes, and rebuilds them when a z, texture or sprite set changes', async () => {
  const { game, texture, sprites } = await setup()
  const a = game.world.spawn([Position, { x: 1 }], [Sprite, { w: 1, h: 1, texture }])
  const b = game.world.spawn([Position, { x: 2 }], [Sprite, { w: 1, h: 1, texture }])
  const frame = () => {
    sprites.length = 0
    game.step(0)
    return [...sprites]
  }
  expect(frame()).toEqual([1, 2])
  Position.x[a] = 5 // moving does not touch the batches
  expect(frame()).toEqual([5, 2])
  Position.z[a] = 1 // a moves to a layer on top
  expect(frame()).toEqual([2, 5])
  Sprite.texture[b] = 0 // b changes texture: same layer, lower texture id, still drawn
  Position.z[a] = 0
  expect(frame()).toEqual([2, 5])
  game.world.despawn(b)
  expect(frame()).toEqual([5])
  game.world.spawn([Position, { x: 9 }], [Sprite, { w: 1, h: 1, texture }])
  expect(frame()).toEqual([5, 9])
})

it('uploads Tiling and NineSlice fields only while some entity has them, and their presence always', async () => {
  const { game, texture, uploads } = await setup()
  const e = game.world.spawn([Position], [Sprite, { w: 64, h: 64, texture }])
  game.step(0)
  let last = uploads.at(-1)!
  expect(last.floats.slice(10).every((a) => a === null)).toBe(true)
  expect(last.bytes[5]).not.toBeNull() // presence is always fresh, so a stale layer is never read
  expect(last.bytes[6]).not.toBeNull()
  game.world.add(e, Tiling, { w: 16, h: 16 })
  game.step(0)
  last = uploads.at(-1)!
  expect(last.floats.slice(10, 14)).toEqual([Tiling.w, Tiling.h, Tiling.x, Tiling.y])
  expect(last.floats.slice(14).every((a) => a === null)).toBe(true)
  expect(last.bytes[5]![e]).toBe(1)
  game.world.add(e, NineSlice, { left: 4 })
  game.step(0)
  expect(uploads.at(-1)!.floats.slice(14, 19)).toEqual([NineSlice.left, NineSlice.right, NineSlice.top, NineSlice.bottom, NineSlice.scale])
  expect(uploads.at(-1)!.floats.slice(19)).toEqual([null, null]) // no Anchor yet
  game.world.add(e, Anchor, { y: 1 })
  game.step(0)
  last = uploads.at(-1)!
  expect(last.floats.slice(19)).toEqual([Anchor.x, Anchor.y])
  expect(last.bytes[7]![e]).toBe(1)
  expect(last.bytes[8]![e]).toBe(0) // not a Circle
})

it('uploads every texture again to a new backend when the GPU context comes back', async () => {
  const drawn: unknown[] = []
  const pools: unknown[] = []
  const backend = (name: string): Backend => ({
    name: 'webgl2',
    createTexture: () => name,
    begin() {},
    end() {},
    frames() {},
    layer() {},
    sprites() {},
    draw: (_ids, _count, texture) => void drawn.push(texture.handle),
    createParticles: () => name,
    writeParticles() {},
    drawParticles: (pool) => void pools.push(pool),
  })
  let restore!: (next: Backend) => void
  const plugin = (g: Parameters<typeof createRenderer>[0]) => void ({ restore } = createRenderer(g, backend('old')))
  const game = await createGame({ canvas: { width: 100, height: 100 } as HTMLCanvasElement, plugins: [plugin] })
  const renderer = game.get(Renderer)
  const texture = await renderer.loadTexture('a.png')
  game.world.spawn([Position], [Sprite, { w: 1, h: 1, texture }])
  renderer.burst({ x: 0, y: 0, texture })
  game.step(0)
  restore(backend('new'))
  renderer.burst({ x: 0, y: 0, texture })
  game.step(0)
  expect(drawn).toEqual(['old', 'new'])
  expect(pools).toEqual(['old', 'new'])
})

it('a texture whose upload failed does not shift texture ids when the context comes back', async () => {
  const uploads: string[] = []
  const backend = (name: string): Backend => ({
    name: 'webgl2',
    createTexture: (img) => {
      const src = (img as { src?: string }).src ?? 'white pixel'
      if (src.endsWith('cors.png')) throw new Error('SecurityError: cross-origin image')
      uploads.push(`${name} ${src}`)
      return name
    },
    begin() {},
    end() {},
    frames() {},
    layer() {},
    sprites() {},
    draw() {},
    createParticles: () => name,
    writeParticles() {},
    drawParticles() {},
  })
  let restore!: (next: Backend) => void
  const plugin = (g: Parameters<typeof createRenderer>[0]) => void ({ restore } = createRenderer(g, backend('old')))
  const game = await createGame({ canvas: { width: 100, height: 100 } as HTMLCanvasElement, plugins: [plugin] })
  const renderer = game.get(Renderer)
  await expect(renderer.loadTexture('cors.png')).rejects.toThrow('cross-origin')
  const b = await renderer.loadTexture('b.png')
  uploads.length = 0
  restore(backend('new'))
  expect(uploads.at(-1)).toBe('new b.png') // the last source re-uploaded is b's, at b's id
  expect(uploads.length).toBe(b + 1)
})

it('textureSize gives the image and frame size of a texture', async () => {
  const { game, texture } = await setup() // a 32 x 16 image with 16 x 16 frames
  expect(game.get(Renderer).textureSize(texture)).toEqual({ width: 32, height: 16, frameWidth: 16, frameHeight: 16 })
  expect(() => game.get(Renderer).textureSize(999)).toThrow('not a texture')
})

it('y-sorts anchored sprites by their real bottom edge', async () => {
  const { game, texture, sprites } = await setup()
  game.get(Renderer).ySort.add(0)
  // Same bottom edge (y 100) reached two ways: centered at 95 with h 10, and anchored at its bottom at 100.
  game.world.spawn([Position, { x: 1, y: 100 }], [Sprite, { w: 10, h: 10, texture }], [Anchor, { y: 1 }])
  game.world.spawn([Position, { x: 2, y: 96 }], [Sprite, { w: 10, h: 10, texture }]) // bottom 101: in front
  game.step(0)
  expect(sprites).toEqual([1, 2])
})

it('entityAt finds sprites through the camera, by anchored box or circle', async () => {
  const { game, texture } = await setup()
  const camera = game.get(Camera)
  const box = game.world.spawn([Position, { x: 50, y: 50 }], [Sprite, { w: 20, h: 20, texture }], [Anchor, { x: 0, y: 0 }]) // covers 50..70
  const disc = game.world.spawn([Position, { x: 20, y: 20, z: 1 }], [Sprite, { w: 20, h: 20, texture }], [Circle])
  expect(entityAt(game, 65, 65)).toBe(box)
  expect(entityAt(game, 45, 45)).toBe(-1)
  expect(entityAt(game, 20, 20)).toBe(disc)
  expect(entityAt(game, 11, 11)).toBe(-1) // inside the box, outside the circle
  camera.x += 30 // the view moves right: screen point 35 is world 65
  expect(entityAt(game, 35, 65)).toBe(box)
})

it('entityAt returns the sprite drawn on top: texture order, y-sort, clip and interpolation', async () => {
  const { game, texture } = await setup()
  const renderer = game.get(Renderer)
  const other = await renderer.loadTexture('other.png') // a later texture id, drawn after the first one on the same z
  const high = game.world.spawn([Position, { x: 10, y: 10 }], [Sprite, { w: 10, h: 10, texture: other }])
  game.world.spawn([Position, { x: 10, y: 10 }], [Sprite, { w: 10, h: 10, texture }]) // spawned later, drawn below
  expect(entityAt(game, 10, 10)).toBe(high)
  renderer.ySort.add(2)
  const front = game.world.spawn([Position, { x: 40, y: 44, z: 2 }], [Sprite, { w: 10, h: 10, texture }]) // bottom 49: in front
  game.world.spawn([Position, { x: 40, y: 40, z: 2 }], [Sprite, { w: 10, h: 10, texture: other }]) // bottom 45
  expect(entityAt(game, 40, 42)).toBe(front)
  renderer.clip.set(2, { x: 0, y: 0, w: 38, h: 100 })
  expect(entityAt(game, 40, 42)).toBe(-1) // the layer is cut off at x 38
  const moving = game.world.spawn([Position, { x: 80, y: 80, z: 3 }], [Sprite, { w: 4, h: 4, texture }], [Interpolate, { x: 70, y: 80, ready: 1 }])
  ;(game as { fixedAlpha: number }).fixedAlpha = 0 // drawn at its previous tick's spot
  expect([entityAt(game, 70, 80), entityAt(game, 80, 80)]).toEqual([moving, -1])
})

it('camera.follow ignores an entity despawned before the next frame, even if its id comes back', async () => {
  const { game, texture } = await setup()
  const camera = game.get(Camera)
  const old = game.world.spawn([Position, { x: 300, y: 50 }], [Sprite, { w: 1, h: 1, texture }])
  camera.follow(old)
  game.world.despawn(old)
  const reused = game.world.spawn([Position, { x: 900, y: 50 }], [Sprite, { w: 1, h: 1, texture }])
  expect(reused).toBe(old)
  game.step(1 / 60)
  expect(camera.x).toBe(50) // it did not jump to the new entity
})

it('camera follows, stays in bounds and shakes', async () => {
  const { game, texture } = await setup()
  const camera = game.get(Camera) // 100 x 100 view, centered at (50, 50)
  const hero = game.world.spawn([Position, { x: 300, y: 50 }], [Sprite, { w: 1, h: 1, texture }])
  camera.follow(hero)
  game.step(1 / 60)
  expect(camera.x).toBe(300)
  camera.follow(hero, { lerp: 0.5 })
  Position.x[hero] = 400
  game.step(1 / 60)
  expect(camera.x).toBeCloseTo(350)
  camera.follow(hero, { deadzone: { width: 40, height: 40 } })
  Position.x[hero] = 360 // within 20 px of the center (350): the camera stays
  game.step(1 / 60)
  expect(camera.x).toBeCloseTo(350)
  Position.x[hero] = 400
  game.step(1 / 60)
  expect(camera.x).toBeCloseTo(380) // just enough to put the hero on the deadzone's edge
  camera.bounds = { x: 0, y: 0, width: 360, height: 100 }
  game.step(1 / 60)
  expect(camera.x).toBe(310) // the view's right edge stops at 360
  game.world.despawn(hero)
  camera.bounds = null
  camera.x = 0
  game.step(1 / 60)
  expect(camera.x).toBe(0) // the target is gone, so following stopped
  camera.shake(10, 1)
  const view = new Float32Array(16)
  const still = camera.viewProj(new Float32Array(16)).slice()
  game.step(0.5)
  expect([...camera.viewProj(view)]).not.toEqual([...still])
  game.step(0.6) // the shake has faded out
  expect([...camera.viewProj(view)]).toEqual([...still])
})
