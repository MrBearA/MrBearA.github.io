import { Room, HTTP } from './net.js';
import { Sound } from './sound.js';
import { encode, decode, loudness, bytes, join, hasVoice } from './codec.js';
import { makeKeys, lock, unlock, sha } from './crypt.js';
import { Saver, decodeSaver } from './adpcm.js';
import { Effect, EFFECTS } from './effects.js';
import { Cleaner } from './clean.js';
import { Opus } from './opus.js';
import { Voice, smooth } from './signal.js';
import { COLORS, hex, lockLook, openLook, shrink } from './look.js';
import { Hands } from './hands.js';
import { Trip, LONGEST, ARRIVE, STALE, distance, lockTrip, openTrip, ago, readPlace } from './trip.js';
import { all, get, put, remove, settings } from './store.js';

const WEEK = 7 * 24 * 3600e3, MAX_VOICEMAIL = 60_000;
const $ = (id) => document.getElementById(id);
const code = (n = 20) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');

// ---------- small helpers for drawing ----------
const ICON = {
  mic: 'M12 2.5a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0v-6a3 3 0 0 1 3-3zM5 11.5a7 7 0 0 0 14 0M12 18.5v3', x: 'M6 6l12 12M18 6L6 18', camera: 'M4 8h4l2-3h4l2 3h4v11H4zM15.500 13a3.500 3.500 0 1 0-7 0 3.500 3.500 0 1 0 7 0', home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6', check: 'M5 12l5 5 9-10',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  replay: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.500', invite: 'M12 5v14M5 12h14', log: 'M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4', signal: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  alert: 'M12 3l9.500 17h-19zM12 10v4M12 17v.01', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  mute: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5', sound: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM16 9a4.200 4.200 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11',
  back: 'M15 5l-7 7 7 7', hands: 'M12 4a3 3 0 0 0-3 3v4a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM6 11.500a6 6 0 0 0 12 0M12 18v3M3 7v4M21 7v4', walk: 'M13 4.500a1.500 1.500 0 1 0 .01 0M9 21l3-6-2.500-3 1-5 3.500 3 3 1M9.500 7.500L7 10v3M12 15l3 2 1 4', wand: 'M5 19L15 9M17 3v4M15 5h4M19 12v3M17.500 13.500h3M8 4v3M6.500 5.500h3', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', pin: 'M12 21s-6.500-6-6.500-11a6.500 6.500 0 0 1 13 0c0 5-6.500 11-6.500 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4', pencil: 'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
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
const opt = { vib: true, outside: false, clean: true, fx: 'none', ear: false, push: false, ...settings.get('opt', {}) };
opt.weak ??= opt.saver ? 'always' : 'auto'; // it used to be a switch
delete opt.saver;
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
let lostAt = 0; // when the connection went away
const lost = () => { lostAt = performance.now(); setTimeout(draw, PATIENCE + 100); };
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
  if (!same) leaving();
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
    await Promise.race([opusLoading, new Promise((r) => setTimeout(r, 4000))]); // friends must know what I can hear before I join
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

/** Before I change channels: these belong to the one I'm in now. */
function leaving() {
  goHome();
  stopTrip('channel');
  stopHands();
  for (const id in trips) delete trips[id];
}

function enter() {
  goHome();
  homeNews = null;
  room?.close();
  live = { members: [], floor: null, turn: null, queue: [] };
  last = null;
  heard = [];
  wasMine = wasTurn = false;
  micOff();
  sound.liveClear();
  setLevel(0);
  priv = gate = null;
  lost();
  save();
  watch();
  history.replaceState(null, '', new URL(inviteLink()).hash); // so a Home Screen icon opens this channel
  const mine = (room = new Room({
    code: channel().code, me, blocked: () => blocked, look: () => lookOf(channel().code).at,
    onMessage: (m) => { if (room === mine) receive(m); },
    silent: () => quiet, onSignal: () => { if (room === mine) draw(); },
    onStatus: (s) => {
      if (room !== mine) return;
      status = s;
      if (s === 'online') lostAt = 0; else if (!lostAt) lost();
      if (s === 'online') { sendWaiting(); if (opt.push) subscribe(false); }
      else { live = { members: [], floor: null, turn: null, queue: [] }; if (!recording) micOff(); sound.liveClear(); wasMine = wasTurn = false; }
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
// In silent mode only nudges, talk in the voice log and voicemail show a notification, without a sound. An emergency always sounds.
function notice(title, text, kind) {
  if (!quiet || kind === 'sos') native?.notify(title, text);
  else if (kind === 'keep') native?.notifyQuiet?.(title, text);
}
/** The part that shows notifications while the app is closed can only read this. */
async function tellClosed() {
  if (native || !window.caches) return;
  try { const c = await caches.open('barkada-silent'); if (quiet) await c.put('silent-mode', new Response('1')); else await c.delete('silent-mode'); } catch { /* not supported */ }
}
tellClosed();

function receive(m) {
  const from = m.by;
  if (m.k === 'home') return onHome(m);
  if (m.k === 'no') return lookRefused(m);
  if (m.k === 'nudge') return onNudge(m);
  if (m.k === 'nudges') return nudgesLeft(m);
  if (m.k === 'trip') return onTrip(from, m);
  if (from && blocked.has(from) && m.k !== 'ack') return;
  if (m.k === 'state') return onState(m);
  if (m.k === 'audio') return onVoice(from, m);
  if (m.k === 'sig') {
    const text = String(m.t || '').slice(0, 40);
    notice(channel().name, `${nameOf(from)}: ${text}`);
    ping(660, 0.1, 2);
    say(`${nameOf(from)}: ${text}`, null, 7000);
  } else if (m.k === 'snd') onSound(from, m.s);
  else if (m.k === 'loc') onPlace(from, m);
  else if (m.k === 're') onNote(from, m);
  else if (m.k === 'look') onLook(m);
  else if (m.k === 'sos') {
    alert = { from };
    recording = null;
    micOff();
    sound.liveClear();
    notice('Emergency', `${nameOf(from)} needs help`, 'sos');
    siren();
    draw();
  } else if (m.k === 'vm') onVoicemail(m);
  else if (m.k === 'ack' && typeof m.id === 'string') {
    finished(m.id);
    if (sentOne(m.id)) { mark(m.id, 'delivered'); say(`${nameOf(m.by)} got your voicemail`); }
  } else if (m.k === 'got') { tripGot(m.id); if (m.id === homeSent?.id) homeDone(); else remove('carry', m.id).catch(() => {}); mark(m.id, 'sent'); } else if (m.k === 'dup') {
    stopTrip('closed');
    stopHands();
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
    if (known) Object.assign(known, { name: p.name, pub: p.pub, v: p.v, app: p.app });
    else channel().friends.push({ id: p.id, name: p.name, pub: p.pub, v: p.v, app: p.app });
  }
  // Someone who switched browsers or reinstalled shows up as a new person. Drop their old entry.
  const here = new Set(live.members.map((p) => p.id)), names = new Set(live.members.filter((p) => p.id !== me.id).map((p) => p.name.toLowerCase()));
  channel().friends = friends().filter((f) => here.has(f.id) || !names.has(f.name.toLowerCase()));
  save();

  tripFor(before.members);
  if (live.floor?.id === me.id && !wasMine && !wantsFloor) { room?.send({ k: 'stop' }); live.floor = null; } // let go before the turn started
  const mine = live.floor?.id === me.id, hearing = live.floor && !mine;
  if (priv && !online(priv)) { say(`${nameOf(priv)} left, so private talk is off`); priv = null; }
  if (mine && !wasMine) {
    closeGate();
    setSoft(false);
    if (hands) handsBegin(); else { sound.beep(880); freshMic(); sound.record(true); }
    buzz(40);
  }
  if (!mine && wasMine) { wantsFloor = false; lastVoice = now; if (!recording) micOff(); setLevel(0); buzz(20); hands?.reset(); }
  wasMine = mine;

  if (before.floor && before.floor.id !== me.id && before.floor.id !== live.floor?.id) endOfTalk(before.floor);
  if (hands && hearing) { if (hands.state === 'ask') handsDrop(); hands.reset(); }
  if (live.floor) handsAt = now;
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
let tail = null; // the kind of sound and the last sample of this talk
let gate = null, lastVoice = -COLD;
const canBuzz = !!native?.vibrate || (!!navigator.vibrate && !iPhone);
const discreet = () => opt.outside && !hands && !native?.earphones?.(); // with earphones in, nobody else hears it
function ping(hz, length, times) { if (!quiet && !discreet()) sound.beep(hz, length, times); else if (!quiet) buzz([120, 80, 120]); }

function openTalk(floor) {
  homeNews = null;
  opus?.hear();
  tail = null;
  heard = [];
  if (gate?.state === 'wait') playGate(gate); // the last talk is still waiting: let it go first
  const now = performance.now(), forMe = !floor.to || floor.to === me.id, cold = now - lastVoice > COLD;
  const g = (gate = { state: 'open', from: floor.id, waiting: [] });
  if (quiet || !forMe || blocked.has(floor.id)) g.state = 'shut';
  else if (discreet()) { g.state = 'ask'; buzz([300, 120, 300]); notice(channel().name, `${nameOf(floor.id)} is talking`); }
  else if (opt.vib && !hands && canBuzz && cold) { g.state = 'wait'; setSoft(true); buzz([300, 120, 300]); setTimeout(() => { if (g.state === 'wait') playGate(g); }, WARN); }
  else { if ((!opt.vib || hands) && soft) setSoft(false); if (!soft) sound.beep(880, 0.08); }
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
  if (m.c === 2 && !opus) return;
  let pcm = m.c === 2 ? opus.read(data) : m.c === 1 ? decodeSaver(data) : decode(data);
  if (!pcm.length) return;
  if (tail && tail.c !== m.c) pcm = smooth(pcm, tail.at); // their signal changed in the middle of the talk
  tail = { c: m.c, at: pcm.at(-1) };
  heard.push(m.c ? encode(pcm) : data);
  setLevel(loudness(pcm));
  if (!gate || gate.state === 'shut') return;
  if (gate.state !== 'open') { gate.waiting.push(pcm); return; }
  if (quiet || recording || playing) return;
  if (!sound.ready) { sound.wake().catch(() => {}); if (toast?.id !== 'tap') say('Your sound is paused. Tap here to hear.', { label: 'Turn on', run: () => { sound.wake().catch(() => {}); drawSheet(); } }, 20_000, 'tap'); }
  sound.live(pcm);
}

/** Saves a talk in the voice log, unless nobody said anything in it. */
async function keepTalk(from, voice) {
  if (!hasVoice(voice)) return;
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
  const voice = join(chunks), real = hasVoice(voice);
  if (real) last = { from, voice }; // a quick tap doesn't replace the last real talk
  if (g?.state === 'wait') Object.assign(g, { ended: true, voice });
  else if (g?.state === 'ask') { g.state = 'shut'; await keepTalk(from, voice); if (real) say(`${nameOf(from)} talked. It’s in your voice log.`, { label: 'Play', run: () => play(inbox[0].id) }, 8000); }
  else if (quiet || (!g && discreet())) {
    await keepTalk(from, voice);
    if (real && quiet) { notice(channel().name, `${nameOf(from)} talked. It’s in your voice log.`, 'keep'); say(`${nameOf(from)} talked. It’s in your voice log.`, { label: 'Play', run: () => play(inbox[0].id) }, 8000); }
  }
  else if (!soft) sound.beep(520, 0.08);
  if (real && !quiet && floor.to === me.id && priv !== from && g?.state !== 'shut') say(`${nameOf(from)} talked only to you`, { label: 'Reply', run: () => talkTo(from) }, 10_000);
  draw();
}

// ---------- talking ----------
let opus = null; // the weak signal sound, once it has loaded
me.v = 2; // what friends are told I can hear. 3 once the weak signal sound works
const opusLoading = new Opus().load().then((o) => { opus = o; me.v = 3; }, (e) => console.warn('weak signal sound is off', e.message));
let cleaner = null, effect = new Effect('none'), priv = null; // priv = the friend I'm talking to alone
function freshMic() { effect = new Effect(opt.fx); voice.start(); cleaner?.reset(); }
const oldest = () => Math.min(3, ...live.members.filter((p) => p.id !== me.id).map((p) => p.v || 1)); // the oldest version in the channel
const voice = new Voice({ info: () => ({ mode: opt.weak, v: oldest(), meter: room?.meter, opus }), send: (m) => room?.send(m), ping: () => room?.ping() });
const lessData = () => opt.weak === 'always' || (opt.weak === 'auto' && !!room?.meter.weak);

function onFrame(raw) {
  const clean = cleaner && (opt.clean || hands) ? cleaner.run(raw) : raw, pcm = effect.run(opt.clean ? clean : raw);
  if (hands && !testing && !recording) return handsHear(pcm, clean);
  setLevel(loudness(pcm));
  if (testing) { testing.push(encode(pcm)); testLevel(loudness(pcm)); return; }
  if (recording) {
    recording.chunks.push(encode(pcm));
    if (performance.now() - recording.began >= MAX_VOICEMAIL) stopRecording();
  } else if (live.floor?.id === me.id) voice.push(pcm);
}

function talkTo(id) {
  sheet = null;
  priv = priv === id ? null : id;
  say(priv ? `Only ${nameOf(id)} will hear you now` : `Everyone in ${channel().name} will hear you again`);
  draw();
}

// ---------- hands-free ----------
let hands = null, handsAt = 0; // only while it's on. Never saved, so it's off again when the app opens. handsAt = when someone last talked
const NOBODY = 30 * 60_000;
const micOff = () => sound.record(!!hands); // while hands-free is on, the microphone keeps listening
function startHands() {
  if (hands || noMic()) return;
  if (!cleaner) return say('Hands-free isn’t ready yet. Try again in a moment.');
  const out = opt.outside;
  if (out) { opt.outside = false; save(); }
  if (gate?.state === 'wait' || gate?.state === 'ask') playGate(gate);
  setSoft(false);
  freshMic();
  hands = new Hands();
  handsAt = performance.now();
  sound.record(true);
  say(`${out ? 'Outside mode is off now. ' : ''}Your barkada hears everything you say while this is on. Earphones work best.`, null, 9000);
  draw();
}
function stopHands(why) {
  if (!hands) return;
  const talking = live.floor?.id === me.id;
  if (hands.state === 'ask') handsDrop();
  hands = null;
  if (talking) { voice.end(); room?.send({ k: 'stop' }); }
  wantsFloor = false;
  if (!recording) sound.record(false);
  setLevel(0);
  if (why) say(why, null, 8000);
  draw();
}
/** 40 ms from the microphone. Nothing leaves this phone until I have the turn. */
function handsHear(pcm, clean) {
  const mine = live.floor?.id === me.id, others = live.members.some((p) => p.id !== me.id);
  const free = status === 'online' && inside && !alert && others && !live.floor && (!live.turn || live.turn.id === me.id);
  if (hands.state === 'talk' && !mine) hands.reset(); // the turn ended, or the connection dropped
  if (mine) { setLevel(loudness(pcm)); voice.push(pcm); }
  const next = hands.hear(pcm, clean, cleaner.score, hands.state === 'ask' ? free : free && !sound.busy);
  if (next === 'start') { homeNews = null; wantsFloor = true; room?.send({ k: 'want', auto: true, ...(priv && { to: priv }) }); }
  else if (next === 'stop' && mine) { wantsFloor = false; voice.end(); room?.send({ k: 'stop' }); }
  else if (next === 'drop') handsDrop();
}
/** Someone else was first: don't stand in line with a raised hand. */
function handsDrop() { wantsFloor = false; if (live.queue.includes(me.id)) room?.send({ k: 'hand', up: false }); }
function handsBegin() { voice.start(); for (const pcm of hands.begin()) voice.push(pcm); }
setInterval(() => { if (hands && performance.now() - handsAt > NOBODY) { stopHands('Nobody talked for 30 minutes, so hands-free is off now.'); sound.beep(440, 0.12, 2); } }, 5000);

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
  homeNews = null;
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
    case 'talk': wantsFloor = false; micOff(); voice.end(); room?.send({ k: 'stop' }); break;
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
  micOff();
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
  micOff();
  setLevel(0);
  sheet = r.to === '*' ? 'log' : { who: r.to };
  draw();
  if (!keep) return;
  const all = r.to === '*', to = friends().filter((f) => f.pub && (all ? !blocked.has(f.id) : f.id === r.to));
  if (r.chunks.length < 10) return say('That was too short, so it wasn’t sent');
  if (!hasVoice(join(r.chunks))) return say('No voice was heard, so it wasn’t sent');
  if (!to.length) return say('You need to meet online once first');
  try {
    const voice = join(r.chunks), at = Date.now(), parts = {}, mail = [];
    for (const f of to) {
      const small = lessData() && f.v >= 2, s = new Saver(), pcm = small && decode(voice);
      const data = small ? join(Array.from({ length: pcm.length / 640 }, (_, i) => s.encode(pcm.subarray(i * 640, i * 640 + 640)))) : voice;
      const id = code(), m = { k: 'vm', id, ch: channel().code, chName: channel().name, from: me.id, name: me.name, to: f.id, at, ...(small && { c: 1 }), ...(await lock(data, f.pub)) };
      await put('carry', m); // stays here until the server has it, even with no internet
      parts[id] = { id: f.id, name: f.name, status: 'waiting' };
      mail.push(m);
    }
    const one = Object.keys(parts)[0];
    await put('inbox', { id: all ? code() : one, mine: true, status: 'waiting', from: r.to, name: all ? 'everyone' : to[0].name, chName: channel().name, at, voice, played: true, parts });
    await loadInbox();
    mail.forEach(mailOut);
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
  if (FACES.includes(m.t)) { say(`${nameOf(from)} reacted ${m.t} to your voicemail`); notice(nameOf(from), `Reacted ${m.t} to your voicemail`); }
  drawSheet();
}

/** The server doesn't need the channel's secret code. Only friends with an older app do: it throws away voicemail that comes without it. */
function mailOut({ ch, ...m }) { room?.send(friends().find((f) => f.id === m.to)?.app >= 2 ? m : { ...m, ch }); }

/** The log with one friend, newest first. A friend who reinstalled keeps the same log. */
const samePerson = (v, f) => v.from === f.id || v.name.toLowerCase() === f.name.toLowerCase();
const logWith = (f) => inbox.filter((v) => samePerson(v, f));

async function onVoicemail(m) {
  if (typeof m.id !== 'string' || typeof m.to !== 'string' || !bytes(m.d) || bytes(m.d).length > 1_000_000 || (m.ch !== undefined && m.ch !== channel().code)) return;
  const clean = { k: 'vm', id: m.id, ch: channel().code, chName: String(m.chName || '').slice(0, 20), from: String(m.from), name: String(m.name || 'Friend').slice(0, 20), to: m.to, at: +m.at || Date.now(), iv: String(m.iv), epk: String(m.epk), c: m.c, d: bytes(m.d).slice() };
  if (m.to !== me.id) return;
  room?.send({ k: 'ack', id: m.id });
  if (done.includes(m.id) || blocked.has(clean.from) || (await get('inbox', m.id))) return;
  finished(m.id);
  try {
    const plain = await unlock(clean, me.priv), voice = clean.c === 1 ? encode(decodeSaver(plain)) : plain;
    await put('inbox', { id: m.id, ch: clean.ch, chName: clean.chName, from: clean.from, name: clean.name, at: clean.at, voice, played: false, vm: true });
    await loadInbox();
    ping(740, 0.1, 3);
    if (!quiet) buzz([60, 60, 60]);
    notice(`Hey! ${clean.name} sent you a voicemail`, `${when(clean.at)} in ${clean.chName}. Tap to listen.`, 'keep');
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
  for (const m of await all('carry')) {
    if (m.k === 'home' && m.at < Date.now() - WEEK) remove('carry', m.id).catch(() => {}); // too old to be news
    else if (m.ch === current) { if (m.k === 'home') sendHome(m); else mailOut(m); }
  }
  sendByes();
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
// ---------- I'm home ----------
const UNDO = 5;
let homing = null;   // my "I'm home" before it goes: { left, timer }
let homeSent = null; // the last one that went: { id, saved }
let homeNews = null; // a friend who just got home, shown as the title until I do something else
const homes = settings.get('homes', {}); // the newest one from each friend in each channel
const homeOf = (id) => { const x = homes[`${current} ${id}`]; return x && x.at > Date.now() - 12 * 3600e3 ? x : null; };
const homeTime = (at) => (new Date(at).toDateString() === new Date().toDateString() ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : when(at));

function askHome() {
  sheet = null;
  if (trip && !homing && ask?.trip === undefined) { ask = { trip: true }; return draw(); }
  const endTrip = !!ask?.end;
  ask = null;
  if (!friends().some((f) => !blocked.has(f.id))) say('Nobody else is in this channel yet. Invite a friend first.');
  else if (!homing) homing = { left: UNDO, endTrip, timer: setInterval(() => { if (--homing.left <= 0) goHome(); else drawSheet(); }, 1000) };
  draw();
}
function undoHome() { clearInterval(homing?.timer); homing = null; say('Not sent'); }
const sendHome = ({ ch, ...m }) => room?.send(m); // the server never needs the channel's code
function goHome() {
  if (!homing) return;
  clearInterval(homing.timer);
  if (homing.endTrip) stopTrip('home');
  homing = null;
  const m = { k: 'home', id: code(), ch: current, chName: channel().name, at: Date.now(), to: friends().filter((f) => !blocked.has(f.id)).map((f) => f.id) };
  if (status === 'online') sendHome(m);
  homeSent = { id: m.id, saved: put('carry', m).catch(() => {}) }; // stays here until the server has it, even with no internet
  say(status === 'online' ? 'Sending “I’m home”…' : 'No connection. “I’m home” sends when you’re back.', null, 8000);
  if (status === 'online') setTimeout(() => { if (homeSent?.id === m.id) say('Not sent yet. The server didn’t answer. It tries again when you reconnect.', null, 8000); }, 6000);
}
async function homeDone() { const { id, saved } = homeSent; homeSent = null; say('“I’m home” sent'); await saved; remove('carry', id).catch(() => {}); }
document.addEventListener('visibilitychange', () => { if (document.hidden) goHome(); else if (homeNews) showHome(homeNews); }); // the screen went off: a sleeping page might never send it

function showHome(news) { homeNews = news; if (!document.hidden) setTimeout(() => { if (homeNews === news) { homeNews = null; draw(); } }, 60_000); }
function onHome(m) {
  if (typeof m.id !== 'string' || typeof m.by !== 'string' || !(m.at > 0)) return;
  room?.send({ k: 'homed', id: m.id }); // now the server can forget it
  const key = `${current} ${m.by}`, old = homes[key];
  if (blocked.has(m.by) || old?.id === m.id || old?.at > m.at) return;
  homes[key] = { id: m.id, at: m.at };
  for (const k in homes) if (homes[k].at < Date.now() - WEEK) delete homes[k];
  settings.set('homes', homes);
  const name = String(m.name || nameOf(m.by)).slice(0, 20), text = `${name} is home safe`;
  showHome({ name, at: m.at });
  ping(660, 0.1, 2);
  notice(channel().name, text);
  if (mode() !== 'idle' || sheet) say(`${text}, ${homeTime(m.at)}`, null, 7000); // the title is covered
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
  notice(channel().name, `${nameOf(from)} sent their location`);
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

// ---------- trips ----------
const mapPin = (x) => ({ lat: x.lat, lon: x.lon });
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const oclock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
let trip = null;    // mine, while I share it
const trips = {};   // friend -> { id, n, lat, lon, seen, ends }. Never saved, and gone when their trip ends
const tripsOver = new Set();
let byes = settings.get('byes', []).filter((b) => b.until > Date.now()); // "my trip ended", locked and ready before I start, so it still goes out if the app is closed suddenly
let spots = settings.get('spots', []); // places I go to. They stay on this phone
let going = { how: 'place', spot: spots[0]?.id }, finding = false;

function whereAmI() {
  return new Promise((ok, no) => {
    setTimeout(() => no({ code: 3 }), 25_000); // a phone that slept can forget to answer
    if (trip && native?.place) { // the Android app can look while the screen is off, a web page can't
      window.barkadaPlace = (x) => (x ? ok({ ...x, at: Math.min(Date.now(), Math.max(x.at, Date.now() - 600_000)) }) : no({ code: 2 }));
      return native.place() || no({ code: 1 });
    }
    if (!navigator.geolocation) return no({ code: 0 });
    navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => ok({ lat: coords.latitude, lon: coords.longitude, acc: coords.accuracy, at: Math.min(Date.now(), Math.max(timestamp, Date.now() - 600_000)) }), no, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 });
  });
}
const noPlace = (e) => say(e.code === 0 ? 'This device can’t share a location' : e.code === 1 ? 'Allow location for this app, then try again' : 'Your location couldn’t be found. Try again outside.', null, 6000);

async function startTrip() {
  if (finding || trip) return;
  const c = channel(), spot = going.how === 'place' ? spots.find((x) => x.id === going.spot) : null;
  if (going.how === 'place' && !spot) return open('spot');
  if (status !== 'online') return say('No connection. Start your trip when you’re back online.');
  finding = true;
  drawSheet();
  try {
    const here = await whereAmI();
    if (sheet !== 'trip' || channel() !== c) return; // I closed it while it was looking
    if (spot && distance(here, spot) <= ARRIVE) return say(`You’re already ${spot.name.toLowerCase() === 'home' ? 'home' : `at ${spot.name}`}`);
    const id = code(), ms = spot ? LONGEST : going.how * 60_000, last = { id, by: me.id, n: 1e9 };
    const [end, arrived] = await Promise.all(['end', 'arrived'].map((s) => lockTrip(c.code, { ...last, s })));
    if (sheet !== 'trip' || channel() !== c) return;
    trip = Object.assign(new Trip({ id, ms, spot }), { ch: c.code, arrived, until: Date.now() + ms });
    keepBye(trip, end);
    native?.trip?.(true);
    sheet = null;
    trip.see(here);
    postTrip(trip);
    trip.timer = setTimeout(follow, trip.wait(), trip);
    const n = live.members.filter((p) => p.id !== me.id && p.app >= 2 && !blocked.has(p.id)).length;
    say(n ? `Trip started. ${n === 1 ? '1 friend' : `${n} friends`} can see it.` : 'Trip started. Friends see it when they’re online with the newest app.', null, 6000);
  } catch (e) { noPlace(e); } finally { finding = false; draw(); }
}

/** Looks where I am, again and again, until the trip stops. */
async function follow(t) {
  clearTimeout(t.timer);
  if (trip !== t || t.looking) return;
  if (t.over()) return stopTrip('time');
  t.looking = true;
  try {
    const next = t.see(await whereAmI(), t.sent?.ok);
    t.lost = false;
    if (trip !== t) return;
    if (next === 'arrived') return stopTrip('arrived');
    if (next) postTrip(t);
  } catch (e) {
    if (trip === t && e.code === 1) return stopTrip('denied');
    t.lost = true;
  } finally { t.looking = false; }
  if (trip === t) t.timer = setTimeout(follow, t.wait(), t);
  tripWords();
}

let posting = Promise.resolve(); // one at a time, so they arrive in order
function postTrip(t, to) {
  posting = posting.then(async () => {
    if (trip !== t || !t.last) return;
    const x = await lockTrip(t.ch, { id: t.id, by: me.id, n: ++t.n, s: 'on', left: Math.round(t.left()), age: Date.now() - t.last.at, lat: +t.last.lat.toFixed(6), lon: +t.last.lon.toFixed(6) });
    if (trip !== t) return; // stopped just now: nothing may follow the ending
    const id = code();
    if (!to) t.sent = { id, at: Date.now() };
    room?.send({ k: 'trip', id, to, ...x });
  }).catch((e) => console.warn('trip', e));
}
/** The server doesn't keep my trip, so I tell friends who just came online myself. */
function tripFor(before) {
  const fresh = live.members.filter((p) => p.id !== me.id && p.app >= 2 && !before.some((b) => b.id === p.id));
  // a friend with no signal when my trip ended still has it on their screen
  for (const b of byes) if (b.told && b.ch === current && b.trip !== trip?.id && b.until > Date.now()) for (const p of fresh) room?.send({ k: 'trip', id: code(), to: p.id, iv: b.iv, d: unb64(b.d) });
  if (!trip) return;
  if (fresh.length && !before.length) postTrip(trip); else fresh.forEach((p) => postTrip(trip, p.id));
}

function keepBye(t, { iv, d }) { byes = [...byes.filter((b) => b.trip !== t.id && b.until > Date.now()), { trip: t.id, id: code(), ch: t.ch, until: t.until, iv, d: b64(d) }]; settings.set('byes', byes); }
function sendByes() { if (status === 'online') for (const b of byes) if (!b.told && b.ch === current && b.trip !== trip?.id) room?.send({ k: 'trip', id: b.id, iv: b.iv, d: unb64(b.d) }); }
function tripGot(id) {
  if (trip?.sent?.id === id) { trip.sent.ok = true; tripWords(); }
  const bye = byes.find((b) => b.id === id);
  if (bye) { bye.told = true; settings.set('byes', byes); }
}

/** Someone I block forgets my trip at once, and I forget theirs. */
function blockTrip(id) { const b = byes.find((x) => x.trip === trip?.id); if (b) room?.send({ k: 'trip', id: code(), to: id, iv: b.iv, d: unb64(b.d) }); delete trips[id]; }

function stopTrip(why) {
  const t = trip;
  if (!t) return;
  trip = null;
  native?.trip?.(false);
  clearTimeout(t.timer);
  if (why === 'arrived') keepBye(t, t.arrived);
  sendByes();
  const told = status === 'online' ? '' : ' Friends are told when you’re back online.';
  if (why === 'arrived') { ping(660, 0.1, 2); notice('You arrived', 'Your trip stopped.'); }
  if (why !== 'home' && why !== 'closed') say({ stop: 'Trip stopped.', arrived: 'You arrived, so your trip stopped.', time: 'Time’s up, so your trip stopped.', channel: 'You left the channel, so your trip stopped.', denied: 'Location was turned off, so your trip stopped.' }[why] + told, null, 6000);
  draw();
}
window.addEventListener('pagehide', () => stopTrip('closed'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && trip) follow(trip); });

let reading = Promise.resolve();
function onTrip(from, m) {
  const c = channel().code;
  reading = reading.then(async () => {
    const x = await openTrip(c, m, from), old = trips[from], name = nameOf(from);
    if (!x || current !== c || blocked.has(from) || tripsOver.has(x.id)) return;
    if (x.s !== 'on') {
      tripsOver.add(x.id);
      if (old?.id === x.id) delete trips[from];
      if (old?.id !== x.id) return; // I never saw this trip, so its ending is no news
      if (x.s === 'arrived') { ping(660, 0.1, 2); notice(channel().name, `${name} arrived`); }
      say(x.s === 'arrived' ? `${name} arrived` : `${name}’s trip has ended`, null, 7000);
    } else if (old?.id !== x.id || x.n > old.n) {
      trips[from] = { id: x.id, n: x.n, lat: x.lat, lon: x.lon, seen: Date.now() - x.age, ends: Date.now() + Math.min(x.left, LONGEST) };
      if (old?.id === x.id) return tripWords();
      ping(660, 0.1, 2);
      notice(channel().name, `${name} is on a trip`);
    }
    draw();
  }).catch((e) => console.warn('trip', e));
}

function seenWords(id) { const x = trips[id], ms = Date.now() - x.seen; return `${ms > STALE || !online(id) ? 'Last seen' : 'Seen'} ${ago(ms)}`; } // never look live when it isn't
function myTripWords() {
  if (status !== 'online' || (trip.sent && !trip.sent.ok && Date.now() - trip.sent.at > 10_000)) return 'No connection. Not updating.';
  if (trip.lost) return 'Looking for your location…';
  return !trip.spot ? `Until ${oclock(trip.until)}` : trip.spot.name.toLowerCase() === 'home' ? 'Until you’re home' : `Until you’re at ${trip.spot.name}`;
}
function tripBars() {
  const bar = (cls, id, title, sub, label, run, about) => h('div.trip' + cls, {}, icon('pin', 26), h('span', {}, h('strong', {}, title), h('small', { id: 'trip-' + id }, sub)), h('button', { id: 'tb-' + id, 'aria-label': about, onclick: run }, label));
  return [trip && bar('.mine', 'me', 'Sharing your trip', myTripWords(), 'Stop', () => stopTrip('stop'), 'Stop sharing your trip'),
    inside && Object.keys(trips).map((id) => bar('', id, `${nameOf(id)} is on a trip`, seenWords(id), 'Map', () => trips[id] && openMap(mapPin(trips[id])), `Open ${nameOf(id)} on the map`))].flat().filter(Boolean);
}
function tripWords() {
  if (trip && $('trip-me')) $('trip-me').textContent = myTripWords();
  for (const id in trips) if ($('trip-' + id)) $('trip-' + id).textContent = seenWords(id);
}
setInterval(() => {
  if (trip?.over()) stopTrip('time');
  for (const id in trips) if (Date.now() >= trips[id].ends) {
    const late = Date.now() - trips[id].seen > STALE || !online(id);
    say(`${nameOf(id)}’s trip time is up.${late ? ` ${seenWords(id)}.` : ''}`, null, 10_000);
    tripsOver.add(trips[id].id);
    delete trips[id];
    draw();
  }
  tripWords();
}, 1000);

function saveSpot(x) {
  const name = $('newname').value.trim().slice(0, 20);
  if (!name) { say('Type a name first, like Home'); return $('newname').focus(); }
  const spot = { id: code(8), name, lat: x.lat, lon: x.lon };
  spots = [spot, ...spots.filter((s) => s.name.toLowerCase() !== name.toLowerCase())].slice(0, 10);
  settings.set('spots', spots);
  going.spot = spot.id;
  open('trip');
}
async function spotHere() { if (finding || !$('newname').value.trim()) return saveSpot({}); finding = true; drawSheet(); try { const x = await whereAmI(); if (sheet === 'spot') { if (x.acc > ARRIVE) say('Your location isn’t exact enough here. Try again outside.', null, 6000); else saveSpot(x); } } catch (e) { noPlace(e); } finally { finding = false; drawSheet(); } }

function tripBody() {
  const spot = spots.find((x) => x.id === going.spot), at = (min) => `Stops at ${oclock(Date.now() + min * 60_000)}`;
  return [h('p', {}, `${channel().name} can follow where you are. It always stops by itself.`),
    [['place', 'Until I arrive', 'Up to 4 hours'], [60, '1 hour', at(60)], [15, '15 minutes', at(15)]].map(([k, name, about]) => h('button.choice' + (going.how === k ? '.pick' : ''), { id: 'g-' + k, 'aria-pressed': String(going.how === k), onclick: () => { going.how = k; drawSheet(); } }, h('span', {}, h('strong', {}, name), h('small', {}, about)), going.how === k && icon('check'))),
    going.how === 'place' && h('button.line2.center', { id: 'goto', onclick: () => open('spot') }, icon('pin', 22), h('span', {}, spot ? `Going to: ${spot.name}` : 'Pick a place')),
    h('p.dim', {}, native ? 'Keep the app open. It stops if you close it.' : 'Keep this page open and the screen on. It stops if you close it.'),
    h('button.big', { id: 'gotrip', disabled: finding, onclick: startTrip }, finding ? 'Finding where you are…' : 'Start trip')];
}
function spotBody() {
  return [spots.map((x) => h('div.spot', {}, h('button.choice' + (x.id === going.spot ? '.pick' : ''), { onclick: () => { going.spot = x.id; open('trip'); } }, h('strong', {}, x.name), x.id === going.spot && icon('check')),
      h('button.act', { 'aria-label': `Delete ${x.name}`, onclick: () => { spots = spots.filter((s) => s !== x); settings.set('spots', spots); drawSheet(); } }, icon('trash', 21)))),
    h('h3', {}, 'Add a place'),
    h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); const x = readPlace($('spotat').value); if (x) saveSpot(x); else say(/goo\.gl/.test($('spotat').value) ? 'That short link doesn’t say where it is. Copy the numbers from Google Maps instead.' : 'Paste numbers like 14.5176, 121.0509', null, 7000); } },
      h('input', { type: 'text', id: 'newname', maxlength: 20, autocomplete: 'off', placeholder: 'Name, like Home', 'aria-label': 'Name of the place' }),
      h('input', { type: 'text', id: 'spotat', autocomplete: 'off', placeholder: 'Numbers from Google Maps', 'aria-label': 'Numbers or link from Google Maps' }),
      h('button.big', { type: 'submit' }, 'Save place'),
      h('button.line2.center', { type: 'button', id: 'spothere', disabled: finding, onclick: spotHere }, icon('pin', 22), finding ? 'Finding where you are…' : 'Save where I am now')),
    h('p.dim', {}, 'In Google Maps, hold your finger on the place, then copy the numbers that show up. Places stay on this phone.')];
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
async function watch() { if (native?.watch) native.watch(JSON.stringify({ id: me.id, url: HTTP, silent: quiet, rooms: await Promise.all(channels.map(async (c) => ({ room: await sha(c.code + ':channel'), name: c.name }))) })); }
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
  leaving();
  channels = channels.filter((c) => c !== gone);
  if (!channels.length) channels.push({ code: code(), name: 'Barkada', friends: [] });
  current = channels[0].code;
  room?.send({ k: 'push', sub: null });
  sheet = null;
  inside = false;
  forgetLook(gone.code);
  enter();
  say(`You left ${gone.name}`);
}
async function invite() {
  if (native) return native.share(`Talk with me in ${channel().name} on Barkada Talk: ${inviteLink()}`);
  try { if (navigator.share) return await navigator.share({ title: 'Barkada Talk', text: `Talk with me in ${channel().name}`, url: inviteLink() }); } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(inviteLink()); say('Link copied. Send it to your friend.'); } catch { say('Copy the link from the box'); }
}

// ---------- channel photo and color ----------
const looks = {}; // code -> { at, name, mine, color, photo, url, hide }
const b64 = (d) => { let s = ''; for (const x of d) s += String.fromCharCode(x); return btoa(s); };
function lookOf(c) {
  if (!looks[c]) { const { photo, ...x } = settings.get('look.' + c, {}); looks[c] = x; if (photo) setPhoto(x, Uint8Array.from(atob(photo), (y) => y.charCodeAt(0))); }
  return looks[c];
}
function setPhoto(look, photo) { if (look.url) URL.revokeObjectURL(look.url); look.photo = photo; look.url = photo && URL.createObjectURL(new Blob([photo], { type: 'image/jpeg' })); }
function keepLook(c) { const { url, photo, ...x } = lookOf(c); settings.set('look.' + c, { ...x, photo: photo && b64(photo) }); }
function forgetLook(c) { if (looks[c]?.url) URL.revokeObjectURL(looks[c].url); delete looks[c]; settings.remove('look.' + c); }

/** The photo in a ring of the channel's color, or the first letter. */
function avatar(c, calm = true, look = lookOf(c.code), hide = look.hide) {
  const color = calm && hex(look.color), photo = !hide && look.url;
  return h('span.pic' + (color ? '.own' : ''), { style: color && `--own:${color}` }, photo ? h('img', { src: photo, alt: '' }) : h('span', {}, first(c.name)));
}

const sameBytes = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
let looking = Promise.resolve(); // one at a time, so an older one can't finish last
function onLook(m) {
  const c = channel(), mine = m.by === me.id, name = String(m.name || 'Friend').slice(0, 20);
  looking = looking.then(async () => {
    const look = lookOf(c.code), at = +m.at || 0;
    if (at <= (look.at || 0) || !channels.includes(c)) return;
    const got = await openLook(c.code, m);
    look.at = at;
    if (got) {
      const photo = !sameBytes(got.photo, look.photo || null), changed = photo || got.color !== (look.color || '');
      Object.assign(look, { color: got.color, name, mine, when: at });
      if (photo) setPhoto(look, got.photo);
      if (mine && photo) look.hide = false;
      if (draft?.id === m.id) { clearTimeout(draft.timer); draft = null; if (sheet === 'look') sheet = null; say('Saved. Your friends see it too.'); }
      else if (!mine && changed && c.code === current) say(`${name} changed the channel ${photo ? 'photo' : 'color'}`, photo && !look.hide ? { label: 'Hide photo', run: () => hidePhoto(c.code, true) } : null, 8000);
    }
    keepLook(c.code);
    draw();
  }).catch((e) => console.warn('channel photo', e));
}
function hidePhoto(c, hide) { lookOf(c).hide = hide; keepLook(c); draw(); }

let draft = null; // what I picked but haven't saved: { color, photo, url, id, timer }
function dropDraft() { if (draft?.url) URL.revokeObjectURL(draft.url); clearTimeout(draft?.timer); draft = null; }
function openLookSheet() { dropDraft(); draft = { color: lookOf(current).color || '' }; open('look'); }
const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
  const [file] = picker.files, mine = draft;
  picker.value = '';
  if (!file || !mine) return;
  try {
    const photo = await shrink(file);
    if (draft === mine) setPhoto(draft, photo);
  } catch { say('That file couldn’t be opened as a photo'); }
  drawSheet();
} });
document.body.append(picker);

