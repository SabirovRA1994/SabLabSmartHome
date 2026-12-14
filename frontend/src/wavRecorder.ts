export type WavRecorderHandle = {
  stop: () => Blob
  cancel: () => void
}

function downsampleTo16k(samples: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000
  if (inputRate <= targetRate) {
    const out = new Int16Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]))
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
    }
    return out
  }
  const ratio = inputRate / targetRate
  const newLength = Math.round(samples.length / ratio)
  const result = new Int16Array(newLength)
  let offsetResult = 0
  let offsetBuffer = 0
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio)
    let accum = 0
    let count = 0
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < samples.length; i++) {
      accum += samples[i]
      count++
    }
    const sample = count > 0 ? accum / count : 0
    const clamped = Math.max(-1, Math.min(1, sample))
    result[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    offsetResult++
    offsetBuffer = nextOffsetBuffer
  }
  return result
}

function encodeWav(pcm: Int16Array, sampleRate: number): Blob {
  const dataLength = pcm.length * 2
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)

  function writeStr(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i))
    }
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // Byte rate
  view.setUint16(32, 2, true) // Block align
  view.setUint16(34, 16, true) // Bits per sample
  writeStr(36, 'data')
  view.setUint32(40, dataLength, true)

  let offset = 44
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(offset, pcm[i], true)
    offset += 2
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

export function startWavRecorder(stream: MediaStream): WavRecorderHandle | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) {
    return null
  }
  const ctx = new AudioCtx()
  const source = ctx.createMediaStreamSource(stream)
  const processor = ctx.createScriptProcessor(4096, 1, 1)
  const silentGain = ctx.createGain()
  silentGain.gain.value = 0

  const chunks: Float32Array[] = []
  let totalLength = 0
  let closed = false

  processor.onaudioprocess = (event) => {
    if (closed) {
      return
    }
    const input = event.inputBuffer.getChannelData(0)
    const copy = new Float32Array(input.length)
    copy.set(input)
    chunks.push(copy)
    totalLength += copy.length
  }

  source.connect(processor)
  processor.connect(silentGain)
  silentGain.connect(ctx.destination)

  function teardown() {
    if (closed) {
      return
    }
    closed = true
    processor.onaudioprocess = null
    try {
      source.disconnect()
      processor.disconnect()
      silentGain.disconnect()
    } catch {
      // Ignore already disconnected nodes
    }
    void ctx.close().catch(() => {})
  }

  return {
    stop() {
      const sampleRate = ctx.sampleRate || 44100
      teardown()
      if (totalLength === 0) {
        return new Blob([], { type: 'audio/wav' })
      }
      const merged = new Float32Array(totalLength)
      let offset = 0
      for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.length
      }
      const pcm = downsampleTo16k(merged, sampleRate)
      const outRate = sampleRate <= 16000 ? sampleRate : 16000
      return encodeWav(pcm, outRate)
    },
    cancel() {
      teardown()
    },
  }
}
