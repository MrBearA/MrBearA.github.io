// Data saver: 8 kHz, 4 bits a sample (IMA ADPCM). About a quarter of the data, telephone quality.
// Each 40 ms piece stands alone: 2 bytes last sample, 1 byte step, 1 byte spare, 160 bytes of sound.
export const PIECE = 164;
const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function step(s, nibble) {
  const size = STEP[s.index];
  let diff = size >> 3;
  if (nibble & 4) diff += size;
  if (nibble & 2) diff += size >> 1;
  if (nibble & 1) diff += size >> 2;
  s.last = clamp(nibble & 8 ? s.last - diff : s.last + diff, -32768, 32767);
  s.index = clamp(s.index + MOVE[nibble & 7], 0, 88);
  return s.last;
}

export class Saver {
  last = 0; index = 0; before = 0;

  /** 640 samples at 16 kHz in, 164 bytes out. */
  encode(pcm) {
    const out = new Uint8Array(PIECE), s = this;
    out[0] = s.last & 0xff; out[1] = (s.last >> 8) & 0xff; out[2] = s.index;
    for (let i = 0; i < 320; i++) {
      const next = i < 319 ? pcm[2 * i + 2] : pcm[2 * i + 1]; // soft low-pass, then keep every other sample
      const x = (s.before + 2 * pcm[2 * i] + 2 * pcm[2 * i + 1] + next) / 6 | 0;
      s.before = pcm[2 * i + 1];
      let diff = x - s.last, size = STEP[s.index], n = 0;
      if (diff < 0) { n = 8; diff = -diff; }
      if (diff >= size) { n |= 4; diff -= size; }
      if (diff >= size >> 1) { n |= 2; diff -= size >> 1; }
      if (diff >= size >> 2) n |= 1;
      step(s, n);
      out[4 + (i >> 1)] |= i & 1 ? n << 4 : n;
    }
    return out;
  }
}

/** Any number of whole pieces back to 16 kHz. */
export function decodeSaver(bytes) {
  const pieces = Math.floor(bytes.length / PIECE), out = new Int16Array(pieces * 640);
  let prev = null;
  for (let p = 0; p < pieces; p++) {
    const at = p * PIECE, s = { last: ((bytes[at] | (bytes[at + 1] << 8)) << 16) >> 16, index: Math.min(88, bytes[at + 2]) };
    prev ??= s.last;
    for (let i = 0; i < 320; i++) {
      const v = step(s, (bytes[at + 4 + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15);
      out[p * 640 + 2 * i] = (prev + v) >> 1;
      out[p * 640 + 2 * i + 1] = v;
      prev = v;
    }
  }
  return out;
}
