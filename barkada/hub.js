// Decides whose turn it is and passes messages along. The server runs one of
// these per channel. No network code here, so it can be tested alone.
export const MAX_TALK = 60_000, TURN_TIME = 5_000, SILENT = 5_000, MAX_LOOK = 41_200; // a 40 KB photo, plus its color and lock
export const NUDGES = 3, NUDGE_WAIT = 5 * 60_000; // 3 nudges without an answer, then a 5 minute break
const WEEK = 7 * 24 * 3600e3, ID = /^[a-z0-9]{8,40}$/, good = (x) => typeof x === 'string' && ID.test(x);

export class Hub {
  constructor(now = () => Date.now(), keep = null) {
    this.now = now;
    this.keep = keep;         // saves voicemail until it is delivered
    this.keepHome = null;     // (who, message) saves "I'm home" until that friend has it
    this.keepLook = null;     // (message) saves the newest channel photo and color
    this.lookAt = 0;          // when that one was made
    this.nudges = new Map();  // "from to" -> { n, at }: nudges that friend hasn't answered
    this.keepNudge = null;    // (key, value) remembers one, or forgets it
    this.sendNudge = null;    // (who, message) keeps it until that friend has it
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
    if (m.k === 'want' || m.k === 'sig' || m.k === 'vm') this.answered(id);
    switch (m.k) {
      case 'want':
        if (!this.floor && (!this.turn || this.turn.id === id)) {
          this.turn = null;
          this.queue = this.queue.filter((q) => q !== id);
          this.floor = { id, since: this.now(), last: this.now(), to: this.members.has(m.to) && m.to !== id ? m.to : undefined }; // "to" = only this friend hears it
        } else if (!m.auto && this.floor?.id !== id && !this.queue.includes(id)) this.queue.push(id); // auto = hands-free. It never raises a hand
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
        this.relay(id, { k: 'audio', d: m.d, c: m.c }, true, this.floor.to);
        break;
      case 'skip': // people this friend blocked
        this.members.get(id).skip = new Set((Array.isArray(m.ids) ? m.ids : []).slice(0, 200));
        break;
      case 'sig':
        this.relay(id, { k: 'sig', t: String(m.t || '').slice(0, 40) }, true);
        break;
      case 'snd':
        this.relay(id, { k: 'snd', s: String(m.s || '').slice(0, 20) }, true);
        break;
      case 'loc':
        if (Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180) this.relay(id, { k: 'loc', lat: +m.lat, lon: +m.lon }, true);
        break;
      case 'home': { // for everyone here, and the friends in "to" who are away
        if (!ID.test(m.id)) break;
        const { info, skip } = this.members.get(id), now = this.now(), at = +m.at > now - WEEK && +m.at < now ? Math.floor(+m.at) : now;
        const out = { k: 'home', id: m.id, name: info.name, at, by: id }, away = (Array.isArray(m.to) ? m.to : []).slice(0, 50).filter((x) => ID.test(x));
        for (const who of new Set([...this.members.keys(), ...away])) {
          const member = this.members.get(who);
          if (who === id || skip.has(who) || member?.skip.has(id)) continue;
          this.keepHome?.(who, out, m.chName);
          member?.send(out);
        }
        this.members.get(id).send({ k: 'got', id: m.id });
        break;
      }
      case 'look': { // the channel's photo and color, locked. The last one to arrive wins
        const me = this.members.get(id);
        if (!ID.test(m.id)) break;
        if (typeof m.iv !== 'string' || m.iv.length !== 16 || !(m.d instanceof Uint8Array) || m.d.length < 20 || m.d.length > MAX_LOOK) { me.send({ k: 'no', id: m.id }); break; }
        this.lookAt = Math.max(this.now(), this.lookAt + 1);
        const out = { k: 'look', id: m.id, at: this.lookAt, by: id, name: me.info.name, iv: m.iv, d: m.d };
        this.keepLook?.(out);
        for (const x of this.members.values()) if (x.info.app >= 2) x.send(out); // older apps don't know it, so it would only waste their data
        break;
      }
      case 'trip': { // where a friend is, locked. It's only passed on, never kept
        const { skip, send } = this.members.get(id);
        if (!ID.test(m.id) || typeof m.iv !== 'string' || m.iv.length !== 16 || !(m.d instanceof Uint8Array) || m.d.length < 20 || m.d.length > 1000) break;
        for (const [who, x] of this.members) if (who !== id && (!m.to || who === m.to) && x.info.app >= 2 && !skip.has(who) && !x.skip.has(id)) x.send({ k: 'trip', by: id, iv: m.iv, d: m.d });
        send({ k: 'got', id: m.id });
        break;
      }
      case 'nudge': { // for a friend who is silent or away
        const { info, skip } = this.members.get(id), to = m.to, now = this.now();
        if (!good(m.id) || !good(to) || to === id || skip.has(to)) break;
        const key = `${id} ${to}`, old = this.nudges.get(key), n = old && now - old.at < NUDGE_WAIT ? old.n : 0;
        if (n < NUDGES) {
          const x = { n: n + 1, at: now }, out = { k: 'nudge', id: m.id, by: id, name: info.name, at: now }, friend = this.members.get(to);
          this.nudges.set(key, x);
          this.keepNudge?.(key, x);
          if (!friend?.skip.has(id)) { this.sendNudge?.(to, out, m.chName); friend?.send(out); }
        }
        this.tellNudges(id, to, n < NUDGES);
        break;
      }
      case 'here': // the answer to a nudge
        if (good(m.to)) this.answered(id, m.to);
        break;
      case 'st': // free, busy, driving, sleeping, and silent mode
        this.members.get(id).info.st = String(m.st || '').slice(0, 10);
        if (typeof m.silent === 'boolean') this.members.get(id).info.silent = m.silent || undefined;
        this.publish();
        break;
      case 're': // heard, or a reaction to a voicemail
        this.members.get(m.to)?.send({ k: 're', id: m.id, t: String(m.t || '').slice(0, 12), by: id });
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

  /** How many nudges are left for this friend, and how long until there are more. */
  tellNudges(id, to, sent, here) {
    const x = this.nudges.get(`${id} ${to}`), left = x ? NUDGES - x.n : NUDGES;
    this.members.get(id)?.send({ k: 'nudges', to, left, wait: left ? 0 : Math.max(0, x.at + NUDGE_WAIT - this.now()), sent, here });
  }

  /** Talking or writing answers every nudge. "I'm here" answers one friend. */
  answered(id, only) {
    for (const key of [...this.nudges.keys()]) {
      const [from, to] = key.split(' ');
      if (to !== id || (only && from !== only)) continue;
      this.nudges.delete(key);
      this.keepNudge?.(key, null);
      if (!only) this.tellNudges(from, id);
    }
    if (only && !this.members.get(id).skip.has(only)) this.tellNudges(only, id, undefined, true);
  }

  relay(from, m, mindBlocks = false, only = null) {
    const skip = this.members.get(from)?.skip;
    for (const [id, member] of this.members) if (id !== from && (!only || id === only) && !(mindBlocks && (skip?.has(id) || member.skip.has(from)))) member.send({ ...m, by: from });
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
      floor: this.floor && { id: this.floor.id, ms: t - this.floor.since, to: this.floor.to },
      turn: this.turn && { id: this.turn.id, ms: this.turn.until - t },
      queue: [...this.queue],
    };
    for (const m of this.members.values()) m.send(state);
  }
}
