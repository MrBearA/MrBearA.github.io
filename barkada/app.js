import { Room, HTTP } from './net.js';
import { Sound } from './sound.js';
import { encode, decode, loudness, bytes, join } from './codec.js';
import { makeKeys, lock, unlock, sha } from './crypt.js';
import { Saver, decodeSaver } from './adpcm.js';
import { Effect, EFFECTS } from './effects.js';
import { Cleaner } from './clean.js';
import { all, get, put, remove, settings } from './store.js';

const WEEK = 7 * 24 * 3600e3, MAX_VOICEMAIL = 60_000;
const $ = (id) => document.getElementById(id);
const code = (n = 20) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');

// ---------- small helpers for drawing ----------
const ICON = {
  mic: 'M12 2.5a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0v-6a3 3 0 0 1 3-3zM5 11.5a7 7 0 0 0 14 0M12 18.5v3', x: 'M6 6l12 12M18 6L6 18',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  replay: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.500', invite: 'M12 5v14M5 12h14', log: 'M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4', signal: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  alert: 'M12 3l9.500 17h-19zM12 10v4M12 17v.01', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  mute: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5', sound: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM16 9a4.200 4.200 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11',
  back: 'M15 5l-7 7 7 7', walk: 'M13 4.500a1.500 1.500 0 1 0 .01 0M9 21l3-6-2.500-3 1-5 3.500 3 3 1M9.500 7.500L7 10v3M12 15l3 2 1 4', wand: 'M5 19L15 9M17 3v4M15 5h4M19 12v3M17.500 13.500h3M8 4v3M6.500 5.500h3', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', pin: 'M12 21s-6.500-6-6.500-11a6.500 6.500 0 0 1 13 0c0 5-6.500 11-6.500 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4', pencil: 'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  tick: 'M5 12.500l4.500 4.500L19 7.500', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14',
};
function icon(name, size = 24) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) s.setAttribute(k, v);
  p.setAttribute('d', ICON[name]);
  s.append(p);
  return s;
}
function h(tag, props = {}, ...kids) {
  const [name, ...classes] = tag.split('.'), e = document.createElement(name || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false)); // text only, never HTML
  return e;
}
const first = (name) => (Array.from(name || '?')[0] || '?').toUpperCase();
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- what this phone remembers ----------
const me = settings.get('me', null) || { id: code(16), name: '' };
let channels = settings.get('channels', []);
let current = settings.get('current', null);
let blocked = new Set(settings.get('blocked', []));
let done = settings.get('done', []); // messages already received by someone
let quiet = settings.get('quiet', false);
let tapMode = settings.get('tap', false); // off = hold the button while you talk
const opt = { vib: true, outside: false, clean: true, saver: false, fx: 'none', ear: false, push: false, ...settings.get('opt', {}) };
let later = settings.get('later', []); // reactions waiting for a connection
const save = () => { settings.set('opt', opt); settings.set('later', later.slice(-100)); settings.set('me', me); settings.set('channels', channels); settings.set('current', current); settings.set('blocked', [...blocked]); settings.set('done', done.slice(-300)); settings.set('quiet', quiet); settings.set('tap', tapMode); };
const channel = () => channels.find((c) => c.code === current) || channels[0];