async function saveLook() {
  const c = channel(), look = lookOf(c.code), mine = draft;
  if (!mine.photo && mine.color === (look.color || '')) return open(null);
  if (status !== 'online') return say('No connection. Save it when you’re back online.');
  mine.id = code();
  drawSheet();
  const m = { k: 'look', id: mine.id, ...(await lockLook(c.code, { color: mine.color, photo: mine.photo || look.photo })) };
  if (draft !== mine || channel() !== c) return;
  room?.send(m);
  mine.timer = setTimeout(() => { if (draft === mine) { mine.id = null; say('Not saved. The server didn’t answer. Try again later.', null, 6000); } }, 8000);
}
function lookRefused(m) { if (draft?.id !== m.id) return; clearTimeout(draft.timer); draft.id = null; say('The server didn’t accept that photo. Try another one.'); }

function lookBody() {
  if (!draft) return [];
  const c = channel(), look = lookOf(c.code), fresh = draft.url, hidden = look.hide && !fresh, on = new Date(look.when);
  const day = (d) => new Date(d).toDateString(), date = day(on) === day(Date.now()) ? 'today' : day(on) === day(Date.now() - 864e5) ? 'yesterday' : on.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return [
    h('div.preview', {}, avatar(c, true, { color: draft.color, url: fresh || look.url }, hidden), h('span', {}, h('strong', {}, c.name),
      h('small', {}, fresh ? 'New photo, not saved yet' : hidden ? 'Photo hidden on your phone' : look.when ? `Changed by ${look.mine ? 'you' : look.name} ${date}` : 'No photo yet'))),
    h('div' + (look.url && !fresh ? '.two' : ''), {},
      h('button.line2.center', { id: 'newpic', disabled: !!draft.id, onclick: () => picker.click() }, icon('camera', 22), 'New photo'),
      look.url && !fresh && h('button.line2.center', { id: 'hidepic', onclick: () => hidePhoto(c.code, !look.hide) }, icon(look.hide ? 'check' : 'x', 22), look.hide ? 'Show photo' : 'Hide photo')),
    h('h3', {}, 'Color'),
    h('div.colors', { role: 'group', 'aria-label': 'Color' }, COLORS.map(([k, name, value]) => h('button' + (draft.color === k ? '.pick' : ''), { id: 'c-' + k, disabled: !!draft.id, 'aria-label': name, 'aria-pressed': String(draft.color === k), style: `background:${value}`, onclick: () => { draft.color = k; drawSheet(); } }, draft.color === k && icon('check', 26)))),
    h('p.safe', {}, icon('lock', 20), h('span', {}, `Everyone in ${c.name} will see this. The server can’t open the photo.`)),
    h('button.big', { id: 'savelook', disabled: !!draft.id, onclick: saveLook }, draft.id ? 'Saving…' : 'Save')];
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
    ...tripBars(),
    h('div.list', {}, rows.map((c) => h('button.row.on', { disabled: starting, onclick: () => go(c) }, avatar(c),
      h('div', {}, h('strong', {}, c === invited ? `Join ${c.name}` : c.name), h('small', {}, c === invited ? 'You were invited' : started && c.code === current ? (live.members.length > 1 ? `${live.members.length - 1} ${live.members.length === 2 ? 'friend' : 'friends'} online` : 'You’re connected here') : !c.friends.length ? 'No friends yet' : c.friends.length === 1 ? '1 friend' : `${c.friends.length} friends`))))),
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
  if (quiet) return [title, 'Silent mode. It’s saved in your voice log.'];
  if (gate?.state === 'wait') return [title, 'Playing quietly in 5 seconds. Tap Silent to stop it.'];
  if (gate?.state === 'ask') return [title, 'Outside mode. Tap Listen to hear it.'];
  return [title, soft ? 'Playing quietly' : 'Want to talk next? Raise your hand'];
}

