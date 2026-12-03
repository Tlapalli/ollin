import { token, type Plugin } from './core'

/** A position in screen pixels (see `GameOptions.size`). */
export interface Point {
  x: number
  y: number
}

/** Keyboard, pointer, touch and gamepad state: `game.get(Input)` after adding the `input()` plugin. */
export interface Input {
  /** Pressed keys by `KeyboardEvent.code` ('KeyA', 'Space', 'ArrowLeft'...). */
  keys: Set<string>
  /**
   * What went down this frame only: key codes, `'Pointer'` for a click or tap, and `'Button0'`–`'Button16'` for gamepad
   * buttons (any pad). For one-shot actions (jump, start, menu) without tracking the previous state yourself.
   * Read it in `update` systems; it is cleared at the end of every frame.
   */
  pressed: Set<string>
  /** The last pointer (mouse, pen or finger) that moved, in screen pixels. `down` while any pointer is pressed. */
  pointer: Point & { down: boolean }
  /** Every pressed pointer by `pointerId`, in screen pixels: one entry per finger for multi-touch controls. */
  pointers: Map<number, Point>
  /**
   * Connected gamepads (Gamepad API), refreshed each frame. With the standard mapping, `buttons[0]` is the bottom face
   * button (A / cross), `buttons[9]` start, `buttons[12..15]` the d-pad (up, down, left, right) and `axes[0]`/`axes[1]`
   * the left stick. Refreshed at the start of `update`.
   */
  gamepads: (Gamepad | null)[]
}

/** Resource key for the `Input` registered by `input()`. */
export const Input = token<Input>('Input')

/** Plugin that tracks keyboard, pointer, touch and gamepad input and registers the `Input` resource. */
export const input = (): Plugin => (game) => {
  const state: Input = { keys: new Set(), pressed: new Set(), pointer: { x: 0, y: 0, down: false }, pointers: new Map(), gamepads: [] }
  const { canvas } = game
  // Every listener goes away with the game (game.destroy()).
  const off = new AbortController()
  const { signal } = off
  // Fingers on the canvas control the game instead of scrolling or zooming the page.
  canvas.style.touchAction = 'none'

  addEventListener('keydown', (e) => {
    state.keys.add(e.code)
    if (!e.repeat) state.pressed.add(e.code)
  }, { signal })
  addEventListener('keyup', (e) => state.keys.delete(e.code), { signal })
  // Keys and pointers released while the page is away (another window, another app on a phone) never send their up
  // events, so forget everything held when it leaves.
  const forget = () => {
    state.keys.clear()
    state.pressed.clear() // a key that went down just before leaving must not fire on the first frame back
    state.pointers.clear()
    state.pointer.down = false
  }
  addEventListener('blur', forget, { signal })
  document.addEventListener('visibilitychange', () => document.hidden && forget(), { signal })

  const toCanvas = (e: PointerEvent) => {
    const p = game.toScreen(e.clientX, e.clientY)
    state.pointer.x = p.x
    state.pointer.y = p.y
    return p
  }
  const release = (e: PointerEvent) => {
    state.pointers.delete(e.pointerId)
    state.pointer.down = state.pointers.size > 0
  }
  canvas.addEventListener('pointermove', (e) => {
    const p = toCanvas(e)
    if (state.pointers.has(e.pointerId)) state.pointers.set(e.pointerId, p)
  }, { signal })
  canvas.addEventListener('pointerdown', (e) => {
    // Capture keeps a drag's moves and its release coming to the canvas after the pointer leaves it.
    canvas.setPointerCapture?.(e.pointerId)
    state.pointers.set(e.pointerId, toCanvas(e))
    state.pointer.down = true
    state.pressed.add('Pointer')
  }, { signal })
  addEventListener('pointerup', release, { signal })
  addEventListener('pointercancel', release, { signal })
  canvas.addEventListener('lostpointercapture', release, { signal })

  // Plugin systems run before the game's, so the pads are fresh for every update system.
  // Held buttons per pad ('pad:button'), so a press on one pad shows even while another pad holds the same button.
  let held = new Set<string>()
  game.system(() => {
    state.gamepads = navigator.getGamepads?.() ?? []
    const now = new Set<string>()
    state.gamepads.forEach((pad, p) =>
      pad?.buttons.forEach((b, i) => {
        if (!b.pressed) return
        now.add(`${p}:${i}`)
        if (!held.has(`${p}:${i}`)) state.pressed.add(`Button${i}`)
      }),
    )
    held = now
  })
  game.system(() => state.pressed.clear(), 'render')
  game.set(Input, state)
  return () => off.abort()
}