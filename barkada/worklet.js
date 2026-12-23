const RATE = 16000, FRAME = 640; // 40 ms

class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.sum = 0; this.n = 0; this.pos = 0; this.out = new Int16Array(FRAME); this.at = 0;
    this.port.onmessage = (e) => { this.on = e.data; this.at = this.n = this.sum = this.pos = 0; };
  }
  process([input]) {
    const ch = input[0];
    if (!this.on || !ch) return true;
    for (const s of ch) { // average down to 16 kHz
      this.sum += s; this.n++; this.pos += RATE;
      if (this.pos >= sampleRate) {
        this.pos -= sampleRate;
        this.out[this.at++] = Math.max(-1, Math.min(1, this.sum / this.n)) * 32767;
        this.sum = this.n = 0;
        if (this.at === FRAME) { this.port.postMessage(this.out.slice()); this.at = 0; }
      }
    }
    return true;
  }
}

class Speaker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.clear();
    this.port.onmessage = ({ data }) => {
      if (data === 'clear') this.clear();
      else if (data === 'end') this.ended = true;
      else { if (this.ended) { if (!this.size) this.playing = false; this.big = 0; } this.ended = false; this.big = Math.max(this.big, data.length); this.queue.push(data); this.size += data.length; }
    };
  }
  clear() { this.big = 0; this.queue = []; this.size = 0; this.i = 0; this.frac = 0; this.last = 0; this.playing = false; this.ended = false; }
  pull() {
    if (!this.queue.length) return null;
    const v = this.queue[0][this.i++] / 32768;
    this.size--;
    if (this.i >= this.queue[0].length) { this.queue.shift(); this.i = 0; }
    return v;
  }
  process(_, [output]) {
    if (!this.playing && (this.size > Math.max(RATE * 0.16, this.big * 1.5) || (this.ended && this.size))) this.playing = true; // small cushion against stutter. Weak signal messages are longer, so it waits for two
    const out = output[0];
    for (let k = 0; k < out.length; k++) {
      if (this.playing) {
        this.frac += RATE / sampleRate;
        while (this.frac >= 1) {
          this.frac -= 1;
          const v = this.pull();
          this.prev = this.last;
          if (v === null) { this.playing = false; this.last = 0; this.frac = 0; break; }
          this.last = v;
        }
        out[k] = this.prev === undefined ? 0 : this.prev + (this.last - this.prev) * this.frac;
      } else out[k] = 0;
    }
    for (let c = 1; c < output.length; c++) output[c].set(out);
    return true;
  }
}

registerProcessor('mic', Mic);
registerProcessor('speaker', Speaker);
