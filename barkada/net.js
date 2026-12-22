// Connects everyone in a channel. The first friend in becomes the host, and the
// others connect to them. If the host leaves, someone else takes over.
import { Hub } from './hub.js';
import { sha } from './crypt.js';

const SLOTS = 4, OPEN_WAIT = 9_000, LOST = 13_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Only for testing on this computer. Ignored on the real site.
const local = location.hostname === 'localhost' && new URLSearchParams(location.search).get('peer');
const options = local ? { host: 'localhost', port: +local, path: '/', config: { iceServers: [] } } : {};

export class Room {
  constructor({ code, me, onMessage, onStatus }) {
    Object.assign(this, { code, me, onMessage, onStatus });
    this.alive = true;
    this.peer = this.conn = this.hub = null;
    this.timers = [];
    this.offline = () => this.finish?.(true);
    window.addEventListener('offline', this.offline);
    this.run();
  }

  async run() {
    const id = await sha(this.code + ':channel');
    this.ids = Array.from({ length: SLOTS }, (_, i) => `barkada-${id}-${i}`);
    this.key = await sha(this.code + ':friend');
    this.hostKey = await sha(this.code + ':host');
    while (this.alive) {
      this.onStatus('connecting');
      let ended = false;
      try {
        for (let slot = 0; slot < SLOTS && this.alive && !ended; slot++) ended = (await this.host(slot)) || (await this.friend(slot));
      } catch (e) { console.warn('connection', e?.type || e); }
      this.reset();
      if (this.alive) { this.onStatus(navigator.onLine ? 'connecting' : 'offline'); await wait(ended ? 600 : 2_500); }
    }
  }

  openPeer(id) {
    return new Promise((ok, no) => {
      const peer = id ? new Peer(id, options) : new Peer(options);
      this.peer = peer;
      const timer = setTimeout(() => no(new Error('no answer')), OPEN_WAIT);
      peer.on('open', () => { clearTimeout(timer); ok(peer); });
      peer.on('error', (e) => { clearTimeout(timer); no(e); });
    });
  }

  /** Resolves true when the session ends, false if someone already hosts here. */
  async host(slot) {
    let peer;
    try { peer = await this.openPeer(this.ids[slot]); } catch (e) {
      this.reset();
      if (e.type === 'unavailable-id') return false;
      throw e;
    }
    const hub = (this.hub = new Hub());
    hub.join(this.me.id, this.info(), (m) => queueMicrotask(() => this.hub === hub && this.onMessage(m)));
    peer.on('connection', (c) => this.accept(hub, c));
    peer.on('disconnected', () => { if (this.alive && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1_500); });
    this.onStatus('online');
    return new Promise((end) => {
      this.finish = end;
      this.every(500, () => hub.tick());
      if (slot) this.every(20_000, async () => { if (hub.members.size && await this.probe(peer, slot)) end(true); });
    });
  }

  accept(hub, c) {
    let id = null, seen = Date.now();
    const send = (m) => { if (c.open) c.send(m); };
    const drop = () => { clearInterval(timer); if (id) hub.leave(id, send); };
    const timer = setInterval(() => { if (Date.now() - seen > LOST) { drop(); c.close(); } else send({ k: 'pong' }); }, 3_000);
    c.on('data', (m) => {
      seen = Date.now();
      if (!m || typeof m !== 'object') return;
      if (m.k === 'hello' && !id) {
        if (m.key !== this.key || typeof m.id !== 'string') return c.close();
        send({ k: 'welcome', key: this.hostKey });
        if (m.probe) return;
        id = m.id.slice(0, 40);
        hub.join(id, { name: String(m.name || 'Friend').slice(0, 20), pub: String(m.pub || '').slice(0, 200) }, send);
      } else if (id && m.k !== 'ping') hub.handle(id, m);
    });
    c.on('close', drop);
    c.on('error', drop);
  }

  /** Is there a real host in an earlier place? Then this one steps down so nobody is split up. */
  async probe(peer, slot) {
    for (let i = 0; i < slot; i++) {
      const c = peer.connect(this.ids[i], { reliable: true });
      const found = await this.greet(c, true).catch(() => false);
      c?.close();
      if (found) return true;
    }
    return false;
  }

  greet(c, probe = false) {
    return new Promise((ok, no) => {
      if (!c) return no(new Error('no connection'));
      const timer = setTimeout(() => no(new Error('no answer')), OPEN_WAIT);
      c.on('open', () => c.send({ k: 'hello', key: this.key, id: this.me.id, ...this.info(), probe }));
      c.on('data', (m) => { if (m?.k === 'welcome') { clearTimeout(timer); m.key === this.hostKey ? ok(true) : no(new Error('wrong channel')); } });
      c.on('error', no);
      c.on('close', () => no(new Error('closed')));
    });
  }

  async friend(slot) {
    const peer = await this.openPeer();
    const c = (this.conn = peer.connect(this.ids[slot], { reliable: true }));
    let seen = Date.now(), end;
    const over = new Promise((r) => { end = r; });
    this.finish = end;
    c.on('data', (m) => { seen = Date.now(); if (this.conn === c && m && m.k !== 'welcome' && m.k !== 'pong') this.onMessage(m); });
    const missing = new Promise((_, no) => peer.on('error', no));
    try { await Promise.race([this.greet(c), missing]); } catch { this.reset(); return false; }
    missing.catch(() => {});
    this.onStatus('online');
    c.on('close', () => end(true));
    this.every(3_000, () => { if (Date.now() - seen > LOST) end(true); else if (c.open) c.send({ k: 'ping' }); });
    return over;
  }

  info() { return { name: this.me.name, pub: this.me.pub }; }
  every(ms, f) { this.timers.push(setInterval(f, ms)); }

  send(m) {
    if (this.hub) this.hub.handle(this.me.id, m);
    else if (this.conn?.open) this.conn.send(m);
  }

  reset() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.hub = this.conn = null;
    this.peer?.destroy();
    this.peer = null;
  }

  close() { this.alive = false; window.removeEventListener('offline', this.offline); this.finish?.(true); this.reset(); }
}
