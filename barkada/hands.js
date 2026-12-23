// Hands-free: hears when I start and stop talking. No screens or network here, so it can be tested alone.
import { loudness } from './codec.js';

const RATE = 16000, FRAME = 640, STEP = 40; // milliseconds in one piece of sound
const FIRST = 18;      // about 0.7 seconds kept, so the first word isn't cut off
const QUIET = 1200, WAIT = 3000, AFTER = 700;
const TONES = Array.from({ length: 24 }, (_, i) => 2 * Math.cos((2 * Math.PI * 200 * 1.13 ** i) / RATE));
const WINDOW = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / FRAME));

/** How strong 24 tones are, in decibels: the shape of this moment's sound. */
export function shape(pcm) {
  return TONES.map((c) => {
    let a = 0, b = 0;
    for (let i = 0; i < FRAME; i++) { const t = pcm[i] * WINDOW[i] + c * a - b; b = a; a = t; }
    return 10 * Math.log10((a * a + b * b - c * a * b) / FRAME + 30);
  });
}

/** The same shape without how loud it is or the faint parts, so a quiet copy from a small speaker still looks the same. */
function flat(s) { const e = s.map((x) => Math.max(x, 35)), mean = e.reduce((n, x) => n + x, 0) / e.length; return e.map((x) => x - mean); }

/** 1 = the same sounds in the same order, however loud each tone is. */
function alike(a, b) {
  let ab = 0, aa = 0, bb = 0;
  for (let k = 0; k < TONES.length; k++) {
    let ma = 0, mb = 0;
    for (let i = 0; i < a.length; i++) { ma += a[i][k] / a.length; mb += b[i][k] / a.length; }
    for (let i = 0; i < a.length; i++) { const x = a[i][k] - ma, y = b[i][k] - mb; ab += x * y; aa += x * x; bb += y * y; }
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

export class Hands {
  constructor(now = () => performance.now()) { this.now = now; this.past = []; this.flats = []; this.reset(); }
  /** state: wait = listening, ask = I spoke and asked for the turn, talk = my voice is going out */
  reset() { this.state = 'wait'; this.held = []; this.marks = []; this.quiet = 0; this.rest = this.now() + AFTER; }

  /**
   * 40 ms from the microphone. out = what friends would hear, clean = after noise cancelling, score = how sure RNNoise is that it's a voice.
   * may = nobody else has the turn, and this phone isn't making any sound. Answers 'start', 'stop', 'drop' or null.
   */
  hear(out, clean, score, may) {
    const now = this.now(), s = shape(clean), before = this.past.at(-1), voice = score > 0.7 && loudness(clean) > 0.05;
    // A horn or siren sounds like a voice to RNNoise, but it stays the same. Speech keeps changing.
    const change = before ? s.reduce((n, x, i) => n + Math.abs(x - before[i]), 0) / s.length : 0;
    this.past.push(s);
    this.flats.push(flat(s));
    if (this.past.length > 110) { this.past.shift(); this.flats.shift(); }
    if (this.state === 'talk') {
      const talking = voice && change > 3, echo = talking && this.echo();
      this.quiet = talking && !echo ? 0 : Math.max(this.quiet + STEP, echo ? 640 : 0);
      return this.quiet >= QUIET ? 'stop' : null;
    }
    if (this.state === 'ask') {
      this.held.push(out);
      if (may !== false && now - this.asked < WAIT) return null;
      this.reset(); // someone else was first, or no answer: what I said is not kept
      return 'drop';
    }
    if (!may) { this.held = []; this.marks = []; return null; }
    this.held = [...this.held, out].slice(-FIRST);
    if (now < this.rest) return null; // just let go. If I keep talking, those words are still kept
    this.marks = [...this.marks, voice && change > 7].slice(-10);
    if (this.marks.filter(Boolean).length < 4) return null;
    if (this.echo(12)) { this.marks = []; return null; }
    this.state = 'ask';
    this.asked = now;
    return 'start';
  }

  /** The turn is mine: gives the sound kept until now. */
  begin() { const held = this.held; this.state = 'talk'; this.quiet = 0; this.held = []; this.marks = []; return held; }

  /** A friend's phone next to mine plays my own voice back. Without this, two phones could keep each other talking. */
  echo(n = 16) {
    const end = this.flats.length;
    if (end < n + 3) return false;
    const last = this.flats.slice(end - n);
    for (let late = 3; late <= end - n; late++) if (alike(last, this.flats.slice(end - n - late, end - late)) > 0.66) return true;
    return false;
  }
}
