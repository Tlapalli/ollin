import { audio, createGame, devtools, input, webgl2 } from '../../src'
import { menu } from './scenes'

// Ocelotl: an isometric wave survival game. Arrows / WASD / a gamepad stick to move, Space / J / gamepad A to throw
// obsidian darts (they aim at the nearest foe), or hold a finger (or the mouse) to walk there and throw.
const canvas = document.querySelector('canvas')!

const game = await createGame({
  canvas,
  size: 'auto',
  plugins: [webgl2({ background: 0x0d1412 }), input(), audio(), devtools({ open: false })],
})

await game.scene(menu)
import.meta.hot?.accept('./scenes', (m) => m && game.scene(m.menu))

game.start()