// An invite link looks like  .../#c=CODE&n=Barkada
let invited = null;
function readInvite(hash = location.hash) {
  const p = new URLSearchParams(hash.replace(/^(#|%23)/, '')), c = p.get('c');
  if (c && /^[a-z0-9]{12,40}$/.test(c)) invited = { code: c, name: (p.get('n') || 'Barkada').trim().slice(0, 20) || 'Barkada', friends: [] };
  if (invited) settings.set('pending', invited); // still there if they install before tapping Start
  else if (!channels.length) invited = settings.get('pending', null);
}
const page = () => (window.BarkadaApp ? 'https://mrbeara.github.io/barkada/' : `${location.origin}${location.pathname}${location.search}`);
const inviteLink = () => `${page()}#c=${channel().code}&n=${encodeURIComponent(channel().name)}`;
const known = () => invited && channels.some((c) => c.code === invited.code);
// ---------- Home Screen ----------
const agent = navigator.userAgent;
const iPhone = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const insideApp = !window.BarkadaApp && /FBAN|FBAV|Messenger|Instagram|Line\/|TikTok|musical_ly/i.test(agent); // these built-in browsers often block the mic
const android = /Android/.test(agent) && !window.BarkadaApp;
const APK = 'https://mrbeara.github.io/barkada/BarkadaTalk.apk';
// Opens the Android app with this invite. If it isn't installed, the phone downloads it instead.
const appLink = () => `intent://join${location.hash}#Intent;scheme=barkada;package=com.bear.barkadatalk;S.browser_fallback_url=${encodeURIComponent(APK)};end`;
const installed = !!window.BarkadaApp || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const native = window.BarkadaApp; // set only inside the Android app
let installPrompt = null, tryHere = false;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; draw(); });
// iPhones save the current address, channel included. Their manifest has no start page, so it stays that way.
if (!window.BarkadaApp) document.head.append(h('link', { rel: 'manifest', href: iPhone ? 'manifest-iphone.json' : 'manifest.json' }));

function joinLink(link) {
  const at = link.indexOf('#');
  invited = null;
  if (at >= 0) readInvite(link.slice(at).trim());
  if (!invited) return say('That isn’t a Barkada Talk link');
  sheet = null;
  if (me.name) return go(invited);
  draw(); // the name popup comes first
}
window.barkadaJoin = joinLink; // the Android app calls this when someone opens an invite

// ---------- live state ----------
const sound = new Sound();
let room = null, status = 'connecting', started = false, inside = false, // inside = looking at a channel, not the list
   starting = false, error = '', wake = null;
let live = { members: [], floor: null, turn: null, queue: [] };
let floorSince = 0, turnUntil = 0, wasMine = false, wasTurn = false;
let recording = null; // { to, chunks, began } while recording a message for one friend
let alert = null;     // an emergency on screen
let heard = [], last = null; // the last live talk, for Replay
let sheet = null, toast = null, toastTimer, inbox = [], playing = null, levelNow = 0;

const friends = () => channel()?.friends || [];
const online = (id) => live.members.some((m) => m.id === id);
const nameOf = (id) => id === '*' ? 'everyone' : live.members.find((m) => m.id === id)?.name || friends().find((f) => f.id === id)?.name || 'Friend';
const fresh = () => inbox.filter((v) => !v.played).length;
function mode() {
  if (!me.name) return 'join';
  if (alert) return 'alert';
  if (recording) return 'rec';
  if (!started || !inside) return 'list';
  if (live.floor?.id === me.id) return 'talk';
  if (live.floor) return live.queue.includes(me.id) ? 'next' : 'hear';
  if (live.turn?.id === me.id) return 'turn';
  return 'idle';
}

// ---------- starting ----------
function setName(name) {
  const clean = name.trim().slice(0, 20), had = me.name;
  if (!clean) return;
  me.name = clean;
  if (!had && !channels.length && !invited) channels.push({ code: code(), name: 'Barkada', friends: [] });
  save();
  if (!had && invited) return go(invited);
  if (started && clean !== had) enter(); // friends see the new name
  if (had) { sheet = null; say(`Your name is now ${clean}`); }
  draw();
}

/** Opens a channel. The first time, this is also the tap that turns on the sound and microphone. */
async function go(c) {
  if (starting) return;
  sheet = null;
  if (!started && !(await begin())) return;
  const same = room && c.code === current;
  if (!channels.some((x) => x.code === c.code)) channels.push(c);
  if (invited?.code === c.code) invited = null;
  current = c.code;
  inside = true;
  save();
  if (same && status !== 'elsewhere') draw(); else enter();
}

async function begin() {
  starting = true;
  error = '';
  draw();
  try {
    await sound.start(onFrame);
    if (!me.pub) Object.assign(me, await makeKeys());
  } catch (e) {
    starting = false;
    error = e.name === 'NotAllowedError' ? 'Allow the microphone for this page, then pick a channel again.' : 'The microphone didn’t start. Reload the page and try again.';
    if (!window.isSecureContext) error = 'Open this page with https:// so the microphone can work.';
    sound.ctx?.close().catch(() => {});
    draw();
    return false;
  }
  started = true;
  starting = false;
  new Cleaner().load().then((c) => { cleaner = c; }, (e) => console.warn('noise cancelling is off', e.message));
  native?.started('Barkada Talk');
  native?.earButton?.(opt.ear);
  await loadInbox();
  stayAwake();
  return true;
}

function enter() {
  room?.close();
  live = { members: [], floor: null, turn: null, queue: [] };
  last = null;
  heard = [];
  wasMine = wasTurn = false;
  sound.record(false);
  sound.liveClear();
  setLevel(0);
  priv = gate = null;
  save();
  watch();
  history.replaceState(null, '', new URL(inviteLink()).hash); // so a Home Screen icon opens this channel
  const mine = (room = new Room({
    code: channel().code, me, blocked: () => blocked,
    onMessage: (m) => { if (room === mine) receive(m); },
    onStatus: (s) => {
      if (room !== mine) return;
      status = s;
      if (s === 'online') { sendWaiting(); if (opt.push) subscribe(false); }
      else { live = { members: [], floor: null, turn: null, queue: [] }; if (!recording) sound.record(false); sound.liveClear(); wasMine = wasTurn = false; }
      draw();
    },
  }));
  draw();
}

async function stayAwake() {
  try { if (document.visibilityState === 'visible') wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
}
document.addEventListener('visibilitychange', () => { if (started && document.visibilityState === 'visible') { sound.wake().catch(() => {}); stayAwake(); } });
document.addEventListener('pointerdown', () => { if (started && sound.ctx?.state !== 'running') sound.wake().catch(() => {}); });
window.addEventListener('online', draw);
window.addEventListener('offline', draw);
window.addEventListener('hashchange', () => { if (/[#&]c=/.test(location.hash)) joinLink(location.hash); });

// ---------- messages from friends ----------
function receive(m) {
  const from = m.by;
  if (from && blocked.has(from) && m.k !== 'ack') return;
  if (m.k === 'state') return onState(m);
  if (m.k === 'audio') return onVoice(from, m);
  if (m.k === 'sig') {
    const text = String(m.t || '').slice(0, 40);
    native?.notify(channel().name, `${nameOf(from)}: ${text}`);
    ping(660, 0.1, 2);
    say(`${nameOf(from)}: ${text}`, null, 7000);
  } else if (m.k === 'snd') onSound(from, m.s);
  else if (m.k === 'loc') onPlace(from, m);
  else if (m.k === 're') onNote(from, m);
  else if (m.k === 'sos') {
    alert = { from };
    recording = null;
    sound.record(false);
    sound.liveClear();
    native?.notify('Emergency', `${nameOf(from)} needs help`);
    siren();
    draw();
  } else if (m.k === 'vm') onVoicemail(m);
  else if (m.k === 'ack' && typeof m.id === 'string') {
    finished(m.id);
    if (sentOne(m.id)) { mark(m.id, 'delivered'); say(`${nameOf(m.by)} got your voicemail`); }
  } else if (m.k === 'got') { remove('carry', m.id).catch(() => {}); mark(m.id, 'sent'); } else if (m.k === 'dup') {
    room.close();
    room = null;
    status = 'elsewhere';
    draw();
  }
}

function onState(m) {
  const before = live, now = performance.now();
  live = { members: Array.isArray(m.members) ? m.members : [], floor: m.floor, turn: m.turn, queue: m.queue || [] };
  if (m.floor) floorSince = now - m.floor.ms;
  if (m.turn) turnUntil = now + m.turn.ms;

  // Remember friends so you can leave a message when they're away.
  for (const p of live.members) {
    if (p.id === me.id) continue;
    const known = friends().find((f) => f.id === p.id);
    if (known) Object.assign(known, { name: p.name, pub: p.pub, v: p.v });
    else channel().friends.push({ id: p.id, name: p.name, pub: p.pub, v: p.v });
  }
  // Someone who switched browsers or reinstalled shows up as a new person. Drop their old entry.
  const here = new Set(live.members.map((p) => p.id)), names = new Set(live.members.filter((p) => p.id !== me.id).map((p) => p.name.toLowerCase()));
  channel().friends = friends().filter((f) => here.has(f.id) || !names.has(f.name.toLowerCase()));
  save();

  if (live.floor?.id === me.id && !wasMine && !wantsFloor) { room?.send({ k: 'stop' }); live.floor = null; } // let go before the turn started
  const mine = live.floor?.id === me.id, hearing = live.floor && !mine;
  if (priv && !online(priv)) { say(`${nameOf(priv)} left, so private talk is off`); priv = null; }
  if (mine && !wasMine) {
    closeGate();
    setSoft(false);
    sound.beep(880);
    freshMic();
    sound.record(true);
    buzz(40);
  }
  if (!mine && wasMine) { wantsFloor = false; lastVoice = now; if (!recording) sound.record(false); setLevel(0); buzz(20); }
  wasMine = mine;

  if (before.floor && before.floor.id !== me.id && before.floor.id !== live.floor?.id) endOfTalk(before.floor);
  if (hearing && before.floor?.id !== live.floor.id) openTalk(live.floor);
  

  const myTurn = live.turn?.id === me.id;
  if (myTurn && !wasTurn) { sound.beep(1040, 0.12, 2); buzz([80, 60, 80]); }
  wasTurn = myTurn;
  if (recording && mine) stopRecording();
  draw();
}

// ---------- hearing friends ----------
// A gate decides when a friend's voice may play out loud:
//   open    now
//   wait    the phone vibrated, it plays quietly in 5 seconds
//   ask     outside mode: only after tapping Listen
//   shut    muted, blocked, or a private talk for someone else
const COLD = 30_000, WARN = 5_000, LOW = 0.3;
let soft = false; // plays quietly until I tap Louder or talk back
function setSoft(on) { soft = on; sound.loud(on ? LOW : 1); }
let gate = null, lastVoice = -COLD;
const canBuzz = !!native?.vibrate || (!!navigator.vibrate && !iPhone);
const discreet = () => opt.outside && !native?.earphones?.(); // with earphones in, nobody else hears it
function ping(hz, length, times) { if (!quiet && !discreet()) sound.beep(hz, length, times); else if (!quiet) buzz([120, 80, 120]); }

function openTalk(floor) {
  heard = [];
  if (gate?.state === 'wait') playGate(gate); // the last talk is still waiting: let it go first
  const now = performance.now(), forMe = !floor.to || floor.to === me.id, cold = now - lastVoice > COLD;
  const g = (gate = { state: 'open', from: floor.id, waiting: [] });
  if (quiet || !forMe || blocked.has(floor.id)) g.state = 'shut';
  else if (discreet()) { g.state = 'ask'; buzz([300, 120, 300]); native?.notify(channel().name, `${nameOf(floor.id)} is talking`); }
  else if (opt.vib && canBuzz && cold) { g.state = 'wait'; setSoft(true); buzz([300, 120, 300]); setTimeout(() => { if (g.state === 'wait') playGate(g); }, WARN); }
  else { if (!opt.vib && soft) setSoft(false); if (!soft) sound.beep(880, 0.08); }
}

/** Lets the voice out, from the start. */
function playGate(g) {
  if (quiet) { g.state = 'shut'; if (g.ended) keepTalk(g.from, g.voice); return draw(); }
  if (g.state === 'ask') setSoft(false); // I asked to hear it
  g.state = 'open';
  if (!soft) sound.beep(880, 0.08);
  g.waiting.forEach((pcm) => sound.live(pcm));
  g.waiting = [];
  if (g.ended) { sound.liveEnd(); if (gate === g) gate = null; }
  draw();
}
function closeGate() { if (gate) gate.state = 'shut'; gate = null; sound.liveClear(); }

function onVoice(from, m) {
  const data = bytes(m.d);
  if (!data || data.length > 4000 || live.floor?.id !== from) return;
  const pcm = m.c === 1 ? decodeSaver(data) : decode(data);
  heard.push(m.c === 1 ? encode(pcm) : data);
  setLevel(loudness(pcm));
  if (!gate || gate.state === 'shut') return;
  if (gate.state !== 'open') { gate.waiting.push(pcm); return; }
  if (quiet || recording || playing) return;
  if (!sound.ready) { sound.wake().catch(() => {}); if (toast?.id !== 'tap') say('Your sound is paused. Tap here to hear.', { label: 'Turn on', run: () => { sound.wake().catch(() => {}); drawSheet(); } }, 20_000, 'tap'); }
  sound.live(pcm);
}

async function keepTalk(from, voice) {
  await put('inbox', { id: code(), ch: channel().code, chName: channel().name, from, name: nameOf(from), at: Date.now(), voice, played: false });
  await loadInbox();
  draw();
}

async function endOfTalk(floor) {
  const from = floor.id, chunks = heard, g = gate;
  setLevel(0);
  sound.liveEnd();
  heard = [];
  lastVoice = performance.now();
  if (g && g.state !== 'wait') gate = null;
  if (!chunks.length || blocked.has(from) || (floor.to && floor.to !== me.id)) return;
  const voice = join(chunks);
  last = { from, voice };
  if (g?.state === 'wait') Object.assign(g, { ended: true, voice });
  else if (g?.state === 'ask') { g.state = 'shut'; await keepTalk(from, voice); say(`${nameOf(from)} talked. It’s in your voice log.`, { label: 'Play', run: () => play(inbox[0].id) }, 8000); }
  else if (quiet || (!g && discreet())) await keepTalk(from, voice);
  else if (!soft) sound.beep(520, 0.08);
  if (floor.to === me.id && priv !== from && g?.state !== 'shut') say(`${nameOf(from)} talked only to you`, { label: 'Reply', run: () => talkTo(from) }, 10_000);
  draw();
}

// ---------- talking ----------
let cleaner = null, effect = new Effect('none'), saver = new Saver(), pieces = [], priv = null; // priv = the friend I'm talking to alone
function freshMic() { effect = new Effect(opt.fx); saver = new Saver(); pieces = []; cleaner?.reset(); }
/** Older versions of the app can't read data saver sound, so it's only used when everyone can. */
const allNew = () => live.members.every((p) => p.id === me.id || p.v >= 2);

function onFrame(raw) {
  const pcm = effect.run(opt.clean && cleaner ? cleaner.run(raw) : raw);
  setLevel(loudness(pcm));
  if (testing) { testing.push(encode(pcm)); testLevel(loudness(pcm)); return; }
  if (recording) {
    recording.chunks.push(encode(pcm));
    if (performance.now() - recording.began >= MAX_VOICEMAIL) stopRecording();
  } else if (live.floor?.id === me.id) {
    if (!opt.saver || !allNew()) return room?.send({ k: 'audio', d: encode(pcm) });
    pieces.push(saver.encode(pcm));
    if (pieces.length === 3) flush();
  }
}
function flush() { if (pieces.length) room?.send({ k: 'audio', c: 1, d: join(pieces) }); pieces = []; }

function talkTo(id) {
  sheet = null;
  priv = priv === id ? null : id;
  say(priv ? `Only ${nameOf(id)} will hear you now` : `Everyone in ${channel().name} will hear you again`);
  draw();
}

const noMic = () => { if (sound.stream) return false; say('This device has no microphone, so you can only listen'); return true; };
let wantsFloor = false, held = null; // held = a finger is on the button: { mode, at, hold }
function touchDown(e) {
  if (e.button) return;
  const m = mode(), hold = !tapMode && (m === 'turn' || (m === 'idle' && !live.turn));
  held = { mode: m, at: performance.now(), hold };
  if (hold) press();
}
function touchUp(e) {
  if (!held) return;
  const h = held, m = mode(), quick = performance.now() - h.at < 350;
  held = null;
  if (!h.hold) { if (e.type === 'pointerup' && e.target.closest?.('#talk') && m === h.mode) press(); return; }
  wantsFloor = false;
  if (m === 'talk') press();
  else if (live.queue.includes(me.id)) room?.send({ k: 'hand', up: false });
  if (quick && sound.stream) say('Hold the button down while you talk');
}
for (const e of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(e, touchUp); // even if the button was redrawn or the finger slid off
document.addEventListener('visibilitychange', () => { if (document.hidden && held?.hold) touchUp({ type: 'hidden' }); });

/** One tap. Also how keyboards and screen readers use the button, whichever way is chosen. */
function press() {
  sound.stopClip();
  if (mode() === 'hear' && gate?.state === 'ask') return playGate(gate);
  if (['idle', 'turn', 'hear'].includes(mode()) && noMic()) return;
  switch (mode()) {
    case 'idle':
    case 'turn':
      if (live.turn && live.turn.id !== me.id) { room?.send({ k: 'hand', up: !live.queue.includes(me.id) }); break; }
      wantsFloor = true;
      room?.send(priv ? { k: 'want', to: priv } : { k: 'want' });
      break;
    case 'talk': wantsFloor = false; sound.record(false); flush(); room?.send({ k: 'stop' }); break;
    case 'hear': room?.send({ k: 'hand', up: true }); break;
    case 'next': room?.send({ k: 'hand', up: false }); break;
    case 'rec': stopRecording(); break;
    case 'alert': alert = null; draw(); break;
  }
}

sound.onStuck = () => say('Your microphone was stuck, so it was restarted. Say that again.');
sound.onChange = () => { if (sound.ready && toast?.id === 'tap') { toast = null; drawSheet(); } };

// ---------- sound check ----------
let checking = null; // { step, heard, played }
async function soundCheck() {
  if (mode() !== 'idle' || noMic()) return;
  await sound.wake().catch(() => {});
  const chunks = (testing = []);
  let loudest = 0;
  checking = { step: 'Say something for 3 seconds…' };
  testLevel = (l) => { loudest = Math.max(loudest, l); };
  drawSheet();
  freshMic();
  sound.record(true);
  await new Promise((r) => setTimeout(r, 3200));
  sound.record(false);
  testing = null;
  setLevel(0);
  const facts = `Sound ${sound.ctx.state}, ${Math.round(sound.ctx.sampleRate / 1000)} kHz. Mic pieces ${chunks.length}, loudest ${Math.round(loudest * 100)}%.`;
  if (!chunks.length) checking = { step: 'No sound came from the microphone.', facts };
  else {
    checking = { step: 'Playing it back. Do you hear yourself?', facts };
    // Goes the same way a friend's voice does.
    sound.liveClear();
    chunks.forEach((c) => sound.live(decode(c)));
    sound.liveEnd();
  }
  drawSheet();
}
let testing = null, testLevel = () => {};

// ---------- messages for one friend ----------
function record(to) {
  if (noMic()) return;
  sheet = null;
  sound.stopClip();
  closeGate();
  freshMic();
  recording = { to, chunks: [], began: performance.now() };
  sound.beep(880);
  setTimeout(() => recording && sound.record(true), 180);
  draw();
}

async function stopRecording(keep = true) {
  const r = recording;
  if (!r) return;
  recording = null;
  sound.record(false);
  setLevel(0);
  sheet = r.to === '*' ? 'log' : { who: r.to };
  draw();
  if (!keep) return;
  const all = r.to === '*', to = friends().filter((f) => f.pub && (all ? !blocked.has(f.id) : f.id === r.to));
  if (r.chunks.length < 10) return say('That was too short, so it wasn’t sent');
  if (!to.length) return say('You need to meet online once first');
  try {
    const voice = join(r.chunks), at = Date.now(), parts = {}, mail = [];
    for (const f of to) {
      const small = opt.saver && f.v >= 2, s = new Saver(), pcm = small && decode(voice);
      const data = small ? join(Array.from({ length: pcm.length / 640 }, (_, i) => s.encode(pcm.subarray(i * 640, i * 640 + 640)))) : voice;
      const id = code(), m = { k: 'vm', id, ch: channel().code, chName: channel().name, from: me.id, name: me.name, to: f.id, at, ...(small && { c: 1 }), ...(await lock(data, f.pub)) };
      await put('carry', m); // stays here until the server has it, even with no internet
      parts[id] = { id: f.id, name: f.name, status: 'waiting' };
      mail.push(m);
    }
    const one = Object.keys(parts)[0];
    await put('inbox', { id: all ? code() : one, mine: true, status: 'waiting', from: r.to, name: all ? 'everyone' : to[0].name, chName: channel().name, at, voice, played: true, parts });
    await loadInbox();
    mail.forEach((m) => room?.send(m));
    draw();
  } catch (e) { console.warn(e); say('The voicemail couldn’t be saved'); }
}

const RANK = ['waiting', 'sent', 'delivered', 'heard'];
const sentOne = (id) => inbox.find((v) => v.mine && (v.id === id || v.parts?.[id]));
/** Moves one of my voicemails along: waiting, sent (the server has it), delivered, heard. */
async function mark(id, state) {
  const v = sentOne(id), part = v?.parts?.[id];
  if (!v || RANK.indexOf(state) <= RANK.indexOf(part ? part.status : v.status)) return;
  if (part) part.status = state;
  if (!part || Object.keys(v.parts).length === 1) v.status = state;
  drawSheet();
  await put('inbox', v);
}
function progress(v) {
  const parts = Object.values(v.parts || {});
  if (parts.length < 2) return { waiting: 'Waiting for internet', sent: 'Sent', delivered: 'Delivered', heard: 'Heard' }[v.status];
  const n = (st) => parts.filter((x) => RANK.indexOf(x.status) >= RANK.indexOf(st)).length;
  if (n('heard')) return `Heard by ${n('heard')} of ${parts.length}`;
  if (n('delivered')) return `Delivered to ${n('delivered')} of ${parts.length}`;
  return n('sent') === parts.length ? `Sent to ${parts.length} friends` : 'Waiting for internet';
}

// ---------- heard, and reactions ----------
const FACES = ['😂', '❤️', '👍', '😮', '😢'];
function note(m) { later.push(m); save(); sendNotes(); }
function sendNotes() { if (status === 'online' && room) { later.filter((m) => m.ch === current).forEach(({ ch, ...m }) => room.send(m)); later = later.filter((m) => m.ch !== current); save(); } }
async function react(v, face) {
  v.my = v.my === face ? null : face;
  await put('inbox', v);
  note({ k: 're', ch: v.ch, id: v.id, to: v.from, t: v.my || 'none' });
  draw();
}
async function onNote(from, m) {
  const v = sentOne(m.id), who = v && (v.parts?.[m.id]?.id || v.from);
  if (!v || who !== from) return;
  if (m.t === 'heard') return mark(m.id, 'heard');
  v.re = { ...v.re };
  if (FACES.includes(m.t)) v.re[nameOf(from)] = m.t; else delete v.re[nameOf(from)];
  await put('inbox', v);
  if (FACES.includes(m.t)) { say(`${nameOf(from)} reacted ${m.t} to your voicemail`); native?.notify(nameOf(from), `Reacted ${m.t} to your voicemail`); }
  drawSheet();
}

/** The log with one friend, newest first. A friend who reinstalled keeps the same log. */
const samePerson = (v, f) => v.from === f.id || v.name.toLowerCase() === f.name.toLowerCase();
const logWith = (f) => inbox.filter((v) => samePerson(v, f));

async function onVoicemail(m) {
  if (typeof m.id !== 'string' || typeof m.to !== 'string' || !bytes(m.d) || bytes(m.d).length > 1_000_000 || m.ch !== channel().code) return;
  const clean = { k: 'vm', id: m.id, ch: m.ch, chName: String(m.chName || '').slice(0, 20), from: String(m.from), name: String(m.name || 'Friend').slice(0, 20), to: m.to, at: +m.at || Date.now(), iv: String(m.iv), epk: String(m.epk), c: m.c, d: bytes(m.d).slice() };
  if (m.to !== me.id) return;
  room?.send({ k: 'ack', id: m.id });
  if (done.includes(m.id) || blocked.has(clean.from) || (await get('inbox', m.id))) return;
  finished(m.id);
  try {
    const plain = await unlock(clean, me.priv), voice = clean.c === 1 ? encode(decodeSaver(plain)) : plain;
    await put('inbox', { id: m.id, ch: clean.ch, chName: clean.chName, from: clean.from, name: clean.name, at: clean.at, voice, played: false, vm: true });
    await loadInbox();
    ping(740, 0.1, 3);
    buzz([60, 60, 60]);
    native?.notify(`Hey! ${clean.name} sent you a voicemail`, `${when(clean.at)} in ${clean.chName}. Tap to listen.`);
    if (sheet?.who !== clean.from) say(`Hey! ${clean.name} sent you a voicemail`, { label: 'Play', run: () => { sheet = { who: clean.from }; draw(); play(m.id); } }, 12_000);
    draw();
  } catch { console.warn('a message could not be opened'); }
}

function finished(id) {
  if (!done.includes(id)) done.push(id);
  save();
  remove('carry', id).catch(() => {});
}

/** Send any messages recorded while there was no connection. */
async function sendWaiting() {
  for (const m of await all('carry')) if (m.ch === current) room?.send(m);
  sendNotes();
}

async function loadInbox() { inbox = (await all('inbox')).sort((a, b) => b.at - a.at); }

async function play(id) {
  if (playing?.id === id) { sound.stopClip(); return; }
  const v = inbox.find((x) => x.id === id);
  if (!v || recording) return;
  if (gate?.state !== 'wait') closeGate();
  sound.play(bytes(v.voice), (at) => { playing = at === null ? null : { id, at };
    const bar = document.querySelector('.progress i');
    if (playing && bar) bar.style.width = `${at * 100}%`; else drawSheet(); // don't redraw buttons while someone may be tapping them
  });
  playing = { id, at: 0 };
  if (!v.played) { v.played = true; await put('inbox', v); if (v.vm) note({ k: 're', ch: v.ch, id: v.id, to: v.from, t: 'heard' }); }
  draw();
}

function replay() {
  if (playing?.id === 'replay') return sound.stopClip();
  sound.play(last.voice, (at) => { const was = !!playing; playing = at === null ? null : { id: 'replay', at }; if (was !== !!playing) draw(); });
  playing = { id: 'replay', at: 0 };
  draw();
}

// ---------- signals, emergency, toasts ----------
const SIGNALS = ['On my way', 'Wait for me', 'Where are you?', 'I’m here', 'Yes', 'No'];
function signal(t) {
  sheet = null;
  if (status !== 'online') say('No connection, so it wasn’t sent');
  else { room.send({ k: 'sig', t }); say(live.members.length > 1 ? `“${t}” sent` : 'Nobody else is online yet'); }
  draw();
}
const SOUNDS = [['horn', 'Air horn'], ['badum', 'Ba dum tss'], ['fail', 'Sad trombone'], ['clap', 'Applause'], ['door', 'Doorbell'], ['cricket', 'Crickets']];
const loaded = {};
let soundAt = -9e9, heardSoundAt = -9e9;
async function playSound(id) { loaded[id] ??= new Uint8Array(await (await fetch(`sounds/${id}.bin`)).arrayBuffer()); sound.fx(loaded[id]); }
function sendSound([id, name]) {
  if (status !== 'online') return say('No connection, so it wasn’t sent');
  if (performance.now() - soundAt < 3000) return say('Wait a moment before the next sound');
  soundAt = performance.now();
  room.send({ k: 'snd', s: id });
  playSound(id).catch(() => {});
  say(live.members.length > 1 ? `${name} sent` : 'Nobody else is online yet');
}
function onSound(from, id) {
  const known = SOUNDS.find(([x]) => x === id);
  if (!known || performance.now() - heardSoundAt < 2000) return;
  heardSoundAt = performance.now();
  if (!quiet && !discreet()) playSound(id).catch(() => {}); else if (!quiet) buzz(120);
  say(`${nameOf(from)}: ${known[1]}`);
}

const places = {}; // where friends said they are. Only kept while the app is open.
const mapLink = (p) => `https://www.google.com/maps?q=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
const openMap = (p) => { if (native) location.href = mapLink(p); else window.open(mapLink(p), '_blank', 'noopener'); };
function onPlace(from, m) {
  if (!(Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180)) return;
  places[from] = { lat: +m.lat, lon: +m.lon, at: Date.now() };
  ping(660, 0.1, 2);
  native?.notify(channel().name, `${nameOf(from)} sent their location`);
  say(`${nameOf(from)} sent their location`, { label: 'Open map', run: () => openMap(places[from]) }, 15_000);
}
function sendPlace() {
  ask = null;
  sheet = null;
  if (status !== 'online') return say('No connection, so it wasn’t sent');
  if (!navigator.geolocation) return say('This device can’t share a location');
  say('Finding where you are…', null, 15_000);
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { room?.send({ k: 'loc', lat: coords.latitude, lon: coords.longitude }); say(live.members.length > 1 ? 'Location sent' : 'Nobody else is online yet'); draw(); },
    (e) => say(e.code === 1 ? 'Allow location for this app, then try again' : 'Your location couldn’t be found. Try again outside.'),
    { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });
}

const STATUS = [['free', 'Free'], ['busy', 'Busy'], ['driving', 'Driving'], ['sleeping', 'Sleeping']];
const statusOf = (id) => STATUS.find(([k]) => k !== 'free' && k === live.members.find((p) => p.id === id)?.st)?.[1];
function setStatus(k) { me.st = k; save(); room?.send({ k: 'st', st: k }); draw(); }

// ---------- notifications while the app is closed ----------
const canPush = !native && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function subscribe(asked) {
  try {
    if (asked && (await Notification.requestPermission()) !== 'granted') { opt.push = false; save(); draw(); return say('Notifications are blocked. Allow them for Barkada Talk in your phone’s settings.'); }
    if (Notification.permission !== 'granted') { opt.push = false; save(); return; }
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: await (await fetch(`${HTTP}/push-key`)).text() }));
    opt.push = true;
    save();
    room?.send({ k: 'push', sub: sub.toJSON() });
    if (asked) say('Notifications are on, even when the app is closed');
  } catch (e) { console.warn(e); if (asked) say('Notifications couldn’t be turned on. Try again.'); }
  draw();
}
function togglePush() { if (opt.push) { opt.push = false; save(); room?.send({ k: 'push', sub: null }); draw(); } else subscribe(true); }
/** The Android app checks these channels for voicemail while it is closed. */
async function watch() { if (native?.watch) native.watch(JSON.stringify({ id: me.id, url: HTTP, rooms: await Promise.all(channels.map(async (c) => ({ room: await sha(c.code + ':channel'), name: c.name }))) })); }
window.barkadaEar = () => { if (started && inside && !held) press(); }; // the earphone button, from the Android app

let sosTimer, sosHeld = false;
function sosDown(e) {
  if (e.repeat || (e.key && e.key !== 'Enter' && e.key !== ' ')) return;
  sosHeld = false;
  clearTimeout(sosTimer);
  sosTimer = setTimeout(() => {
    sosHeld = true;
    if (status !== 'online') return say('No connection, so the alert wasn’t sent');
    room.send({ k: 'sos' });
    alert = { from: me.id, count: live.members.length - 1 };
    buzz(300);
    draw();
  }, 2000);
}
function sosUp(e) { if (e.type === 'keyup' && e.key !== 'Enter' && e.key !== ' ') return; clearTimeout(sosTimer); if (!sosHeld && e.type !== 'pointerleave') say('Hold Emergency for 2 seconds to alert your channel'); }
for (const e of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(e, () => clearTimeout(sosTimer)); // even if the button was redrawn mid-press
function siren() {
  if (!alert || alert.from === me.id) return;
  sound.beep(980, 0.25, 2);
  buzz([300, 100, 300]);
  setTimeout(siren, 1200);
}
const buzz = (p) => { if (native?.vibrate) native.vibrate(JSON.stringify([].concat(p))); else navigator.vibrate?.(p); };
function say(text, action = null, ms = 3200, id = null) {
  toast = { text, action, id };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast = null; drawSheet(); }, ms);
  drawSheet();
}

// ---------- channels ----------
function create(name) { const c = { code: code(), name: name.trim().slice(0, 20), friends: [] }; go(c).then(() => { if (inside) { sheet = 'invite'; draw(); } }); }
function leave() {
  const gone = channel();
  channels = channels.filter((c) => c !== gone);
  if (!channels.length) channels.push({ code: code(), name: 'Barkada', friends: [] });
  current = channels[0].code;
  room?.send({ k: 'push', sub: null });
  sheet = null;
  inside = false;
  enter();
  say(`You left ${gone.name}`);
}
async function invite() {
  if (native) return native.share(`Talk with me in ${channel().name} on Barkada Talk: ${inviteLink()}`);
  try { if (navigator.share) return await navigator.share({ title: 'Barkada Talk', text: `Talk with me in ${channel().name}`, url: inviteLink() }); } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(inviteLink()); say('Link copied. Send it to your friend.'); } catch { say('Copy the link from the box'); }
}

// ---------- drawing ----------
function setLevel(target) {
  levelNow += (target - levelNow) * (target > levelNow ? 0.6 : 0.25);
  if (!target) levelNow = 0;
  document.documentElement.style.setProperty('--level', levelNow.toFixed(3));
}

function draw() {
  const m = mode();
  document.body.dataset.mode = m;
  const color = getComputedStyle(document.body).getPropertyValue('--bg').trim();
  document.querySelector('meta[name=theme-color]').content = color;
  const focus = document.activeElement?.id;
  $('app').replaceChildren(...(m === 'join' ? drawJoin() : m === 'list' ? drawList() : drawTalk(m)));
  if (focus) $(focus)?.focus({ preventScroll: true });
  drawSheet();
}

function drawJoin() {
  // Messenger and similar apps have their own little browser. Starting there makes a second "you",
  // so send people to their real browser first.
  if (insideApp && !tryHere) {
    const link = location.href, copy = async () => { try { await navigator.clipboard.writeText(link); say('Link copied. Paste it in your browser.'); } catch { say('Press and hold the link to copy it'); } };
    return [h('div.join', {},
      h('h1', {}, 'One more step'),
      h('p', {}, iPhone ? 'Messenger can’t run this well. Copy the link, open Safari, and paste it there.' : 'Messenger can’t run this well. Use the app, or open it in Chrome.'),
      android && h('a.big', { href: appLink() }, 'Open in the app'),
      !iPhone && h('a.line2.center', { href: `intent://${link.replace(/^https?:\/\//, '')}#Intent;scheme=https;package=com.android.chrome;end` }, 'Open in Chrome'),
      h(iPhone ? 'button.big' : 'button.line2', { id: 'copy', onclick: copy }, 'Copy the link'),
      h('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Link', onfocus: (e) => e.target.select() }),
      h('button', { id: 'here', style: 'min-height:44px;text-decoration:underline', onclick: () => { tryHere = true; draw(); } }, 'Try it here anyway'))];
  }
  const field = h('input', { type: 'text', id: 'name', maxlength: 20, autocomplete: 'given-name', placeholder: 'Your name', 'aria-label': 'Your name' });
  const submit = (e) => { e.preventDefault(); if (field.value.trim()) setName(field.value); else field.focus(); };
  return [h('form.join.card', { onsubmit: submit, role: 'dialog', 'aria-label': 'Your name' },
    h('h1', {}, invited ? `Join ${invited.name}` : 'What’s your name?'),
    h('p', {}, 'Your friends will see this. You can change it later in Settings.'),
    field,
    h('button.big', { type: 'submit' }, 'Continue'))];
}

function drawList() {
  const rows = invited && !known() ? [invited, ...channels] : channels;
  return [
    h('div.top', {}, h('h1.title', {}, 'Channels'), h('button.x', { id: 'nt', 'aria-label': 'Settings', onclick: () => open('settings') }, icon('settings', 26))),
    h('p.hello', {}, starting ? 'Starting…' : `Hi ${me.name}. Pick a channel to start talking.`),
    error && h('p.error', { role: 'alert' }, error),
    h('div.list', {}, rows.map((c) => h('button.row.on', { disabled: starting, onclick: () => go(c) }, h('span.face', {}, first(c.name)),
      h('div', {}, h('strong', {}, c === invited ? `Join ${c.name}` : c.name), h('small', {}, c === invited ? 'You were invited' : started && c.code === current ? 'You’re connected here' : !c.friends.length ? 'No friends yet' : c.friends.length === 1 ? '1 friend' : `${c.friends.length} friends`))))),
    h('div.under', {},
      h('button.big', { id: 'new', onclick: () => open('new') }, icon('invite', 22), 'Make a channel'),
      h('button.line2', { id: 'paste', onclick: () => open('paste') }, 'Join with a link'),
      android && h('a.line2.center', { href: appLink() }, invited ? 'Open in the Android app' : 'Get the Android app'),
      !android && !installed && h('button.line2', { id: 'get', onclick: () => open('install') }, 'Put it on my Home Screen'))];
}

function hearing() {
  const n = nameOf(live.floor.id), to = live.floor.to;
  if (to && to !== me.id) return [`${n} is talking privately`, 'Raise your hand to talk next'];
  const title = to ? `${n} is talking only to you` : `${n} is talking`;
  if (quiet) return [title, 'Muted, saved in your voice log'];
  if (gate?.state === 'wait') return [title, 'Playing quietly in 5 seconds. Tap Mute to stop it.'];
  if (gate?.state === 'ask') return [title, 'Outside mode. Tap Listen to hear it.'];
  return [title, soft ? 'Playing quietly' : 'Want to talk next? Raise your hand'];
}

function words(m) {
  const others = live.members.filter((p) => p.id !== me.id);
  const secs = () => `${clock(performance.now() - floorSince)} of 1:00`;
  switch (m) {
    case 'talk': return [priv ? `Talking only to ${nameOf(priv)}` : 'You’re talking', secs()];
    case 'rec': return [`Voicemail for ${nameOf(recording.to)}`, `${clock(performance.now() - recording.began)} of 1:00`];
    case 'hear': return blocked.has(live.floor.id) ? ['Someone is talking', 'You blocked this person'] : [...hearing()];
    case 'next': { const place = live.queue.indexOf(me.id); return [place ? `${place} ahead of you` : 'You’re next', `${nameOf(live.floor.id)} can see your hand`]; }
    case 'turn': return ['Your turn', `${tapMode ? 'Tap' : 'Hold'} within ${Math.max(1, Math.ceil((turnUntil - performance.now()) / 1000))} seconds`];
    case 'alert': return alert.from === me.id ? ['Alert sent', `To ${alert.count === 1 ? '1 friend' : alert.count + ' friends'} online. This does not call 911.`] : [`${nameOf(alert.from)} needs help`, 'Talk to them or call them now. This does not call 911.'];
  }
  if (status === 'elsewhere') return ['Open in another tab', 'Close this one, or reload it to talk here'];
  if (status !== 'online') return navigator.onLine ? ['Connecting…', 'This can take a few seconds'] : ['No internet', 'Tap a friend to record a voicemail. It sends when you’re back.'];
  if (live.turn) return [`${nameOf(live.turn.id)}’s turn`, 'They have a few seconds to talk'];
  if (!others.length) return ['Nobody else is here yet', friends().length ? 'Tap a friend to send a voicemail' : 'Tap Invite and send the link'];
  if (priv) return [`Private with ${nameOf(priv)}`, `Only ${nameOf(priv)} will hear you`];
  if (opt.outside && !quiet) return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, 'Outside mode. Your phone only vibrates.'];
  return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, quiet ? 'Muted. Talk is saved in your voice log' : tapMode ? 'Tap Talk, they hear you anywhere' : 'Hold the button and talk'];
}

