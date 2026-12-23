// The signal meter, and which sound a talk uses. Kept apart from the screen so Checks/signal.mjs can test it.
// It only measures the connection to the server, not whether a friend heard anything.
import { encode, join } from './codec.js';
import { Saver } from './adpcm.js';

export const SLOW = 800, PILE = 1000, STEADY = 20_000; // milliseconds. Starting numbers, to be tuned on real phones
const SPARE = 300; // an answer this much later than usual means voice is stuck behind it

export class Meter {
  weak = false; slow = 0; bad = -Infinity; asked = []; trips = [];
  constructor(changed = () => {}, now = () => performance.now()) { Object.assign(this, { changed, now }); }

  /** A new connection: the old questions will never be answered. */
  open() { this.asked = []; this.slow = 0; }
  ping() { this.asked.push(this.now()); }
  pong() {
    if (!this.asked.length) return;
    const now = this.now(), took = now - this.asked.shift();
    this.trips = [...this.trips, took].slice(-10);
    if (took > SLOW) { this.bad = now; if (++this.slow >= 2) this.set(true); return; }
    this.slow = 0;
    if (now - this.bad >= STEADY) this.set(false);
  }

  /** Questions wait in line behind the voice, so the oldest one shows how long voice is waiting too. */
  get waiting() { return this.asked.length ? this.now() - this.asked[0] : 0; }
  get stuck() { return this.waiting > Math.min(SLOW, ...this.trips) + SPARE; }
  /** While talking: held = milliseconds of voice that haven't been handed over yet. */
  pile(held) { if (Math.max(held, this.waiting) > PILE) { this.bad = this.now(); this.set(true); } }
  set(weak) { if (this.weak !== weak) { this.weak = weak; this.changed(); } }
}

/** Sends one talk at a time. info() gives { mode: 'auto' | 'always' | 'off', v: the oldest version here, meter, opus }. */
export class Voice {
  low = false; tiny = false; held = []; pieces = [];
  constructor({ info, send, ping, now = () => performance.now() }) { Object.assign(this, { info, send, ping, now }); }

  start() {
    this.low = this.tiny = false; // low = this talk uses less data. Once it does, it stays that way until the talk ends
    this.held = []; this.pieces = [];
    this.saver = new Saver();
    this.asked = this.last = -Infinity;
  }

  /** 40 ms from the microphone. */
  push(pcm) {
    const { mode, v, meter } = this.info(), now = this.now();
    this.held.push(pcm);
    if (meter) {
      if (now - this.last < 500) meter.pile(this.held.length * 40); // after a frozen moment, late answers prove nothing
      this.last = now;
      if (now - this.asked >= (this.low || mode !== 'auto' ? 1000 : 250)) { this.asked = now; this.ping(); }
    }
    this.low = mode === 'always' || (mode === 'auto' && (this.low || !!meter?.weak));
    // Voice that is already sent can't be taken back. So when the connection is stuck, keep the rest here: it can still be made smaller.
    if (mode === 'auto' && !this.low && v >= 2 && meter?.stuck) return;
    this.empty();
  }

  end() {
    if (this.held.length) this.low = true; // it was stuck, so send the rest small
    this.empty();
    this.flush();
  }

  empty() { const all = this.held; this.held = []; for (const pcm of all) this.pack(pcm); }

  /** Older versions can't read the newer sounds, so each is only used when everyone can: 2 = data saver, 3 = weak signal. */
  pack(pcm) {
    const { v, opus } = this.info(), tiny = this.low && v >= 3 && !!opus;
    if (tiny !== this.tiny) { this.flush(); if (tiny) opus.talk(); this.tiny = tiny; }
    if (tiny) { const d = opus.push(pcm); if (d) this.send({ k: 'audio', c: 2, d }); return; }
    if (!this.low || v < 2) { this.flush(); return this.send({ k: 'audio', d: encode(pcm) }); }
    this.pieces.push(this.saver.encode(pcm));
    if (this.pieces.length === 3) this.flush();
  }

  flush() {
    if (this.tiny) { const d = this.info().opus?.rest(); if (d) this.send({ k: 'audio', c: 2, d }); this.tiny = false; }
    if (this.pieces.length) this.send({ k: 'audio', c: 1, d: join(this.pieces) });
    this.pieces = [];
  }
}

/** Joins two kinds of sound without a click: starts where the last one stopped, and moves over in 10 ms. */
export function smooth(pcm, last) {
  const n = Math.min(160, pcm.length), out = pcm.slice();
  for (let i = 0; i < n; i++) out[i] = last + (pcm[i] - last) * i / n;
  return out;
}
