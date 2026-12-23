// Locks a voicemail so only the friend it is for can open it. Phones that carry it can't listen.
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function makeKeys() {
  const pair = await crypto.subtle.generateKey(CURVE, true, ['deriveKey']);
  return { pub: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), priv: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

const aes = (priv, pub) => crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const readPub = (s) => crypto.subtle.importKey('raw', unb64(s), CURVE, false, []);

export async function lock(data, theirPub) {
  const once = await crypto.subtle.generateKey(CURVE, false, ['deriveKey']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aes(once.privateKey, await readPub(theirPub));
  return { iv: b64(iv), epk: b64(await crypto.subtle.exportKey('raw', once.publicKey)), d: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)) };
}

export async function unlock({ iv, epk, d }, myPriv) {
  const priv = await crypto.subtle.importKey('jwk', myPriv, CURVE, false, ['deriveKey']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aes(priv, await readPub(epk)), d));
}

// Locks something for a whole channel. The key comes from the invite code, which the server never gets.
async function channelKey(code, use) {
  const text = (s) => new TextEncoder().encode(s), base = await crypto.subtle.importKey('raw', text(code), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: text('barkada talk'), info: text(use) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(code, use, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), d: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await channelKey(code, use), data)) };
}
export async function unseal(code, use, { iv, d }) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await channelKey(code, use), d));
}

export async function sha(text) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
