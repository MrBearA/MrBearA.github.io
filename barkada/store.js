// Voicemail kept on this phone: "inbox" is for me, "carry" is on its way to someone else.
const open = new Promise((ok, no) => {
  const r = indexedDB.open('barkada', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('inbox', { keyPath: 'id' }); r.result.createObjectStore('carry', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function run(name, mode, work) {
  const db = await open;
  return new Promise((ok, no) => {
    const r = work(db.transaction(name, mode).objectStore(name));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
export const all = (name) => run(name, 'readonly', (s) => s.getAll());
export const get = (name, id) => run(name, 'readonly', (s) => s.get(id));
export const put = (name, item) => run(name, 'readwrite', (s) => s.put(item));
export const remove = (name, id) => run(name, 'readwrite', (s) => s.delete(id));

export const settings = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem('barkada.' + key)) ?? fallback; } catch { return fallback; } },
  remove(key) { try { localStorage.removeItem('barkada.' + key); } catch { /* private mode */ } },
  set(key, value) { try { localStorage.setItem('barkada.' + key, JSON.stringify(value)); } catch { /* private mode */ } },
};