function drawTalk(m) {
  const calm = m === 'idle', loud = m === 'talk' || m === 'rec' || m === 'hear' || m === 'next';
  const people = [...friends()].sort((a, b) => online(b.id) - online(a.id)).slice(0, 8);
  const button = { idle: ['mic', live.turn ? (live.queue.includes(me.id) ? 'Lower hand' : 'Raise hand') : tapMode ? 'Talk' : 'Hold to talk'], turn: ['mic', tapMode ? 'Talk' : 'Hold to talk'], talk: [null, tapMode ? 'Stop' : 'Let go to stop'], rec: [null, 'Send'], hear: [null, 'Raise hand'], next: [null, 'Lower hand'], alert: ['x', 'Close'] }[m];
  if (m === 'hear' && gate?.state === 'ask') button.splice(0, 2, 'sound', 'Listen');
  const [title, sub] = words(m);
  const bars = () => h('div.bars', { 'aria-hidden': 'true' }, [0.45, 0.75, 1, 0.75, 0.45].map((k) => h('i', { style: `--k:${k}` })));
  const nav = (name, label, props) => h('button', { type: 'button', ...props }, icon(name), label, name === 'log' && fresh() ? h('em', { 'aria-label': `${fresh()} new` }, String(fresh())) : null);
  return [
    h('div.top', {},
      h('h1', {}, h('button.channel', { id: 'ch', disabled: !(calm || m === 'hear'), 'aria-label': `${channel().name}, back to channels`, onclick: () => { inside = false; draw(); } }, icon('back', 24), h('span', {}, channel().name))),
      h('div.right', {}, h('span.pill', {}, status === 'online' ? 'Online' : navigator.onLine ? 'Connecting' : 'No internet'), calm && h('button.x', { id: 'nt', 'aria-label': 'Settings', onclick: () => open('settings') }, icon('settings', 26)))),
    h('div.tools', {},
      m === 'rec' && h('button.chip', { id: 'cancel', onclick: () => stopRecording(false) }, icon('x', 20), 'Cancel'),
      (m === 'hear' || m === 'next') && gate?.state === 'open' && soft && h('button.chip.full', { id: 'louder', onclick: () => { setSoft(false); draw(); } }, icon('sound', 20), 'Louder'),
      (m === 'hear' || m === 'next') && gate && gate.state !== 'shut' && gate.state !== 'ask' && h('button.chip', { id: 'nm', onclick: toggleMute }, icon('mute', 20), 'Mute'),
      calm && [
        priv && h('button.chip.full', { id: 'priv', 'aria-label': `Stop private talk with ${nameOf(priv)}`, onclick: () => talkTo(priv) }, icon('x', 20), `Private: ${nameOf(priv)}`),
        last && !blocked.has(last.from) && h('button.chip', { id: 'rep', onclick: replay }, icon(playing?.id === 'replay' ? 'pause' : 'replay', 20), `${playing?.id === 'replay' ? 'Playing' : 'Replay'} ${nameOf(last.from)}`),
        h('button.chip', { id: 'inv', onclick: () => open('invite') }, icon('invite', 20), 'Invite'),
        h('button.chip' + (opt.outside ? '.full' : ''), { id: 'out', 'aria-pressed': String(opt.outside), onclick: toggleOutside }, icon('walk', 20), 'Outside'),
        h('button.chip' + (opt.fx === 'none' ? '' : '.full'), { id: 'fx', onclick: () => open('fx') }, icon('wand', 20), opt.fx === 'none' ? 'Voice' : EFFECTS.find(([k]) => k === opt.fx)?.[1])]),
    h('div.stage', {},
      h('div.ring'),
      loud && [h('div.halo.a'), h('div.halo.b')],
      people.map((f, i) => {
        const a = (i / Math.max(people.length, 1)) * 2 * Math.PI - (people.length === 1 ? Math.PI / 2 : 0.75 * Math.PI);
        const cls = [online(f.id) ? '' : '.away', blocked.has(f.id) ? '.blocked' : '', live.floor?.id === f.id && !blocked.has(f.id) ? '.loud' : '', live.queue.includes(f.id) ? '.hand' : ''].join('');
        return h('button.friend' + cls, { id: 'f' + f.id, disabled: !calm && m !== 'hear', style: `left:${50 + 50 * Math.cos(a)}%;top:${50 + 50 * Math.sin(a)}%;opacity:${blocked.has(f.id) ? 0.45 : 1}`, 'aria-label': `${f.name}, ${blocked.has(f.id) ? 'blocked' : online(f.id) ? statusOf(f.id) || 'online' : 'away'}`, onclick: () => open({ who: f.id }) },
          h('span.face', {}, first(f.name)), h('b', {}, f.name), statusOf(f.id) && h('small', {}, statusOf(f.id)));
      }),
      h('button.talk' + (m === 'hear' ? '.line' : ''), { id: 'talk', disabled: calm && status !== 'online', onpointerdown: touchDown, onclick: (e) => { if (!e.detail) press(); }, oncontextmenu: (e) => e.preventDefault() }, button[0] ? icon(button[0], 50) : bars(), button[1])),
    h('div.words', { id: 'words', 'aria-live': 'polite' }, h('h2', {}, title), h('p', { id: 'sub' }, sub)),
    h('nav', { 'aria-label': 'Main' }, calm && [
      nav(quiet ? 'mute' : 'sound', quiet ? 'Unmute' : 'Mute', { id: 'nm', 'aria-pressed': String(quiet), onclick: toggleMute }),
      nav('log', 'Voice log', { id: 'nv', onclick: () => open('log') }),
      nav('signal', 'Signals', { id: 'ns', onclick: () => open('signals') }),
      nav('alert', 'Emergency', { id: 'ne', 'aria-label': 'Emergency, hold for 2 seconds', onpointerdown: sosDown, onpointerup: sosUp, onpointerleave: sosUp, onkeydown: sosDown, onkeyup: sosUp, oncontextmenu: (e) => e.preventDefault() })]),
  ];
}

