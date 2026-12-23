// Keeps one connection to the Barkada Talk server and reopens it whenever it drops.
import { SERVER } from './config.js';
import { sha } from './crypt.js';
import { pack, unpack } from './wire.js';
import { Meter } from './signal.js';

// Only for testing on this computer. Ignored everywhere else.
const local = location.hostname === 'localhost' && new URLSearchParams(location.search).get('server');
const base = local ? `ws://localhost:${+local}` : SERVER;
export const HTTP = base.replace(/^ws/, 'http');
const LOST = 25_000;

export class Room {
  constructor({ code, me, blocked, look, silent, onMessage, onStatus, onSignal }) {
    Object.assign(this, { code, me, blocked, look, silent, onMessage, onStatus });
    this.meter = new Meter(onSignal);
    this.alive = true;
    this.tries = 0;
    this.again = () => { if (this.ws?.readyState !== WebSocket.OPEN) { this.tries = 0; this.connect(); } };
    this.drop = () => this.ws?.close();
    window.addEventListener('online', this.again);
    window.addEventListener('offline', this.drop);
    this.beat = setInterval(() => this.check(), 5_000);
    this.connect();
  }

  async connect() {
    clearTimeout(this.timer);
    this.name ??= await sha(this.code + ':channel'); // the server never sees the invite code itself
    if (!this.alive || this.ws?.readyState === WebSocket.CONNECTING || this.ws?.readyState === WebSocket.OPEN) return;
    this.onStatus('connecting');
    const ws = (this.ws = new WebSocket(`${base}/room/${this.name}`));
    ws.binaryType = 'arraybuffer';
    this.seen = Date.now();
    ws.onopen = () => {
      this.tries = 0;
      // app 3 = knows nudges and silent mode. app 2 = knows trips and the channel photo, and opens voicemail that comes without the channel code. look = the newest photo and color I already have.
      this.send({ k: 'hello', app: 3, silent: this.silent?.() || false, look: this.look?.() || 0, v: this.me.v || 2, id: this.me.id, name: this.me.name, pub: this.me.pub, st: this.me.st });
      this.sendBlocked();
      this.meter.open();
      this.ping();
      this.onStatus('online');
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.seen = Date.now();
      if (e.data === 'pong') return this.meter.pong();
      const m = unpack(e.data);
      if (m) this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws || !this.alive) return;
      this.ws = null;
      this.onStatus('connecting');
      this.timer = setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** this.tries++));
    };
  }

  check() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const left = this.ws.bufferedAmount; // a voicemail can take a while to send on weak signal
    if (left && left !== this.left) this.seen = Date.now();
    this.left = left;
    if (Date.now() - this.seen > LOST) { const ws = this.ws; ws.close(); ws.onclose?.(); } // looks open but nothing comes back
    else this.ping();
  }

  /** The server answers this without waking up. */
  ping() { if (this.ws?.readyState === WebSocket.OPEN) { this.meter.ping(); this.ws.send('ping'); } }

  sendBlocked() { this.send({ k: 'skip', ids: [...this.blocked()] }); }
  send(m) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pack(m)); }

  close() {
    this.alive = false;
    clearInterval(this.beat);
    clearTimeout(this.timer);
    window.removeEventListener('online', this.again);
    window.removeEventListener('offline', this.drop);
    this.ws?.close();
  }
}
