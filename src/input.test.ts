import { expect, it, vi } from 'vitest'
import { createGame } from './core'
import { Input, input } from './input'

// A fake page: the window, the document and the canvas are event targets.
const fakePage = () => {
  const win = new EventTarget()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const pads: (Gamepad | null)[] = []
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win))
  vi.stubGlobal('document', doc)
  vi.stubGlobal('navigator', { getGamepads: () => pads })
  const captured: number[] = []
  const canvas = Object.assign(new EventTarget(), {
    width: 100,
    height: 100,
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    setPointerCapture: (id: number) => captured.push(id),
  }) as unknown as HTMLCanvasElement
  const key = (type: string, code: string) => win.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }))
  const pointer = (target: EventTarget, type: string, id: number) => target.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: 5, clientY: 5 }))
  const pad = (...pressed: number[]) => ({ buttons: [0, 1, 2].map((i) => ({ pressed: pressed.includes(i) })) }) as unknown as Gamepad
  return { win, canvas, captured, key, pointer, pads, pad }
}

it('forgets one-shot presses when the page loses focus', async () => {
  const page = fakePage()
  const game = await createGame({ canvas: page.canvas, plugins: [input()] })
  const state = game.get(Input)
  page.key('keydown', 'Space')
  page.win.dispatchEvent(new Event('blur'))
  expect([state.keys.size, state.pressed.size]).toEqual([0, 0])
})

it('stops listening when the game is destroyed', async () => {
  const page = fakePage()
  const game = await createGame({ canvas: page.canvas, plugins: [input()] })
  game.destroy()
  page.key('keydown', 'Space')
  expect(game.get(Input).keys.size).toBe(0)
})

it('captures the pointer for drags and releases it when capture is lost', async () => {
  const page = fakePage()
  const game = await createGame({ canvas: page.canvas, plugins: [input()] })
  const state = game.get(Input)
  page.pointer(page.canvas, 'pointerdown', 7)
  expect([page.captured, state.pointer.down]).toEqual([[7], true])
  page.pointer(page.canvas, 'lostpointercapture', 7)
  expect([state.pointers.size, state.pointer.down]).toEqual([0, false])
})

it('reports a gamepad press even while another pad holds the same button', async () => {
  const page = fakePage()
  const game = await createGame({ canvas: page.canvas, plugins: [input()] })
  const state = game.get(Input)
  const seen: boolean[] = []
  game.system(() => void seen.push(state.pressed.has('Button0')))
  page.pads.push(page.pad(0), page.pad())
  game.step(0)
  page.pads[1] = page.pad(0) // pad 1 presses A while pad 0 still holds it
  game.step(0)
  game.step(0)
  expect(seen).toEqual([true, true, false])
})