const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function entry(v) {
  const on = playing?.id === v.id, plain = `${v.mine ? 'To' : 'From'} ${v.name}`;
  return h('div.row' + (v.played ? '' : '.new') + (v.mine ? '.mine' : ''), {},
    h('button.face', { id: 'p' + v.id, 'aria-label': on ? 'Stop' : `Play ${v.title || plain}`, onclick: () => play(v.id) }, icon(on ? 'pause' : 'play', 22)),
    h('div', {}, h('strong', {}, v.title || plain), v.title && h('small', {}, plain), h('small', {}, `${when(v.at)}, ${clock(bytes(v.voice).length / 16)}${v.mine ? `. ${progress(v)}` : ''}`), v.re && Object.keys(v.re).length > 0 && h('small.re', {}, Object.entries(v.re).map(([n, f]) => `${f} ${n}`).join('  ')), v.vm && h('button.mini', { id: 'e' + v.id, 'aria-label': v.my ? `You reacted ${v.my}. Change it` : 'React', onclick: () => { ask = { react: true, v }; drawSheet(); } }, v.my || 'React'), on && h('div.progress', {}, h('i', { style: `width:${playing.at * 100}%` }))),
    h('button.act', { id: 'r' + v.id, 'aria-label': `Rename ${v.title || plain}`, onclick: () => { ask = { rename: true, v }; drawSheet(); $('title')?.focus(); } }, icon('pencil', 21)),
    h('button.act', { id: 'd' + v.id, 'aria-label': `Delete ${v.title || plain}`, onclick: () => { ask = { v }; drawSheet(); } }, icon('trash', 21)));
}

