// Voice effects, added on the talker's phone. Works on 640 samples (40 ms) at a time.
export const EFFECTS = [['none', 'Normal'], ['radio', 'Old radio'], ['robot', 'Robot'], ['chipmunk', 'Chipmunk']];
const clip = (v) => (v < -32768 ? -32768 : v > 32767 ? 32767 : v);

export class Effect {
  constructor(name) { this.name = name; this.n = 0; this.a = 0; this.b = 0; this.c = 0; this.ring = new Float32Array(1024); this.w = 0; this.r = 0; this.seed = 1; }

  run(pcm) {
    if (this.name === 'none') return pcm;
    const out = new Int16Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) out[i] = clip(this[this.name](pcm[i]));
    return out;
  }

  radio(x) { // thin, a bit crunchy, with a little hiss
    this.a += 0.16 * (x - this.a);  // cut the lows below ~450 Hz
    const thin = x - this.a;
    this.b += 0.62 * (thin - this.b); // and the highs above ~3 kHz
    this.c += 0.62 * (this.b - this.c);
    this.seed = (this.seed * 16807) % 2147483647;
    return 14000 * Math.tanh((this.c * 3.2) / 14000) + (this.seed / 2147483647 - 0.5) * 260;
  }

  robot(x) { // a flat, buzzy voice
    this.n++;
    this.ring[this.w] = x;
    const old = this.ring[(this.w + 1024 - 160) & 1023];
    this.w = (this.w + 1) & 1023;
    return 1.3 * (0.65 * x + 0.45 * old) * Math.sin((2 * Math.PI * 70 * this.n) / 16000) + 0.25 * x;
  }

  chipmunk(x) { // 1.55 times higher: two reading heads that fade into each other
    const size = 480;
    this.ring[this.w] = x;
    const read = (back) => { const p = this.w - back + 1024, i = Math.floor(p), f = p - i; return this.ring[i & 1023] * (1 - f) + this.ring[(i + 1) & 1023] * f; };
    this.r -= 0.55;
    if (this.r < 0) this.r += size;
    const one = this.r, two = (this.r + size / 2) % size, fade = 1 - Math.abs((2 * one) / size - 1);
    const y = read(one + 1) * fade + read(two + 1) * (1 - fade);
    this.w = (this.w + 1) & 1023;
    return y;
  }
}
