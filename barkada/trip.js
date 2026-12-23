// Trip mode: when to send where I am, when to stop, and the lock. No screens or network here, so it can be tested alone.
import { seal, unseal } from './crypt.js';

export const LONGEST = 4 * 3600e3, ARRIVE = 150, STALE = 180_000;
const MOVED = 30, HEARTBEAT = 115_000, STILL = 300_000;

/** Meters between two places. */
export function distance(a, b) {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(x)));
}

export class Trip {
  constructor({ id, ms, spot = null, now = Date.now, steady = () => performance.now() }) {
    Object.assign(this, { id, spot, now, steady, ms: Math.min(ms, LONGEST), n: 0, last: null, told: null, toldAt: -Infinity });
    this.began = now();
    this.beganSteady = steady();
    this.movedAt = this.began;
  }
  /** Two clocks, so changing the phone's time can't make a trip longer. */
  left() { return Math.max(0, this.ms - Math.max(this.now() - this.began, this.steady() - this.beganSteady)); }
  over() { return this.left() <= 0; }
  /** A new position. Answers 'arrived', 'send', or null when friends already know enough. */
  see(fix, reached = true) {
    this.last = fix;
    if (this.spot && fix.acc <= ARRIVE && distance(fix, this.spot) <= ARRIVE) return 'arrived';
    const moved = !this.told || distance(fix, this.told) >= Math.max(MOVED, Math.min(fix.acc, 200)); // standing still, a position still wobbles a little
    if (moved) this.movedAt = this.now();
    if (!moved && reached && this.now() - this.toldAt < HEARTBEAT) return null;
    this.told = fix;
    this.toldAt = this.now();
    return 'send';
  }
  /** How long until the next look. Less often after five minutes in one place, to save battery. */
  wait() { return this.now() - this.movedAt > STILL ? 60_000 : 30_000; }
}

/** Every message is the same length, so the server can't even tell an update from an ending. */
export const lockTrip = (code, x) => seal(code, 'trip', new TextEncoder().encode(JSON.stringify(x).padEnd(260)));
/** Null for anything that isn't a good trip message from this friend. */
export async function openTrip(code, m, from) {
  try {
    const x = JSON.parse(new TextDecoder().decode(await unseal(code, 'trip', m)));
    if (x.by !== from || typeof x.id !== 'string' || !(x.n >= 0) || !['on', 'end', 'arrived'].includes(x.s)) return null;
    if (x.s === 'on' && !(Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180 && x.left > 0 && x.age >= 0)) return null;
    return x;
  } catch { return null; }
}

export function ago(ms) {
  const s = Math.max(0, ms / 1000), many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'} ago`;
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s / 10) * 10} seconds ago`;
  return s < 3600 ? many(Math.floor(s / 60), 'minute') : many(Math.floor(s / 3600), 'hour');
}

/** Finds the place in "14.5176, 121.0509" or a full Google Maps link. A short link doesn't say where it is. */
export function readPlace(text) {
  let t = String(text || '').trim();
  try { t = decodeURIComponent(t); } catch { /* use it as it is */ }
  const N = '(-?\\d{1,3}(?:\\.\\d+)?)', words = t.match(/^(\d+(?:\.\d+)?)°?\s*([NS])[,\s]+(\d+(?:\.\d+)?)°?\s*([EW])$/i);
  const m = words ? [0, words[1] * (/s/i.test(words[2]) ? -1 : 1), words[3] * (/w/i.test(words[4]) ? -1 : 1)]
    : [`!3d${N}!4d${N}`, `[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?${N},\\s*\\+?${N}`, `@${N},${N}`, `^\\(?${N}\\s*[,\\s]\\s*${N}\\)?$`].map((p) => t.match(new RegExp(p))).find(Boolean);
  const lat = +m?.[1], lon = +m?.[2];
  return m && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? { lat, lon } : null;
}