let ask = null; // the small popup for renaming or deleting one voicemail
function drawAsk() {
  const { v, rename } = ask, close = () => { ask = null; drawSheet(); };
  const box = (label, ...kids) => [h('div.shade.over', { onclick: close }), h('div.ask', { role: 'dialog', 'aria-label': label }, h('h2', {}, label), kids)];
  if (ask.react) return box(`React to ${v.name}`, h('div.faces', {}, FACES.map((f) => h('button' + (v.my === f ? '.on' : ''), { 'aria-label': f, onclick: () => { ask = null; react(v, f); } }, f))));
  if (ask.place) return box('Send your location?', h('p', {}, `Everyone online in ${channel().name} will see where you are right now. It’s sent once and doesn’t follow you.`), h('div.two', {}, h('button.line2', { id: 'no', onclick: close }, 'Cancel'), h('button.big', { id: 'yes', onclick: sendPlace }, 'Send')));
  const finish = async (e) => {
    e.preventDefault();
    if (rename) { v.title = $('title').value.trim().slice(0, 40); await put('inbox', v); }
    else { if (playing?.id === v.id) sound.stopClip(); await remove('inbox', v.id); await loadInbox(); }
    ask = null;
    draw();
  };
  const two = (label, cls) => h('div.two', {}, h('button.line2', { type: 'button', id: 'no', onclick: close }, 'Cancel'), h('button.big' + cls, { type: 'submit', id: 'yes' }, label));
  return [h('div.shade.over', { onclick: close }), h('form.ask', { role: 'alertdialog', 'aria-label': rename ? 'Rename voicemail' : 'Delete voicemail', onsubmit: finish },
    h('h2', {}, rename ? 'Rename voicemail' : 'Are you sure you want to delete this voicemail?'),
    rename ? h('input', { type: 'text', id: 'title', maxlength: 40, value: v.title || '', placeholder: `${v.mine ? 'To' : 'From'} ${v.name}`, 'aria-label': 'Voicemail name' }) : h('p', {}, `${v.title || v.name}, ${when(v.at)}. It’s only deleted from your phone.`),
    two(rename ? 'Save' : 'Delete', rename ? '' : '.danger'))];
}