function words(m) {
  const others = live.members.filter((p) => p.id !== me.id);
  const secs = () => `${clock(performance.now() - floorSince)} of 1:00`;
  switch (m) {
    case 'talk': return [priv ? `Talking only to ${nameOf(priv)}` : 'You’re talking', hands ? 'Stop talking and it lets go by itself' : secs()];
    case 'rec': return [`Voicemail for ${nameOf(recording.to)}`, `${clock(performance.now() - recording.began)} of 1:00`];
    case 'hear': return blocked.has(live.floor.id) ? ['Someone is talking', 'You blocked this person'] : [...hearing()];
    case 'next': { const place = live.queue.indexOf(me.id); return [place ? `${place} ahead of you` : 'You’re next', `${nameOf(live.floor.id)} can see your hand`]; }
    case 'turn': return ['Your turn', `${tapMode ? 'Tap' : 'Hold'} within ${Math.max(1, Math.ceil((turnUntil - performance.now()) / 1000))} seconds`];
    case 'alert': return alert.from === me.id ? ['Alert sent', `To ${alert.count === 1 ? '1 friend' : alert.count + ' friends'} online. This does not call 911.`] : [`${nameOf(alert.from)} needs help`, 'Talk to them or call them now. This does not call 911.'];
  }
  if (status === 'elsewhere') return ['Open in another tab', 'Close this one, or reload it to talk here'];
  if (status !== 'online') return signalNow() === 'wait' ? ['Connecting…', 'This can take a few seconds'] : [navigator.onLine ? 'No connection' : 'No internet', 'Tap a friend to record a voicemail. It sends when you’re back.'];
  if (live.turn) return [`${nameOf(live.turn.id)}’s turn`, 'They have a few seconds to talk'];
  if (homeNews) return [`${homeNews.name} is home safe`, homeTime(homeNews.at)];
  if (!others.length) return ['Nobody else is here yet', friends().length ? 'Tap a friend to send a voicemail' : 'Tap Invite and send the link'];
  if (priv) return [`Private with ${nameOf(priv)}`, `Only ${nameOf(priv)} will hear you`];
  if (hands) return ['Just start talking', priv ? `Only ${nameOf(priv)} will hear you` : quiet ? 'Silent mode is on, so you can’t hear friends' : 'Turns off after 30 quiet minutes'];
  if (room?.meter.weak && !quiet && !opt.outside) return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, lessData() && oldest() >= 2 ? 'Weak signal. Your voice uses less data.' : 'Weak signal. Your voice may be late.'];
  if (opt.outside && !quiet) return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, 'Outside mode. Your phone only vibrates.'];
  return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, quiet ? 'Silent mode. Friends can nudge you.' : tapMode ? 'Tap Talk, they hear you anywhere' : 'Hold the button and talk'];
}

