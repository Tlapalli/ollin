import { token, type Plugin } from './core'

/** Options for `audio.play`. */
export interface PlayOptions {
  /** Gain multiplier, 1 = as recorded. */
  volume?: number
  loop?: boolean
  /** Playback rate; also shifts pitch. */
  rate?: number
  /** Stereo position from -1 (left) to 1 (right). Default 0, the center. */
  pan?: number
  /** Plays on the music channel (`audio.musicVolume`) instead of the sound channel (`audio.soundVolume`). */
  music?: boolean
}

/** Options for `audio.playMusic`. */
export interface MusicOptions {
  /** Gain multiplier, 1 = as recorded. */
  volume?: number
  /** Default true. */
  loop?: boolean
}

/**
 * Web Audio playback: `game.get(Audio)` after adding the `audio()` plugin. Two channels, sounds and music, each with
 * its own volume under the master `volume`, so a settings menu can turn the music down and keep the effects.
 */
export interface Audio {
  context: AudioContext
  /** Master volume, 0–1. */
  volume: number
  /** Volume of the music channel, 0–1: `playMusic`, and `play` with `music: true`. */
  musicVolume: number
  /** Volume of the sound channel, 0–1: every other `play`. */
  soundVolume: number
  /** Loads and decodes one sound. Cached by URL. */
  loadSound(url: string): Promise<AudioBuffer>
  /** Loads and decodes sounds in parallel: `const s = await audio.loadSounds({ jump: jumpUrl })` gives a typed `s.jump`. */
  loadSounds<const M extends Record<string, string>>(manifest: M): Promise<{ [K in keyof M]: AudioBuffer }>
  /** Plays a loaded sound and returns a function that stops it. */
  play(sound: AudioBuffer, options?: PlayOptions): () => void
  /**
   * Streams a long track (music, ambience) from a URL on the music channel, without decoding all of it into memory
   * first, and returns a function that stops it. Loops by default.
   */
  playMusic(url: string, options?: MusicOptions): () => void
}

/** Resource key for the `Audio` registered by `audio()`. */
export const Audio = token<Audio>('Audio')

/**
 * Plugin that sets up Web Audio and registers the `Audio` resource. Browsers start audio after the first input; audio
 * pauses while the page is hidden.
 */
export const audio = (): Plugin => (game) => {
  const context = new AudioContext()
  const master = context.createGain()
  master.connect(context.destination)
  const sounds = context.createGain()
  const music = context.createGain()
  sounds.connect(master)
  music.connect(master)
  const cache = new Map<string, Promise<AudioBuffer>>()
  const loadSound = (url: string) => {
    let sound = cache.get(url)
    if (!sound) cache.set(url, (sound = fetch(url).then((r) => r.arrayBuffer()).then((data) => context.decodeAudioData(data))))
    sound.catch(() => cache.delete(url)) // a failed load can be retried
    return sound
  }
  /** Streamed tracks, paused with the page. */
  const tracks = new Set<HTMLAudioElement>()

  // A blocked play() (no gesture yet) rejects; unlock retries it on the first gesture.
  const start = (t: HTMLAudioElement) => void t.play().catch(() => {})
  // Suspend and resume one after another, so a quick hide and show never ends suspended.
  let power = Promise.resolve()
  const set = (on: boolean) => (power = power.then(() => (on ? context.resume() : context.suspend())).catch(() => {}))
  // Browsers keep the context suspended until the first user gesture.
  const unlock = () => {
    if (document.hidden) return
    for (const t of tracks) if (t.paused) start(t)
    if (context.state === 'suspended' && !muted) set(true)
  }
  const off = new AbortController()
  const { signal } = off
  for (const type of ['pointerdown', 'keydown', 'touchend']) addEventListener(type, unlock, { signal })
  // Silence a hidden tab (music would play on in the background) and resume where it was when it comes back. Every
  // track still in `tracks` should be playing, including one started while the page was hidden.
  let muted = false
  let wasRunning = false
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        if (!muted) wasRunning = context.state === 'running'
        muted = true
        set(false)
        for (const t of tracks) t.pause()
      } else {
        muted = false
        if (wasRunning) set(true)
        for (const t of tracks) start(t)
      }
    },
    { signal },
  )

  game.set(Audio, {
    context,
    get volume() {
      return master.gain.value
    },
    set volume(value) {
      master.gain.value = value
    },
    get musicVolume() {
      return music.gain.value
    },
    set musicVolume(value) {
      music.gain.value = value
    },
    get soundVolume() {
      return sounds.gain.value
    },
    set soundVolume(value) {
      sounds.gain.value = value
    },
    loadSound,
    async loadSounds(manifest) {
      const entries = Object.entries(manifest)
      const buffers = await Promise.all(entries.map(([, url]) => loadSound(url)))
      return Object.fromEntries(entries.map(([key], i) => [key, buffers[i]])) as never
    },
    play(sound, { volume = 1, loop = false, rate = 1, pan = 0, music: onMusic = false } = {}) {
      const source = context.createBufferSource()
      source.buffer = sound
      source.loop = loop
      source.playbackRate.value = rate
      const level = context.createGain()
      level.gain.value = volume
      let out: AudioNode = source.connect(level)
      if (pan) {
        const panner = context.createStereoPanner()
        panner.pan.value = Math.max(-1, Math.min(1, pan))
        out = out.connect(panner)
      }
      out.connect(onMusic ? music : sounds)
      source.start()
      return () => source.stop()
    },
    playMusic(url, { volume = 1, loop = true } = {}) {
      const track = document.createElement('audio')
      track.src = url
      track.crossOrigin = 'anonymous'
      track.loop = loop
      const level = context.createGain()
      level.gain.value = volume
      const source = context.createMediaElementSource(track)
      source.connect(level).connect(music)
      tracks.add(track)
      // Stopping and ending release the same things: the audio graph nodes and the download.
      const end = () => {
        if (!tracks.delete(track)) return
        track.pause()
        source.disconnect()
        level.disconnect()
        track.removeAttribute('src')
        track.load()
      }
      track.addEventListener('ended', end)
      // Before the first gesture the browser blocks it; `unlock` starts it then. While hidden it waits for the page.
      if (!document.hidden) start(track)
      return end
    },
  })
  // game.destroy(): stop listening, stop every track and close the context (browsers allow only a few at a time).
  return () => {
    off.abort()
    for (const t of [...tracks]) t.pause()
    tracks.clear()
    void context.close()
  }
}