function toggleOutside() { opt.outside = !opt.outside; save(); say(opt.outside ? 'Outside mode is on. Your phone only vibrates until you tap Listen.' : 'Outside mode is off'); draw(); }
function toggleMute() { quiet = !quiet; if (quiet) sound.liveClear(); save(); say(quiet ? 'Muted. Live talk is saved in your voice log. Emergencies still sound.' : 'Sound is on'); draw(); }

function open(s) { sheet = s; sure = false; ask = null; checking = null; draw(); }
let sure = false;
function drawSheet() {
  const box = $('sheet'), focus = document.activeElement?.id, typed = $('newname')?.value, typedTitle = $('title')?.value;
  const kids = [];
  if (sheet && me.name) {
    const [title, body] = sheetBody();
    kids.push(h('div.shade', { onclick: () => open(null) }), h('section.sheet', { role: 'dialog', 'aria-label': title }, h('header', {}, h('h2', {}, title), h('button.x', { id: 'close', 'aria-label': 'Close', onclick: () => open(null) }, icon('x'))), body));
  }
  if (ask) kids.push(...drawAsk());
  if (toast) kids.push(h('div.toast', { role: 'status' }, h('span', {}, toast.text), toast.action && h('button', { onclick: () => { const run = toast.action.run; toast = null; run(); } }, toast.action.label)));
  const scroll = box.querySelector('.sheet')?.scrollTop;
  box.replaceChildren(...kids);
  if (scroll) box.querySelector('.sheet')?.scrollTo(0, scroll);
  if (typed && $('newname')) $('newname').value = typed;
  if (typedTitle !== undefined && $('title')) $('title').value = typedTitle;
  if (focus && box.contains($(focus))) $(focus).focus({ preventScroll: true });
}