// ---------- signal meter ----------
const SIGNAL = { good: 'Good', weak: 'Weak', offline: 'Offline', wait: 'Connecting' }, PATIENCE = 5000;
function signalNow() {
  if (status === 'online') return room?.meter.weak ? 'weak' : 'good';
  return navigator.onLine && status !== 'elsewhere' && performance.now() - lostAt < PATIENCE ? 'wait' : 'offline'; // a short drop isn't worth a red warning
}
function signalBars(s) {
  const at = 'http://www.w3.org/2000/svg', svg = document.createElementNS(at, 'svg'), full = { good: 3, weak: 1 }[s] ?? 0;
  const add = (tag, props) => { const e = document.createElementNS(at, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); svg.append(e); };
  for (const [k, v] of Object.entries({ viewBox: '0 0 20 18', width: 20, height: 18, 'aria-hidden': 'true', class: 'bar3' })) svg.setAttribute(k, v);
  [[0, 11, 7], [7.5, 6, 12], [15, 0, 18]].forEach(([x, y, height], i) => add('rect', { x, y, width: 5, height, rx: 1.5, opacity: i < full ? 1 : 0.28 }));
  if (s === 'offline') add('path', { d: 'M1 1l18 16' });
  return svg;
}
const WEAK = [['auto', 'Automatic', 'Only when your signal is weak'], ['always', 'Always', 'Saves the most data'], ['off', 'Off', 'Always the clearest sound']];

