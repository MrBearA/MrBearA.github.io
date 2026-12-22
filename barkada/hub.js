// Decides whose turn it is and passes messages along. The server runs one of
// these per channel. No network code here, so it can be tested alone.
export const MAX_TALK = 60_000, TURN_TIME = 5_000, SILENT = 5_000;

export class Hub {
  constructor(now = () => Date.now(), keep = null) {
    this.now = now;
    this.keep = keep;         // saves voicemail until it is delivered
    this.members = new Map(); // id -> { info, send, skip }
    this.floor = null;        // { id, since, last }
    this.turn = null;         // { id, until }
    this.queue = [];
  }

  join(id, info, send) {
    const old = this.members.get(id);
    if (old && old.send !== send) old.send({ k: 'dup' });
    this.members.set(id, { info, send, skip: new Set() });
    this.publish();
  }

  leave(id, send) {
    const m = this.members.get(id);
    if (!m || (send && m.send !== send)) return;
    this.members.delete(id);
    this.queue = this.queue.filter((q) => q !== id);
    if (this.floor?.id === id || this.turn?.id === id) this.next();
    else this.publish();
  }

  handle(id, m) {
    if (!this.members.has(id)) return;
    switch (m.k) {
      case 'want':
        if (!this.floor && (!this.turn || this.turn.id === id)) {
          this.turn = null;
          this.queue = this.queue.filter((q) => q !== id);
          this.floor = { id, since: this.now(), last: this.now() };
        } else if (this.floor?.id !== id && !this.queue.includes(id)) this.queue.push(id);
        this.publish();
        break;
      case 'stop':
        if (this.floor?.id === id) this.next();
        break;
      case 'hand':
        if (this.floor?.id === id) break;
        this.queue = this.queue.filter((q) => q !== id);
        if (m.up) this.queue.push(id);
        if (!m.up && this.turn?.id === id) this.next();
        else if (m.up && !this.floor && !this.turn) this.next();
        else this.publish();
        break;
      case 'audio':
        if (this.floor?.id !== id) break;
        this.floor.last = this.now();
        this.relay(id, { k: 'audio', d: m.d }, true);
        break;
      case 'skip': // people this friend blocked
        this.members.get(id).skip = new Set((Array.isArray(m.ids) ? m.ids : []).slice(0, 200));
        break;
      case 'sig':
        this.relay(id, { k: 'sig', t: String(m.t || '').slice(0, 40) }, true);
        break;
      case 'sos': // an emergency cuts in on anyone
        this.floor = this.turn = null;
        this.queue = [];
        this.relay(id, { k: 'sos' });
        this.publish();
        break;
      case 'vm': // hand it over if they are here, and keep it until they say they have it
        this.keep?.(m);
        this.members.get(id).send({ k: 'got', id: m.id });
        this.members.get(m.to)?.send(m);
        break;
      case 'ack':
        this.relay(id, { k: 'ack', id: m.id });
        break;
    }
  }

  relay(from, m, mindBlocks = false) {
    const skip = this.members.get(from)?.skip;
    for (const [id, member] of this.members) if (id !== from && !(mindBlocks && (skip?.has(id) || member.skip.has(from)))) member.send({ ...m, by: from });
  }

  next() {
    this.floor = this.turn = null;
    const id = this.queue.shift();
    if (id) this.turn = { id, until: this.now() + TURN_TIME };
    this.publish();
  }

  tick() {
    const t = this.now();
    if (this.floor && (t - this.floor.since >= MAX_TALK || t - this.floor.last >= SILENT)) this.next();
    else if (this.turn && t >= this.turn.until) this.next();
  }

  publish() {
    const t = this.now();
    const state = {
      k: 'state',
      members: [...this.members].map(([id, m]) => ({ id, ...m.info })),
      floor: this.floor && { id: this.floor.id, ms: t - this.floor.since },
      turn: this.turn && { id: this.turn.id, ms: this.turn.until - t },
      queue: [...this.queue],
    };
    for (const m of this.members.values()) m.send(state);
  }
}
