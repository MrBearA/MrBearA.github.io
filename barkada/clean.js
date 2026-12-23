// Noise cancelling: RNNoise (free, open source), running on this phone. It works at 48 kHz, the app at 16 kHz.
import createRNNWasmModule from './vendor/rnnoise.js';

const TAPS = 48; // low-pass at 7.2 kHz, used both ways
const LOW = Float32Array.from({ length: TAPS }, (_, i) => {
  const t = i - (TAPS - 1) / 2, w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / TAPS), x = 2 * Math.PI * 0.15 * t;
  return (Math.sin(x) / (Math.PI * t)) * w;
});
const GAIN = LOW.reduce((a, b) => a + b, 0);

export class Cleaner {
  async load() {
    const m = (this.m = await createRNNWasmModule({ wasmBinary: await (await fetch(new URL('./vendor/rnnoise.wasm', import.meta.url))).arrayBuffer() }));
    this.state = m._rnnoise_create();
    this.at = m._malloc(480 * 4);
    this.reset();
    return this;
  }
  reset() { this.up = new Float32Array(TAPS); this.down = new Float32Array(TAPS); }

  /** 640 samples in, 640 cleaned samples out. */
  run(pcm) {
    const { m, at } = this, wide = new Float32Array(TAPS + 1920), out = new Int16Array(640);
    let score = 0;
    const raw = new Float32Array(TAPS + 1920);
    raw.set(this.up);
    for (let i = 0; i < 640; i++) raw[TAPS + 3 * i] = pcm[i] * 3;
    this.up = raw.slice(1920);
    wide.set(this.down);
    for (let i = 0; i < 1920; i++) { let s = 0; for (let j = i % 3; j < TAPS; j += 3) s += raw[TAPS + i - j] * LOW[j]; wide[TAPS + i] = s / GAIN; }
    for (let f = 0; f < 4; f++) {
      const part = wide.subarray(TAPS + f * 480, TAPS + f * 480 + 480);
      m.HEAPF32.set(part, at >> 2);
      score += m._rnnoise_process_frame(this.state, at, at) / 4;
      part.set(m.HEAPF32.subarray(at >> 2, (at >> 2) + 480));
    }
    this.down = wide.slice(1920);
    this.score = score; // how sure it is that this is a voice, 0 to 1
    for (let i = 0; i < 640; i++) { let s = 0; for (let j = 0; j < TAPS; j++) s += wide[TAPS + 3 * i - j] * LOW[j]; out[i] = Math.max(-32768, Math.min(32767, s / GAIN)); }
    return out;
  }
}