function drawTalk(m) {
  const calm = m === 'idle', loud = m === 'talk' || m === 'rec' || m === 'hear' || m === 'next';
  const people = [...friends()].sort((a, b) => online(b.id) - online(a.id)).slice(0, 8);
  const button = { idle: ['mic', live.turn ? (live.queue.includes(me.id) ? 'Lower hand' : 'Raise hand') : tapMode ? 'Talk' : 'Hold to talk'], turn: ['mic', tapMode ? 'Talk' : 'Hold to talk'], talk: [null, tapMode ? 'Stop' : 'Let go to stop'], rec: [null, 'Send'], hear: [null, 'Raise hand'], next: [null, 'Lower hand'], alert: ['x', 'Close'] }[m];
  if (hands && calm) button.splice(0, 2, 'mic', 'Listening');
  if (hands && m === 'talk') button[1] = 'Sending';
  if (m === 'hear' && gate?.state === 'ask') button.splice(0, 2, 'sound', 'Listen');
  const [title, sub] = words(m);
  const bars = () => h('div.bars', { 'aria-hidden': 'true' }, [0.45, 0.75, 1, 0.75, 0.45].map((k) => h('i', { style: `--k:${k}` })));
  const nav = (name, label, props) => h('button', { type: 'button', ...props }, icon(name), label, name === 'log' && fresh() ? h('em', { 'aria-label': `${fresh()} new` }, String(fresh())) : null);
  return [
    h('div.top', {},
      h('h1', {}, h('button.channel', { id: 'ch', disabled: !(calm || m === 'hear'), 'aria-label': `${channel().name}, back to channels`, onclick: () => { stopHands('Hands-free is off now'); inside = false; draw(); } }, icon('back', 24), avatar(channel(), calm), h('span', {}, channel().name))),
      h('div.right', {}, h('button.pill' + (calm ? '.' + signalNow() : ''), { id: 'signal', disabled: !(calm || m === 'hear'), 'aria-label': `Signal: ${SIGNAL[signalNow()]}`, onclick: () => open('signal') }, signalBars(signalNow()), SIGNAL[signalNow()]), calm && h('button.x', { id: 'nt', 'aria-label': 'Settings', onclick: () => open('settings') }, icon('settings', 26)))),
    h('div.tools', {},
      m === 'rec' && h('button.chip', { id: 'cancel', onclick: () => stopRecording(false) }, icon('x', 20), 'Cancel'),
      (m === 'hear' || m === 'next') && gate?.state === 'open' && soft && h('button.chip.full', { id: 'louder', onclick: () => { setSoft(false); draw(); } }, icon('sound', 20), 'Louder'),
      (m === 'hear' || m === 'next') && gate && gate.state !== 'shut' && gate.state !== 'ask' && h('button.chip', { id: 'nm', onclick: toggleMute }, icon('mute', 20), 'Silent'),
      hands && m !== 'rec' && m !== 'alert' && h('button.chip.full', { id: 'hf', 'aria-pressed': 'true', onclick: () => stopHands('Hands-free is off') }, icon('hands', 20), 'Hands-free on'),
      calm && !hands && [
        priv && h('button.chip.full', { id: 'priv', 'aria-label': `Stop private talk with ${nameOf(priv)}`, onclick: () => talkTo(priv) }, icon('x', 20), `Private: ${nameOf(priv)}`),
        last && !blocked.has(last.from) && h('button.chip', { id: 'rep', onclick: replay }, icon(playing?.id === 'replay' ? 'pause' : 'replay', 20), `${playing?.id === 'replay' ? 'Playing' : 'Replay'} ${nameOf(last.from)}`),
        h('button.chip', { id: 'hf', 'aria-pressed': 'false', onclick: startHands }, icon('hands', 20), 'Hands-free'),
        h('button.chip' + (opt.outside ? '.full' : ''), { id: 'out', 'aria-pressed': String(opt.outside), onclick: toggleOutside }, icon('walk', 20), 'Outside'),
        h('button.chip', { id: 'inv', onclick: () => open('invite') }, icon('invite', 20), 'Invite'),
        h('button.chip' + (opt.fx === 'none' ? '' : '.full'), { id: 'fx', onclick: () => open('fx') }, icon('wand', 20), opt.fx === 'none' ? 'Voice' : EFFECTS.find(([k]) => k === opt.fx)?.[1])]),
    ...tripBars(),
    h('div.stage', {},
      h('div.ring' + (calm && hex(lookOf(current).color) ? '.own' : ''), { style: calm && hex(lookOf(current).color) && `border-color:${hex(lookOf(current).color)}` }),
      loud && [h('div.halo.a'), h('div.halo.b')],
      people.map((f, i) => {
        const a = (i / Math.max(people.length, 1)) * 2 * Math.PI - (people.length === 1 ? Math.PI / 2 : 0.75 * Math.PI);
        const cls = [online(f.id) ? '' : '.away', blocked.has(f.id) ? '.blocked' : '', live.floor?.id === f.id && !blocked.has(f.id) ? '.loud' : '', live.queue.includes(f.id) ? '.hand' : ''].join('');
        return h('button.friend' + cls, { id: 'f' + f.id, disabled: !calm && m !== 'hear', style: `left:${50 + 50 * Math.cos(a)}%;top:${50 + 50 * Math.sin(a)}%;opacity:${blocked.has(f.id) ? 0.45 : 1}`, 'aria-label': `${f.name}, ${blocked.has(f.id) ? 'blocked' : online(f.id) ? isSilent(f.id) ? 'silent mode' : statusOf(f.id) || 'online' : 'away'}${trips[f.id] ? ', on a trip' : homeOf(f.id) ? ', home safe' : ''}`, onclick: () => open({ who: f.id }) },
          h('span.face', {}, first(f.name), (trips[f.id] || homeOf(f.id)) && !live.queue.includes(f.id) && h('i.badge', {}, icon(trips[f.id] ? 'pin' : 'home', 14))), h('b', {}, f.name), (isSilent(f.id) || statusOf(f.id)) && h('small', {}, isSilent(f.id) ? 'Silent' : statusOf(f.id)));
      }),
      h('button.talk' + (m === 'hear' ? '.line' : hands && calm ? '.listen' : ''), { id: 'talk', disabled: calm && (status !== 'online' || !!hands), onpointerdown: touchDown, onclick: (e) => { if (!e.detail) press(); }, oncontextmenu: (e) => e.preventDefault() }, button[0] ? icon(button[0], 50) : bars(), button[1])),
    h('div.words', { id: 'words', 'aria-live': 'polite' }, h('h2', {}, title), h('p', { id: 'sub' }, sub)),
    hands && m !== 'rec' && m !== 'alert' ? h('button.big.stop', { id: 'hfstop', onclick: () => stopHands('Hands-free is off') }, icon('x', 22), 'Stop hands-free') : h('nav', { 'aria-label': 'Main' }, calm && [
      nav(quiet ? 'mute' : 'sound', quiet ? 'Silent on' : 'Silent', { id: 'nm', 'aria-pressed': String(quiet), onclick: toggleMute }),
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
  if (ask.trip) return box('End your trip too?', h('p', {}, 'Your friends can still see where you are.'), h('div.two', {}, h('button.line2', { id: 'no', onclick: askHome }, 'Keep sharing'), h('button.big', { id: 'yes', onclick: () => { ask.end = true; askHome(); } }, 'End trip')));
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

function toggleOutside() { const was = !!hands; stopHands(); opt.outside = !opt.outside; save(); say(opt.outside ? (was ? 'Hands-free is off now. ' : '') + 'Outside mode is on. Your phone only vibrates until you tap Listen.' : 'Outside mode is off'); draw(); }
function toggleMute() {
  quiet = !quiet;
  if (quiet) sound.liveClear();
  save();
  tellClosed();
  watch();
  room?.send({ k: 'st', st: me.st || 'free', silent: quiet });
  say(quiet ? 'Silent mode is on. Talk is saved in your voice log. Emergencies still sound.' : 'Silent mode is off. You’ll hear friends again.', null, 5000);
  draw();
}

// ---------- nudges, for a friend who is silent or away ----------
const nudges = {}, nudgedMe = {}; // both: channel and friend -> how it stands. Only kept while the app is open.
const isSilent = (id) => !!live.members.find((p) => p.id === id)?.silent;
function nudge(id) {
  if (status !== 'online') return say('No connection, so it wasn’t sent');
  room.send({ k: 'nudge', id: code(), to: id, chName: channel().name });
}
/** The server counts, so closing the app doesn't give more nudges. */
function nudgesLeft(m) {
  if (typeof m.to !== 'string' || blocked.has(m.to)) return;
  const left = Math.max(0, Math.min(3, +m.left || 0));
  nudges[`${current} ${m.to}`] = { left, until: performance.now() + (+m.wait || 0) };
  if (m.here) { ping(740, 0.1, 2); notice(channel().name, `${nameOf(m.to)} is here`, 'keep'); say(`${nameOf(m.to)} saw your nudge. “I’m here”`, null, 7000); }
  else if (m.sent) say(left ? `You nudged ${nameOf(m.to)}. ${left} left` : `You nudged ${nameOf(m.to)}. You can nudge again in 5 minutes`, null, 5000);
  else if (m.sent === false) say(`Wait ${clock(+m.wait)} to nudge ${nameOf(m.to)} again`);
  draw();
}
function onNudge(m) {
  if (typeof m.id !== 'string' || typeof m.by !== 'string') return;
  room?.send({ k: 'nudgeok', id: m.id }); // now the server can forget it
  if (blocked.has(m.by) || done.includes(m.id)) return;
  finished(m.id);
  const name = String(m.name || nameOf(m.by)).slice(0, 20), at = +m.at || Date.now(), text = `${name} nudged you`;
  nudgedMe[`${current} ${m.by}`] = at;
  ping(740, 0.1, 2);
  if (!quiet) buzz([200, 100, 200]);
  notice(text, `In ${channel().name}. Tap to answer.`, 'keep');
  say(Date.now() - at > 60_000 ? `${text}, ${homeTime(at)}` : text, { label: 'I’m here', run: () => imHere(m.by) }, 15_000);
  draw();
}
function imHere(id) {
  if (status !== 'online') return say('No connection, so it wasn’t sent');
  delete nudgedMe[`${current} ${id}`];
  room.send({ k: 'here', to: id });
  say(`${nameOf(id)} knows you’re here`);
  draw();
}
function nudgeButton(f) {
  if (!(f.app >= 3)) return h('p.dim', {}, `To get nudges, ${f.name} needs the newest version of the app.`);
  const x = nudges[`${current} ${f.id}`], wait = x && !x.left ? x.until - performance.now() : 0;
  return h('button.line2.center', { id: 'nudge', disabled: wait > 0, 'data-until': wait > 0 && x.until, onclick: () => nudge(f.id) }, icon('hand', 22), h('span', {}, wait > 0 ? `Nudge again in ${clock(wait + 999)}` : x && x.left && x.left < 3 ? `Nudge, ${x.left} left` : 'Nudge'));
}

function open(s) { if (s !== 'look') dropDraft(); sheet = s; sure = false; ask = null; checking = null; draw(); }
let sure = false;
function drawSheet() {
  const box = $('sheet'), focus = document.activeElement?.id, typed = $('newname')?.value, typedTitle = $('title')?.value, typedSpot = $('spotat')?.value;
  const kids = [];
  if (sheet && me.name) {
    const [title, body] = sheetBody();
    kids.push(h('div.shade', { onclick: () => open(null) }), h('section.sheet', { role: 'dialog', 'aria-label': title }, h('header', {}, h('h2', {}, title), h('button.x', { id: 'close', 'aria-label': 'Close', onclick: () => open(null) }, icon('x'))), body));
  }
  if (ask) kids.push(...drawAsk());
  if (homing) kids.push(h('div.toast.undo', {}, h('span', {}, `Sending “I’m home” in ${homing.left}`), h('button', { id: 'undo', onclick: undoHome }, 'Undo')));
  else if (toast) kids.push(h('div.toast', { role: 'status' }, h('span', {}, toast.text), toast.action && h('button', { onclick: () => { const run = toast.action.run; toast = null; run(); } }, toast.action.label)));
  const scroll = box.querySelector('.sheet')?.scrollTop;
  box.replaceChildren(...kids);
  if (scroll) box.querySelector('.sheet')?.scrollTo(0, scroll);
  if (typed && $('newname')) $('newname').value = typed;
  if (typedSpot && $('spotat')) $('spotat').value = typedSpot;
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
    return [f.name, [h('p', {}, b ? 'Blocked. You can’t hear each other.' : !known ? 'Not in this channel' : online(f.id) ? isSilent(f.id) ? 'Silent mode. They won’t hear you live, but it’s saved in their voice log.' : `Online now${statusOf(f.id) ? `. ${statusOf(f.id)}` : ''}` : 'Away. They’ll get your voicemail when they open the app.'),
      !b && trips[f.id] && [h('p', {}, `On a trip. ${seenWords(f.id)}.`), h('button.line2.center', { onclick: () => trips[f.id] && openMap(mapPin(trips[f.id])) }, icon('pin', 22), 'Open map')],
      !b && homeOf(f.id) && h('p', {}, `Home safe, ${homeTime(homeOf(f.id).at)}`),
      known && !b && nudgedMe[`${current} ${f.id}`] && h('button.big', { id: 'here', onclick: () => imHere(f.id) }, icon('check', 22), 'Tell them I’m here'),
      known && !b && (!online(f.id) || isSilent(f.id)) && nudgeButton(f),
      known && !b && online(f.id) && h('button.big', { id: 'ptalk', onclick: () => talkTo(f.id) }, icon('lock', 22), priv === f.id ? 'Stop private talk' : 'Talk privately'),
      places[f.id] && h('button.line2', { onclick: () => openMap(places[f.id]) }, `Open their location, ${when(places[f.id].at)}`),
      known && !b && h(online(f.id) ? 'button.line2.center' : 'button.big', { id: 'vmto', onclick: () => record(f.id) }, icon('mic', 22), 'Record a voicemail'),
      log.length ? h('div.log', {}, log.slice(0, 50).map(entry)) : !b && h('p.dim', {}, 'Your voicemails to each other show here. Play them anytime.'),
      known && h('button.line2', { onclick: () => { if (!b) blockTrip(f.id); b ? blocked.delete(f.id) : blocked.add(f.id); save(); room?.sendBlocked(); sheet = null; say(b ? `${f.name} is unblocked` : `${f.name} is blocked`); draw(); } }, b ? 'Unblock' : 'Block')]];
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
    case 'signals': return ['Quick signals', [h('button.home', { id: 'home', onclick: askHome }, icon('home', 34), h('span', {}, h('strong', {}, 'I’m home'), h('small', {}, 'Away friends see it later'))), h('div.two', {}, SIGNALS.map((t) => h('button.sig', { onclick: () => signal(t) }, t))),
      h('h3', {}, 'Fun sounds'), h('div.two', {}, SOUNDS.map((x) => h('button.sig.low', { onclick: () => sendSound(x) }, x[1]))),
      h('button.line2.center', { id: 'place', onclick: () => { ask = { place: true }; drawSheet(); } }, icon('pin', 22), 'Send my location'),
      h('button.line2.center', { id: 'trip', onclick: () => trip ? stopTrip('stop') : open('trip') }, icon('walk', 22), trip ? 'Stop my trip' : 'Start a trip')]];
    case 'trip': return ['Start a trip', tripBody()];
    case 'spot': return ['Where to?', spotBody()];
    case 'signal': return ['Your signal', [
      [['good', 'Fast enough for clear voice.'], ['weak', opt.weak === 'off' ? 'Slow. Your voice may be late.' : 'Slow. The app sends less data.'], ['offline', 'No internet. Voicemail sends when you’re back.']].map(([s, about]) =>
        h('div.means', {}, h('div', {}, h('span.pill.' + s, {}, signalBars(s), SIGNAL[s])), h('span', {}, about))),
      h('h3', {}, 'Weak signal mode'),
      WEAK.map(([k, name, about]) => h('button.choice' + (opt.weak === k ? '.pick' : ''), { id: 'w-' + k, 'aria-pressed': String(opt.weak === k), onclick: () => { opt.weak = k; save(); draw(); } }, h('span', {}, h('strong', {}, name), h('small', {}, about)), opt.weak === k && icon('check')))]];
    case 'fx': return ['Your voice', [h('p', {}, 'Friends hear you like this, live and in voicemail.'), h('div.two', {}, EFFECTS.map(([k, name]) => h('button.sig' + (opt.fx === k ? '.pick' : ''), { 'aria-pressed': String(opt.fx === k), onclick: () => { opt.fx = k; save(); draw(); } }, name))),
      h('button.line2', { id: 'check', onclick: soundCheck }, 'Try it on myself'), checkWords()]];
    case 'log': return ['Voice log', [friends().some((f) => f.pub && !blocked.has(f.id)) && inside && h('button.big', { id: 'vmall', onclick: () => record('*') }, icon('mic', 22), 'Record for everyone'), inbox.length ? h('div.log', {}, inbox.slice(0, 200).map(entry)) : h('p', {}, 'No voicemails yet. Tap a friend to send them one.')]];
    case 'look': return ['Channel look', lookBody()];
    case 'settings': return ['Settings', [
      started && inside && h('button.choice', { id: 'look', onclick: openLookSheet }, h('span.what', {}, avatar(channel()), h('span', {}, h('strong', {}, 'Channel look'), h('small', {}, 'Photo and color'))), icon('pencil', 22)),
      h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); setName($('newname').value); } }, h('label', { for: 'newname' }, h('strong', {}, 'Your name')),
        h('input', { type: 'text', id: 'newname', maxlength: 20, value: me.name }), h('button.big', { type: 'submit', id: 'savename' }, 'Save name')),
      h('strong', {}, 'Your status'), h('div.two', {}, STATUS.map(([k, name]) => h('button.sig.low' + ((me.st || 'free') === k ? '.pick' : ''), { 'aria-pressed': String((me.st || 'free') === k), onclick: () => setStatus(k) }, name))),
      canPush && toggle('push', opt.push, 'Notifications when closed', opt.push ? 'On for channels you’ve opened on this phone.' : 'Get a notification for voicemail, “I’m home” and emergencies.', togglePush),
      iPhone && !installed && !canPush && h('p.dim', {}, 'To get notifications when the app is closed, put it on your Home Screen first.'),
      canBuzz && toggle('vib', opt.vib, 'Vibrate first', 'After a quiet moment, your phone vibrates and waits 5 seconds. Then your friend’s voice plays quietly until you tap Louder or talk back.', () => flip('vib')),
      toggle('clean', opt.clean, 'Noise cancelling', 'Removes background noise from your voice.', () => flip('clean')),
      h('button.switch', { id: 's-weak', onclick: () => open('signal') }, h('span', {}, 'Weak signal mode', h('small', {}, 'Uses about a tenth of the data, for weak signal or low load. It still needs mobile data. Everyone needs the newest version, or it uses about a quarter.')), h('span.now', {}, WEAK.find(([k]) => k === opt.weak)?.[1])),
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
setInterval(() => { const n = $('nudge'); if (n?.dataset.until) { const wait = n.dataset.until - performance.now(); if (wait > 0) n.lastChild.textContent = `Nudge again in ${clock(wait + 999)}`; else drawSheet(); } }, 500);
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