const toggle = (id, on, name, about, run) => h('button.switch', { id: 's-' + id, role: 'switch', 'aria-checked': String(on), onclick: run }, h('span', {}, name, h('small', {}, about)), h('i'));
function flip(k) { opt[k] = !opt[k]; save(); draw(); }
const checkWords = () => checking && h('p', { role: 'status', id: 'checked' }, h('strong', {}, checking.step), checking.facts && h('span', { style: 'display:block;color:#4A4C55' }, checking.facts));

function sheetBody() {
  if (sheet.who) {
    const known = friends().find((x) => x.id === sheet.who), f = known || inbox.find((v) => v.from === sheet.who) && { id: sheet.who, name: inbox.find((v) => v.from === sheet.who).name }, b = blocked.has(sheet.who);
    if (!f) return ['Friend', []];
    const log = logWith(f);
    return [f.name, [h('p', {}, b ? 'Blocked. You can’t hear each other.' : !known ? 'Not in this channel' : online(f.id) ? `Online now${statusOf(f.id) ? `. ${statusOf(f.id)}` : ''}` : 'Away. They’ll get your voicemail when they open the app.'),
      known && !b && online(f.id) && h('button.big', { id: 'ptalk', onclick: () => talkTo(f.id) }, icon('lock', 22), priv === f.id ? 'Stop private talk' : 'Talk privately'),
      places[f.id] && h('button.line2', { onclick: () => openMap(places[f.id]) }, `Open their location, ${when(places[f.id].at)}`),
      known && !b && h(online(f.id) ? 'button.line2.center' : 'button.big', { id: 'vmto', onclick: () => record(f.id) }, icon('mic', 22), 'Record a voicemail'),
      log.length ? h('div.log', {}, log.slice(0, 50).map(entry)) : !b && h('p.dim', {}, 'Your voicemails to each other show here. Play them anytime.'),
      known && h('button.line2', { onclick: () => { b ? blocked.delete(f.id) : blocked.add(f.id); save(); room?.sendBlocked(); sheet = null; say(b ? `${f.name} is unblocked` : `${f.name} is blocked`); draw(); } }, b ? 'Unblock' : 'Block')]];
  }
  switch (sheet) {
    case 'paste': return ['Join with a link', [h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); joinLink($('newname').value); } },
      h('input', { type: 'text', id: 'newname', placeholder: 'Paste your friend’s link', 'aria-label': 'Friend’s link', autocomplete: 'off' }), h('button.big', { type: 'submit' }, 'Join'))]];
    case 'install': return ['Put it on your phone', [
      installPrompt ? h('button.big', { onclick: async () => { const p = installPrompt; installPrompt = null; sheet = null; await p.prompt(); draw(); } }, 'Install') :
        h('ol', {}, (iPhone ? ['Open this page in Safari.', 'Tap the Share button, the square with an arrow. You may need to tap the three dots first.', 'Scroll down and tap Add to Home Screen, then Add.'] : ['Open this page in Chrome.', 'Tap the three dots at the top right.', 'Tap Add to Home screen or Install app.']).map((t) => h('li', {}, t))),
      h('p', {}, iPhone ? 'Then open it from the new icon and type your name there.' : 'Then open it from the new icon.')]];
    case 'new': return ['Make a channel', [h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); const v = $('newname').value; if (v.trim()) create(v); } },
      h('input', { type: 'text', id: 'newname', maxlength: 20, placeholder: 'Channel name', 'aria-label': 'Channel name' }), h('button.big', { type: 'submit' }, 'Make it'))]];
    case 'invite': { const qr = qrcode(0, 'M'); qr.addData(inviteLink()); qr.make(); const n = qr.getModuleCount();
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Invite QR code'); p.setAttribute('d', d); s.append(p);
      return [`Invite to ${channel().name}`, [h('p', {}, 'Only send this to people you trust. Anyone with the link can join and listen.'), h('div.qr', {}, s), h('button.big', { id: 'share', onclick: invite }, 'Send the link'), h('input', { type: 'text', id: 'link', readonly: true, value: inviteLink(), 'aria-label': 'Invite link', onfocus: (e) => e.target.select() })]]; }
    case 'signals': return ['Quick signals', [h('p', {}, `One tap sends it to everyone in ${channel().name}.`), h('div.two', {}, SIGNALS.map((t) => h('button.sig', { onclick: () => signal(t) }, t))),
      h('h3', {}, 'Fun sounds'), h('div.two', {}, SOUNDS.map((x) => h('button.sig.low', { onclick: () => sendSound(x) }, x[1]))),
      h('button.line2.center', { id: 'place', onclick: () => { ask = { place: true }; drawSheet(); } }, icon('pin', 22), 'Send my location')]];
    case 'fx': return ['Your voice', [h('p', {}, 'Friends hear you like this, live and in voicemail.'), h('div.two', {}, EFFECTS.map(([k, name]) => h('button.sig' + (opt.fx === k ? '.pick' : ''), { 'aria-pressed': String(opt.fx === k), onclick: () => { opt.fx = k; save(); draw(); } }, name))),
      h('button.line2', { id: 'check', onclick: soundCheck }, 'Try it on myself'), checkWords()]];
    case 'log': return ['Voice log', [friends().some((f) => f.pub && !blocked.has(f.id)) && inside && h('button.big', { id: 'vmall', onclick: () => record('*') }, icon('mic', 22), 'Record for everyone'), inbox.length ? h('div.log', {}, inbox.slice(0, 200).map(entry)) : h('p', {}, 'No voicemails yet. Tap a friend to send them one.')]];
    case 'settings': return ['Settings', [
      h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); setName($('newname').value); } }, h('label', { for: 'newname' }, h('strong', {}, 'Your name')),
        h('input', { type: 'text', id: 'newname', maxlength: 20, value: me.name }), h('button.big', { type: 'submit', id: 'savename' }, 'Save name')),
      h('strong', {}, 'Your status'), h('div.two', {}, STATUS.map(([k, name]) => h('button.sig.low' + ((me.st || 'free') === k ? '.pick' : ''), { 'aria-pressed': String((me.st || 'free') === k), onclick: () => setStatus(k) }, name))),
      canPush && toggle('push', opt.push, 'Notifications when closed', opt.push ? 'On for channels you’ve opened on this phone.' : 'Get a notification for voicemail and emergencies.', togglePush),
      iPhone && !installed && !canPush && h('p.dim', {}, 'To get notifications when the app is closed, put it on your Home Screen first.'),
      canBuzz && toggle('vib', opt.vib, 'Vibrate first', 'After a quiet moment, your phone vibrates and waits 5 seconds. Then your friend’s voice plays quietly until you tap Louder or talk back.', () => flip('vib')),
      toggle('clean', opt.clean, 'Noise cancelling', 'Removes background noise from your voice.', () => flip('clean')),
      toggle('saver', opt.saver, 'Data saver', 'Uses about a quarter of the data. Your voice sounds like a phone call. Everyone needs the newest version.', () => flip('saver')),
      native && h('p.dim', {}, 'When the app is closed, it checks for new voicemail about every 15 minutes.'),
      native?.earButton && toggle('ear', opt.ear, 'Earphone button', 'Press it to talk, press again to stop. It won’t control your music while this is on.', () => { flip('ear'); native.earButton(opt.ear); }),
      h('button.switch', { id: 'tap', role: 'switch', 'aria-checked': String(tapMode), onclick: () => { tapMode = !tapMode; save(); draw(); } }, h('span', {}, 'Tap to talk', h('small', {}, tapMode ? 'Tap once to start and again to stop.' : 'Off. Hold the button while you talk, and let go to stop.')), h('i')),
      started && inside && h('button.line2', { id: 'check', onclick: soundCheck }, 'Check my sound'),
      checkWords(),
      !installed && h('button.line2', { onclick: () => open('install') }, 'Put it on my Home Screen'),
      h('p', {}, 'Keep this page open and the screen on while you talk.'),
      started && inside && h('button.line2.red', { onclick: () => { if (sure) leave(); else { sure = true; drawSheet(); } } }, sure ? `Tap again to leave ${channel().name}` : `Leave ${channel().name}`)]];
  }
  return ['', []];
}

// Keeps the seconds moving without redrawing everything.
setInterval(() => { const m = mode(); if (['talk', 'rec', 'turn'].includes(m) && $('sub')) $('sub').textContent = words(m)[1]; }, 250);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet) open(null); });

readInvite();
draw();

// The Android back button closes an open panel first.
window.barkadaBack = () => {
  if (sheet) { open(null); return true; }
  if (mode() !== 'idle') return false;
  inside = false;
  draw();
  return true;
};
