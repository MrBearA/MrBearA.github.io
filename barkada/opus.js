// Weak signal sound: Opus at 12 kbps. Clearer than data saver, with less than half the data.
// A message holds up to 3 pieces of 60 ms. Every piece starts with one byte that says how long it is.
import createOpus from './vendor/opus.js';

export const PACKET = 960, GROUP = 3, BPS = 12_000;

export class Opus {
  /** Pass the .wasm bytes when they can't be fetched (the automatic checks do). */
  async load(wasmBinary) {
    wasmBinary ??= await (await fetch(new URL('./vendor/opus.wasm', import.meta.url))).arrayBuffer();
    this.m = await createOpus({ wasmBinary });
    this.sound = this.m._malloc(PACKET * 2);
    this.packed = this.m._malloc(256);
    return this;
  }

  /** Start talking. Forgets the last talk. */
  talk(bps = BPS) {
    if (this.o) this.m._small_talk_end(this.o);
    this.o = this.m._small_talk_new(bps);
    this.part = new Int16Array(PACKET);
    this.filled = this.pieces = 0;
    this.bytes = [];
  }

  /** Any amount of 16 kHz sound in. Gives a message when one is full, or null. */
  push(pcm) {
    let message = null;
    for (let at = 0; at < pcm.length;) {
      const n = Math.min(PACKET - this.filled, pcm.length - at);
      this.part.set(pcm.subarray(at, at + n), this.filled);
      this.filled += n;
      at += n;
      if (this.filled === PACKET) message = this.squeeze() ?? message;
    }
    return message;
  }

  /** What is left when the talk ends, or null. */
  rest() {
    if (this.filled) { this.part.fill(0, this.filled); const message = this.squeeze(); if (message) return message; }
    return this.empty();
  }

  squeeze() {
    const { m, sound, packed } = this;
    m.HEAP16.set(this.part, sound >> 1);
    this.filled = 0;
    const size = m._small_talk(this.o, sound, PACKET, packed, 255);
    if (size > 0) this.bytes.push(size, ...m.HEAPU8.subarray(packed, packed + size));
    return ++this.pieces % GROUP ? null : this.empty();
  }

  empty() { const b = this.bytes; this.bytes = []; return b.length ? Uint8Array.from(b) : null; }

  /** Start hearing someone. Forgets the last one. */
  hear() {
    if (this.i) this.m._small_hear_end(this.i);
    this.i = this.m._small_hear_new();
  }

  /** One message back to sound. Broken pieces are skipped. */
  read(message) {
    if (!this.i) this.hear(); // it loaded in the middle of a talk
    const { m, sound, packed } = this, out = new Int16Array(GROUP * PACKET);
    let n = 0;
    for (let at = 0, k = 0; at < message.length && k < GROUP; at += 1 + message[at], k++) {
      const size = message[at];
      if (!size || at + 1 + size > message.length) break;
      m.HEAPU8.set(message.subarray(at + 1, at + 1 + size), packed);
      const got = m._small_hear(this.i, packed, size, sound, PACKET);
      if (got > 0) { out.set(m.HEAP16.subarray(sound >> 1, (sound >> 1) + got), n); n += got; }
    }
    return out.slice(0, n);
  }
}
