import { expect, it, vi } from 'vitest'
import { Audio, audio } from './audio'
import { createGame } from './core'

// Fakes for the parts of Web Audio and the page that the plugin touches.
const node = () => ({ gain: { value: 1 }, connect: (n: unknown) => n, disconnect: vi.fn() })
class FakeContext {
  state = 'running'
  destination = node()
  createGain = node
  createMediaElementSource = vi.fn(node)
  suspend = async () => void (this.state = 'suspended')
  resume = async () => void (this.state = 'running')
  close = vi.fn(async () => void (this.state = 'closed'))
}
const fakePage = (state = 'running') => {
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: () =>
      Object.assign(new EventTarget(), {
        paused: true,
        src: '',
        play() {
          this.paused = false
          return Promise.resolve()
        },
        pause() {
          this.paused = true
        },
        removeAttribute(this: { src: string }) {
          this.src = ''
        },
        load() {},
      }),
  })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('AudioContext', class extends FakeContext {
    state = state
  })
  const visibility = (hidden: boolean) => {
    doc.hidden = hidden
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  return { visibility }
}
const settle = () => new Promise((r) => setTimeout(r))

it('music started while the page is hidden plays when it comes back, even before the first gesture', async () => {
  const page = fakePage('suspended') // browsers keep audio suspended until the player taps or types
  const game = await createGame({ canvas: {} as HTMLCanvasElement, plugins: [audio()] })
  const sound = game.get(Audio)
  page.visibility(true)
  sound.playMusic('song.ogg')
  const track = (sound.context.createMediaElementSource as ReturnType<typeof vi.fn>).mock.calls[0][0] as HTMLAudioElement
  expect(track.paused).toBe(true)
  page.visibility(false)
  await settle()
  expect([track.paused, sound.context.state]).toEqual([false, 'suspended']) // the context waits for the gesture
})

it('stopping music releases its nodes and its download, once', async () => {
  fakePage()
  const game = await createGame({ canvas: {} as HTMLCanvasElement, plugins: [audio()] })
  const sound = game.get(Audio)
  const stop = sound.playMusic('song.ogg')
  const source = (sound.context.createMediaElementSource as ReturnType<typeof vi.fn>).mock.results[0].value
  stop()
  stop()
  expect(source.disconnect).toHaveBeenCalledTimes(1)
})

it('destroying the game stops the music and closes the audio context', async () => {
  fakePage()
  const game = await createGame({ canvas: {} as HTMLCanvasElement, plugins: [audio()] })
  const sound = game.get(Audio)
  sound.playMusic('song.ogg')
  const track = (sound.context.createMediaElementSource as ReturnType<typeof vi.fn>).mock.calls[0][0] as HTMLAudioElement
  await settle()
  game.destroy()
  expect([track.paused, sound.context.state]).toEqual([true, 'closed'])
})
