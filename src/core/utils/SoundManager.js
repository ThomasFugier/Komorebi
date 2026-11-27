// Mini WebAudio sound manager. No pizzicato (too fat for playables).
// Sounds = base64 data-URIs (bundled). Unlocks on first tap (ad webview autoplay block).
//
//   SoundManager.add({ pop: popUri, win: winUri })
//   SoundManager.play('pop', { volume: 0.8, rate: 1.2 })
//   SoundManager.beep(880, 0.1)   — synth fallback, zero assets
//   SoundManager.muted = true
//   SoundManager.pause() / .resume() / .volume = 0.5   — host/VSDK control
const ctx = new (window.AudioContext || window.webkitAudioContext)()

// everything routes through one master gain: volume changes are a single assignment,
// not a walk over live sources
const master = ctx.createGain()
master.connect(ctx.destination)

const buffers = {}
const playing = new Set()
const listeners = new Set()
let captureDestination


// webviews start suspended until a user gesture
addEventListener('pointerdown', () => { if (ctx.state === 'suspended') ctx.resume() }, { once: true })

// silence while the tab is hidden (user opened the store), resume on return
document.addEventListener('visibilitychange', () => {
  document.hidden ? ctx.suspend() : ctx.resume()
})

export default {
  muted: false,

  // Optional recording taps: no extra audio graph or work until requested.
  onPlay(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  stopAll() { for (const source of playing) { try { source.stop() } catch {} }; playing.clear() },
  captureStream() {
    if (!captureDestination) { captureDestination = ctx.createMediaStreamDestination(); master.connect(captureDestination) }
    return captureDestination.stream
  },

  // host lifecycle: VSDK PAUSE / RESUME / VOLUME_CHANGED map straight onto these
  pause() { ctx.suspend() },
  resume() { ctx.resume() },

  get volume() { return master.gain.value },
  set volume(v) { master.gain.value = v },

  async add(sounds) {
    await Promise.all(Object.entries(sounds).map(async ([name, src]) => {
      const data = await (await fetch(src)).arrayBuffer()
      buffers[name] = await ctx.decodeAudioData(data)
    }))
  },

  play(name, { volume = 1, rate = 1 } = {}) {
    if (this.muted || !buffers[name]) return
    const src = ctx.createBufferSource()
    src.buffer = buffers[name]
    src.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = volume
    src.connect(gain).connect(master)
    playing.add(src)
    src.onended = () => playing.delete(src)
    for (const listener of listeners) listener({ name, volume, rate })
    src.start()
  },

  // instant synth blip — usable with zero audio assets
  beep(freq = 880, duration = 0.08, { volume = 0.2, type = 'sine' } = {}) {
    if (this.muted) return
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.value = freq
    gain.gain.setValueAtTime(volume, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration)
    osc.connect(gain).connect(master)
    osc.start()
    osc.stop(ctx.currentTime + duration)
  },
}
