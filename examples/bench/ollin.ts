import { createGame, defineComponent, f32, Position, Renderer, Sprite, webgl2, webgpu } from '../../src'
import { COUNT, GRAVITY, HEIGHT, measure, SIZE, SPEED, WIDTH } from './bench'
import glyph from './glyph.png'

const canvas = document.querySelector('canvas')!
canvas.width = WIDTH
canvas.height = HEIGHT

// ?webgpu measures the WebGPU backend instead of WebGL2.
const backend = new URLSearchParams(location.search).has('webgpu') ? webgpu : webgl2
const params = new URLSearchParams(location.search)
const sparse = params.has('sparse')
const game = await createGame({ canvas, capacity: sparse ? COUNT * 4 : COUNT, plugins: [backend()] })
const { world } = game
const renderer = game.get(Renderer)
const texture = await renderer.loadTexture(glyph)
// ?ysort draws every sprite in order of y, to measure the cost of a 2.5D layer.
if (params.has('ysort')) renderer.ySort.add(0)
// Workloads the dense default misses: ?sparse spawns 3 entities without a Sprite next to each sprite (ids spread over 4x
// the range, as in games with logic-only entities); ?churn=N replaces N sprites every frame (bullets, particles as
// entities); ?textures=K spreads sprites over K textures and 4 z layers (many batches).
const churn = Number(params.get('churn') ?? 0)
const textureCount = Number(params.get('textures') ?? 1)
const textures = [texture, ...Array.from({ length: textureCount - 1 }, () => renderer.createTexture(SIZE, SIZE, (ctx) => ctx.fillRect(0, 0, SIZE, SIZE)))]
const Velocity = defineComponent({ x: f32, y: f32 })

const spawn = (n: number) =>
  world.spawn(
    [Position, { x: Math.random() * WIDTH, y: Math.random() * HEIGHT, z: textureCount > 1 ? n % 4 : 0 }],
    [Velocity, { x: (Math.random() - 0.5) * SPEED, y: (Math.random() - 0.5) * SPEED }],
    [Sprite, { w: SIZE, h: SIZE, texture: textures[n % textures.length] }],
  )
for (let n = 0; n < COUNT; n++) {
  spawn(n)
  if (sparse) for (let i = 0; i < 3; i++) world.spawn([Velocity])
}

const moving = world.query(Position, Velocity)
game.system((dt) => {
  const { x, y } = Position
  const v = Velocity
  const min = SIZE / 2
  const maxX = WIDTH - min
  const maxY = HEIGHT - min
  for (const e of moving.entities) {
    v.y[e] += GRAVITY * dt
    x[e] += v.x[e] * dt
    y[e] += v.y[e] * dt
    if (x[e] < min || x[e] > maxX) {
      v.x[e] *= -1
      x[e] = Math.min(Math.max(x[e], min), maxX)
    }
    if (y[e] > maxY) {
      v.y[e] *= -0.85
      y[e] = maxY
    }
  }
})

if (churn)
  game.system(() => {
    for (let i = 0; i < churn; i++) {
      world.despawn(moving.entities[Math.floor(Math.random() * moving.entities.length)])
      spawn(i)
    }
  })

game.start()
measure()