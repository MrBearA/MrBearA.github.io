// The channel's photo and color. Locked with a key made from the channel code, so the server can't open it.
import { seal, unseal } from './crypt.js';
import { pack, unpack } from './wire.js';

export const SIDE = 256, MAX_PHOTO = 40 * 1024;
export const COLORS = [['teal', 'Teal', '#0B6B6B'], ['violet', 'Violet', '#6A3FB5'], ['pink', 'Pink', '#B8326F'], ['orange', 'Orange', '#B4530A'], ['olive', 'Olive', '#5E6B16'], ['sky', 'Sky', '#1B6F9E'], ['brown', 'Brown', '#7A4B2B'], ['gray', 'Gray', '#4A4C55']];
export const hex = (color) => COLORS.find(([k]) => k === color)?.[2];

/** Is this really a small JPEG? A tiny file can claim to be a giant picture and freeze a phone, so its size is read first. */
export function goodPhoto(d) {
  if (!(d instanceof Uint8Array) || d.length < 100 || d.length > MAX_PHOTO || d[0] !== 0xff || d[1] !== 0xd8) return false;
  for (let i = 2; i + 9 < d.length && d[i] === 0xff;) {
    const kind = d[i + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return ((d[i + 5] << 8) | d[i + 6]) === SIDE && ((d[i + 7] << 8) | d[i + 8]) === SIDE;
    i += 2 + ((d[i + 2] << 8) | d[i + 3]);
  }
  return false;
}

/** Locks { color, photo } for one channel. */
export function lockLook(code, { color, photo }) {
  return seal(code, 'look', pack({ color: color || '', d: photo || new Uint8Array(0) }));
}

/** Opens it again. Returns null for anything that isn't a good look. */
export async function openLook(code, m) {
  try {
    const x = unpack(await unseal(code, 'look', m)), photo = x.d?.length ? x.d : null;
    return photo && !goodPhoto(photo) ? null : { color: hex(x.color) ? x.color : '', photo };
  } catch { return null; }
}

/** Makes any picture a 256 x 256 JPEG under 40 KB. Drawing it again leaves out hidden details, like where it was taken. */
export async function shrink(file) {
  const url = URL.createObjectURL(file), img = new Image(), c = document.createElement('canvas');
  try {
    img.src = url;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight, s = Math.min(w, h), g = c.getContext('2d');
    c.width = c.height = SIDE;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, SIDE, SIDE);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, SIDE, SIDE);
  } finally { URL.revokeObjectURL(url); }
  for (let q = 0.88; q > 0.1; q -= 0.12) {
    const d = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', q))).arrayBuffer());
    if (goodPhoto(d)) return d;
  }
  throw new Error('still too big');
}
