// How messages look on the wire: a small JSON part, plus raw bytes for sound.
//   text frame    JSON
//   binary frame  2-byte length of the JSON (big-endian), the JSON, then the bytes ("d")
export function pack(m) {
  if (!m.d) return JSON.stringify(m);
  const { d, ...rest } = m, head = new TextEncoder().encode(JSON.stringify(rest)), out = new Uint8Array(2 + head.length + d.length);
  out[0] = head.length >> 8;
  out[1] = head.length & 0xff;
  out.set(head, 2);
  out.set(d, 2 + head.length);
  return out;
}

export function unpack(data) {
  try {
    if (typeof data === 'string') { const m = JSON.parse(data); return m && typeof m === 'object' ? m : null; }
    const b = new Uint8Array(data), n = (b[0] << 8) | b[1];
    const m = JSON.parse(new TextDecoder().decode(b.subarray(2, 2 + n)));
    return m && typeof m === 'object' ? { ...m, d: b.slice(2 + n) } : null;
  } catch { return null; }
}
