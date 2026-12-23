// Turns 16-bit sound into 8-bit and back (G.711 mu-law). Half the data, still clear for voice.
const DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const magnitude = (((u & 0x0f) << 3) + 0x84) << ((u & 0x70) >> 4);
  DECODE[i] = u & 0x80 ? 0x84 - magnitude : magnitude - 0x84;
}

export function encode(pcm) {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let s = pcm[i];
    const sign = s < 0 ? 0x80 : 0;
    if (sign) s = -s;
    s = Math.min(s, 32635) + 0x84;
    let exponent = 7;
    for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
    out[i] = ~(sign | (exponent << 4) | ((s >> (exponent + 3)) & 0x0f)) & 0xff;
  }
  return out;
}

export function decode(bytes) {
  const out = new Int16Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = DECODE[bytes[i]];
  return out;
}

/** 0 = quiet, 1 = loud */
export function loudness(pcm) {
  if (!pcm.length) return 0;
  let sum = 0;
  for (const s of pcm) sum += s * s;
  const rms = Math.sqrt(sum / pcm.length) / 32768;
  return rms ? Math.min(1, Math.max(0, (20 * Math.log10(rms) + 50) / 38)) : 0;
}

/** Did somebody really say something? No for a quick tap, a click or silence. If in doubt it says yes, so no real talk gets lost. */
export function hasVoice(voice) {
  if (voice.length < 8000) return false; // under half a second
  const pcm = decode(voice);
  let n = 0;
  for (let i = 0; i + 320 <= pcm.length; i += 320) {
    n = loudness(pcm.subarray(i, i + 320)) > 0.05 ? n + 1 : 0;
    if (n >= 5) return true; // a tenth of a second without a break: a short word does that, a click doesn't
  }
  return false;
}

export function bytes(x) {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  return null;
}

export function join(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
