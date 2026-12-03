import { expect, test } from 'vitest'
import { Position, Sprite } from './components'
import { pick } from './render'
import { heaviest, systemLabel } from './devtools'
import { World } from './ecs'

test('pick finds the topmost sprite under a point, in screen space for screen layers', () => {
  const world = new World()
  const back = world.spawn([Position, { x: 100, y: 100, z: 0 }], [Sprite, { w: 40, h: 40 }])
  const front = world.spawn([Position, { x: 110, y: 100, z: 1 }], [Sprite, { w: 40, h: 40 }])
  const hud = world.spawn([Position, { x: 10, y: 10, z: 100 }], [Sprite, { w: 20, h: 20 }])
  const all = world.query(Position, Sprite).entities
  const screen = new Set([100])
  const at = (sx: number, sy: number, wx = sx, wy = sy) => pick(all, sx, sy, { x: wx, y: wy }, { screen })

  expect(at(105, 100)).toBe(front)
  expect(at(85, 100)).toBe(back)
  expect(at(300, 300)).toBe(-1)
  // The camera moved: world point differs from the canvas point, but the HUD stays where it is on screen.
  expect(at(10, 10, 500, 500)).toBe(hud)
  expect(at(500, 500, 85, 100)).toBe(back)
})

test('systemLabel names a system by the file that registered it and its name or first code', () => {
  const engine = 'http://localhost:5173/src/'
  const stack = [
    'Error',
    '    at game.system (http://localhost:5173/src/devtools.ts?t=1:40:20)',
    '    at tween (http://localhost:5173/src/tween.ts:12:8)',
    '    at http://localhost:5173/examples/xolo/scenes.ts?t=2:88:5',
  ].join('\n')
  const source = '(dt) => {\n    for (const e of falling.entities) Position.y[e] += 1\n  }'
  expect(systemLabel('', source, stack, engine)).toBe('scenes.ts: for (const e of falling.entities) Position.y[e]…')
  expect(systemLabel('falling', source, stack, engine)).toBe('scenes.ts: falling')
  expect(systemLabel('', '() => {}', 'Error', engine)).toBe('system')
  // Firefox frames: name@url:line:col
  expect(systemLabel('move', '', 'game.system@http://localhost:5173/src/core.ts:1:1\nplay@http://localhost:5173/game.ts:7:3', engine)).toBe('game.ts: move')
})

test('heaviest lists the costliest systems per frame and the rest of the frame', () => {
  const costs = new Map([['a', 4], ['b', 10], ['c', 1]])
  const out = heaviest(costs, 20, 2)
  expect(out.split('\n').slice(1, 4).map((l) => l.trim())).toEqual(['5.00 ms  b', '2.00 ms  a', '0.50 ms  c'])
  expect(out).toContain('2.50 ms  rest of the frame')
  expect(heaviest(new Map(), 20, 2)).toBe('')
})