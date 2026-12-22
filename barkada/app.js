import { Room } from './net.js';
import { Sound } from './sound.js';
import { encode, decode, loudness, bytes, join } from './codec.js';
import { makeKeys, lock, unlock } from './crypt.js';
import { all, get, put, remove, settings } from './store.js';

const WEEK = 7 * 24 * 3600e3, MAX_VOICEMAIL = 30_000;
const $ = (id) => document.getElementById(id);
const code = (n = 20) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');

// ---------- small helpers for drawing ----------
const ICON = {
  mic: 'M12 2.5a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0v-6a3 3 0 0 1 3-3zM5 11.5a7 7 0 0 0 14 0M12 18.5v3', down: 'M6 9l6 6 6-6', x: 'M6 6l12 12M18 6L6 18',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  replay: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.500', invite: 'M12 5v14M5 12h14', voicemail: 'M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4', signal: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  alert: 'M12 3l9.500 17h-19zM12 10v4M12 17v.01', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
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
let done = settings.get('done', []); // voicemails already received by someone
let quiet = settings.get('quiet', false);
const save = () => { settings.set('me', me); settings.set('channels', channels); settings.set('current', current); settings.set('blocked', [...blocked]); settings.set('done', done.slice(-300)); settings.set('quiet', quiet); };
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
function acceptInvite() {
  if (!invited) return;
  if (!known()) { channels.push(invited); current = invited.code; }
  else if (!installed) current = invited.code; // the Home Screen icon reopens whichever channel was used last
  invited = null;
}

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
// iPhones save the current address, channel included. A manifest would replace it with the plain page, so only others get one.
if (!iPhone) document.head.append(h('link', { rel: 'manifest', href: 'manifest.json' }));

function joinLink(link) {
  const at = link.indexOf('#');
  invited = null;
  if (at >= 0) readInvite(link.slice(at).trim());
  if (!invited) return say('That isn’t a Barkada Talk link');
  sheet = null;
  if (started) { const same = invited.code === current; if (!known()) channels.push(invited); current = invited.code; invited = null; if (!same) return enter(); }
  draw();
}
window.barkadaJoin = joinLink; // the Android app calls this when someone opens an invite

// ---------- live state ----------
const sound = new Sound();
let room = null, status = 'connecting', started = false, starting = false, error = '', wake = null;
let live = { members: [], floor: null, turn: null, queue: [] };
let floorSince = 0, turnUntil = 0, wasMine = false, wasTurn = false;
let recording = null; // { to, chunks, began } while leaving a voicemail
let note = null;      // a voicemail on its way
let alert = null;     // an emergency on screen
let heard = [], last = null; // the last live talk, for Replay
let sheet = null, toast = null, toastTimer, inbox = [], playing = null, levelNow = 0;

const friends = () => channel()?.friends || [];
const online = (id) => live.members.some((m) => m.id === id);
const nameOf = (id) => live.members.find((m) => m.id === id)?.name || friends().find((f) => f.id === id)?.name || 'Friend';
const fresh = () => inbox.filter((v) => !v.played).length;
function mode() {
  if (!started) return 'join';
  if (alert) return 'alert';
  if (recording) return 'rec';
  if (live.floor?.id === me.id) return 'talk';
  if (live.floor) return live.queue.includes(me.id) ? 'next' : 'hear';
  if (live.turn?.id === me.id) return 'turn';
  if (note) return 'note';
  return 'idle';
}

// ---------- starting ----------
async function begin(name) {
  if (starting) return;
  starting = true;
  me.name = name.trim().slice(0, 20);
  error = '';
  draw();
  try {
    await sound.start(onFrame);
    if (!me.pub) Object.assign(me, await makeKeys());
  } catch (e) {
    starting = false;
    error = e.name === 'NotAllowedError' ? 'Allow the microphone for this page, then tap Start again.' : 'The microphone didn’t start. Reload the page and try again.';
    if (!window.isSecureContext) error = 'Open this page with https:// so the microphone can work.';
    sound.ctx?.close().catch(() => {});
    return draw();
  }
  acceptInvite();
  if (!channels.length) channels.push({ code: code(), name: 'Barkada', friends: [] });
  current = channel().code;
  started = true;
  native?.started(channel().name);
  starting = false;
  save();
  await loadInbox();
  stayAwake();
  enter();
}

function enter() {
  room?.close();
  live = { members: [], floor: null, turn: null, queue: [] };
  note = last = null;
  heard = [];
  wasMine = wasTurn = false;
  sound.record(false);
  sound.liveClear();
  setLevel(0);
  save();
  history.replaceState(null, '', new URL(inviteLink()).hash); // so a Home Screen icon opens this channel
  const mine = (room = new Room({
    code: channel().code, me, blocked: () => blocked,
    onMessage: (m) => { if (room === mine) receive(m); },
    onStatus: (s) => {
      if (room !== mine) return;
      status = s;
      if (s === 'online') sendWaiting();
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
  if (m.k === 'audio') return onVoice(from, m.d);
  if (m.k === 'sig') {
    const text = String(m.t || '').slice(0, 40);
    native?.notify(channel().name, `${nameOf(from)}: ${text}`);
    if (!quiet) sound.beep(660, 0.1, 2);
    say(`${nameOf(from)}: ${text}`, null, 7000);
  } else if (m.k === 'sos') {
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
    if (note?.id === m.id) { note = null; say(`${nameOf(m.by)} got your voicemail`); }
  } else if (m.k === 'got') { remove('carry', m.id).catch(() => {}); if (note?.id === m.id) { note.safe = true; draw(); } } else if (m.k === 'dup') {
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

  // Remember friends so you can leave a voicemail when they're away.
  for (const p of live.members) {
    if (p.id === me.id) continue;
    const known = friends().find((f) => f.id === p.id);
    if (known) Object.assign(known, { name: p.name, pub: p.pub });
    else channel().friends.push({ id: p.id, name: p.name, pub: p.pub });
  }
  // Someone who switched browsers or reinstalled shows up as a new person. Drop their old entry.
  const here = new Set(live.members.map((p) => p.id)), names = new Set(live.members.filter((p) => p.id !== me.id).map((p) => p.name.toLowerCase()));
  channel().friends = friends().filter((f) => here.has(f.id) || !names.has(f.name.toLowerCase()));
  save();

  const mine = live.floor?.id === me.id, hearing = live.floor && !mine;
  if (mine && !wasMine) {
    sound.beep(880);
    sound.record(true);
    buzz(40);
  }
  if (!mine && wasMine) { if (!recording) sound.record(false); setLevel(0); buzz(20); }
  wasMine = mine;

  if (hearing && before.floor?.id !== live.floor.id) { heard = []; if (!quiet && !blocked.has(live.floor.id)) sound.beep(880, 0.08); }
  if (before.floor && before.floor.id !== me.id && before.floor.id !== live.floor?.id) endOfTalk(before.floor.id);

  const myTurn = live.turn?.id === me.id;
  if (myTurn && !wasTurn) { sound.beep(1040, 0.12, 2); buzz([80, 60, 80]); }
  wasTurn = myTurn;
  if (recording && mine) stopRecording();
  draw();
}

function onVoice(from, d) {
  const data = bytes(d);
  if (!data || data.length > 4000 || live.floor?.id !== from) return;
  heard.push(data);
  const pcm = decode(data);
  setLevel(loudness(pcm));
  if (quiet || recording || playing) return;
  if (!sound.ready) { sound.wake().catch(() => {}); if (toast?.id !== 'tap') say('Your sound is paused. Tap here to hear.', { label: 'Turn on', run: () => { sound.wake().catch(() => {}); drawSheet(); } }, 20_000, 'tap'); }
  sound.live(pcm);
}

async function endOfTalk(from) {
  setLevel(0);
  sound.liveEnd();
  const chunks = heard;
  heard = [];
  if (!chunks.length || blocked.has(from)) return;
  const voice = join(chunks);
  last = { from, voice };
  if (quiet) {
    await put('inbox', { id: code(), ch: channel().code, chName: channel().name, from, name: nameOf(from), at: Date.now(), voice, played: false });
    await loadInbox();
  } else sound.beep(520, 0.08);
  draw();
}

// ---------- talking ----------
function onFrame(pcm) {
  setLevel(loudness(pcm));
  const data = encode(pcm);
  if (testing) { testing.push(data); testLevel(loudness(pcm)); return; }
  if (recording) {
    recording.chunks.push(data);
    if (performance.now() - recording.began >= MAX_VOICEMAIL) stopRecording();
  } else if (live.floor?.id === me.id) room?.send({ k: 'audio', d: data });
}

const noMic = () => { if (sound.stream) return false; say('This device has no microphone, so you can only listen'); return true; };
function press() {
  sound.stopClip();
  if (['idle', 'turn', 'hear'].includes(mode()) && noMic()) return;
  switch (mode()) {
    case 'idle':
    case 'turn':
      room?.send({ k: 'want' });
      break;
    case 'talk': sound.record(false); room?.send({ k: 'stop' }); break;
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

// ---------- voicemail ----------
function record(to) {
  if (noMic()) return;
  sheet = null;
  sound.stopClip();
  sound.liveClear();
  recording = { to, chunks: [], began: performance.now() };
  sound.beep(880);
  setTimeout(() => recording && sound.record(true), 180);
  draw();
}

async function stopRecording() {
  const r = recording;
  if (!r) return;
  recording = null;
  sound.record(false);
  setLevel(0);
  draw();
  const friend = friends().find((f) => f.id === r.to);
  if (r.chunks.length < 10 || !friend?.pub) return say(friend?.pub ? 'That was too short, so it wasn’t sent' : 'You need to meet online once first');
  try {
    const locked = await lock(join(r.chunks), friend.pub);
    const m = { k: 'vm', id: code(), ch: channel().code, chName: channel().name, from: me.id, name: me.name, to: r.to, at: Date.now(), ...locked };
    await put('carry', m);
    if (online(r.to)) say(`Sending to ${friend.name}`);
    note = { id: m.id, to: r.to, safe: false, at: new Date() };
    room?.send(m);
    draw();
  } catch (e) { console.warn(e); say('The voicemail couldn’t be saved'); }
}

async function onVoicemail(m) {
  if (typeof m.id !== 'string' || typeof m.to !== 'string' || !bytes(m.d) || bytes(m.d).length > 900_000 || m.ch !== channel().code) return;
  const clean = { k: 'vm', id: m.id, ch: m.ch, chName: String(m.chName || '').slice(0, 20), from: String(m.from), name: String(m.name || 'Friend').slice(0, 20), to: m.to, at: +m.at || Date.now(), iv: String(m.iv), epk: String(m.epk), d: bytes(m.d).slice() };
  if (m.to !== me.id) return;
  room?.send({ k: 'ack', id: m.id });
  if (done.includes(m.id) || blocked.has(clean.from) || (await get('inbox', m.id))) return;
  finished(m.id);
  try {
    const voice = await unlock(clean, me.priv);
    await put('inbox', { id: m.id, ch: clean.ch, chName: clean.chName, from: clean.from, name: clean.name, at: clean.at, voice, played: false });
    await loadInbox();
    if (!quiet) sound.beep(740, 0.1, 3);
    buzz([60, 60, 60]);
    native?.notify('Voicemail', `${clean.name} sent you a voicemail`);
    say(`${clean.name} sent you a voicemail`, { label: 'Play', run: () => { sheet = 'voicemail'; draw(); play(m.id); } }, 12_000);
    draw();
  } catch { console.warn('a voicemail could not be opened'); }
}

function finished(id) {
  if (!done.includes(id)) done.push(id);
  save();
  remove('carry', id).catch(() => {});
}

/** Send any voicemail recorded while there was no connection. */
async function sendWaiting() {
  for (const m of await all('carry')) if (m.ch === current) room?.send(m);
}

async function loadInbox() { inbox = (await all('inbox')).sort((a, b) => b.at - a.at); }

async function play(id) {
  if (playing?.id === id) { sound.stopClip(); return; }
  const v = inbox.find((x) => x.id === id);
  if (!v || recording) return;
  sound.liveClear();
  sound.play(bytes(v.voice), (at) => { playing = at === null ? null : { id, at };
    const bar = document.querySelector('.progress i');
    if (playing && bar) bar.style.width = `${at * 100}%`; else drawSheet(); // don't redraw buttons while someone may be tapping them
  });
  playing = { id, at: 0 };
  if (!v.played) { v.played = true; await put('inbox', v); }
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
const buzz = (p) => navigator.vibrate?.(p);
function say(text, action = null, ms = 3200, id = null) {
  toast = { text, action, id };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast = null; drawSheet(); }, ms);
  drawSheet();
}

// ---------- channels ----------
function pick(c) { sheet = null; if (c !== current) { current = c; enter(); } else draw(); }
function create(name) { const c = { code: code(), name: name.trim().slice(0, 20), friends: [] }; channels.push(c); current = c.code; enter(); sheet = 'invite'; draw(); }
function leave() {
  const gone = channel();
  channels = channels.filter((c) => c !== gone);
  if (!channels.length) channels.push({ code: code(), name: 'Barkada', friends: [] });
  current = channels[0].code;
  sheet = null;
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
  $('app').replaceChildren(...(m === 'join' ? drawJoin() : m === 'note' ? drawNote() : drawTalk(m)));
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
  const field = h('input', { type: 'text', id: 'name', maxlength: 20, autocomplete: 'given-name', placeholder: 'Your name', 'aria-label': 'Your name', value: me.name });
  const go = (e) => { e.preventDefault(); if (field.value.trim()) begin(field.value); else field.focus(); };
  return [h('form.join', { onsubmit: go },
    h('h1', {}, invited && !known() ? `Join ${invited.name}` : 'What should your friends call you?'),
    invited && !known() && h('p', {}, 'Type your name, then tap Start and allow the microphone.'),
    field,
    h('button.big', { type: 'submit', disabled: starting }, starting ? 'Starting…' : 'Start'),
    native && !invited && h('button.line2', { type: 'button', id: 'have', onclick: () => open('paste') }, 'I have a friend’s link'),
    android && h('a.line2.center', { href: appLink() }, invited ? 'Open in the Android app' : 'Get the Android app'),
    !android && !installed && !insideApp && h('button.line2', { type: 'button', id: 'get', onclick: () => open('install') }, 'Put it on my Home Screen'),
    error && h('p.error', { role: 'alert' }, error),
    h('p', {}, 'Your mic only sends your voice while the screen is red.'))];
}

function words(m) {
  const others = live.members.filter((p) => p.id !== me.id);
  const secs = () => `${clock(performance.now() - floorSince)} of 1:00`;
  switch (m) {
    case 'talk': return ['You’re talking', secs()];
    case 'rec': return [`Voicemail for ${nameOf(recording.to)}`, `${clock(performance.now() - recording.began)} of 0:30`];
    case 'hear': return blocked.has(live.floor.id) ? ['Someone is talking', 'You blocked this person'] : [`${nameOf(live.floor.id)} is talking`, quiet ? 'Quiet mode, saved as voicemail' : 'Want to talk next? Raise your hand'];
    case 'next': { const place = live.queue.indexOf(me.id); return [place ? `${place} ahead of you` : 'You’re next', `${nameOf(live.floor.id)} can see your hand`]; }
    case 'turn': return ['Your turn', `Tap within ${Math.max(1, Math.ceil((turnUntil - performance.now()) / 1000))} seconds`];
    case 'alert': return alert.from === me.id ? ['Alert sent', `To ${alert.count === 1 ? '1 friend' : alert.count + ' friends'} online. This does not call 911.`] : [`${nameOf(alert.from)} needs help`, 'Talk to them or call them now. This does not call 911.'];
  }
  if (status === 'elsewhere') return ['Open in another tab', 'Close this one, or reload it to talk here'];
  if (status !== 'online') return navigator.onLine ? ['Connecting…', 'This can take a few seconds'] : ['No internet', 'You can still leave voicemail. It sends when you’re back.'];
  if (live.turn) return [`${nameOf(live.turn.id)}’s turn`, 'They have a few seconds to talk'];
  if (!others.length) return ['Nobody else is here yet', friends().length ? 'Tap a friend to leave a voicemail' : 'Tap Invite and send the link'];
  return [others.length === 1 ? '1 friend online' : `${others.length} friends online`, quiet ? 'Quiet mode is on' : 'Tap Talk, they hear you anywhere'];
}

function drawTalk(m) {
  const calm = m === 'idle', loud = m === 'talk' || m === 'rec' || m === 'hear' || m === 'next';
  const people = [...friends()].sort((a, b) => online(b.id) - online(a.id)).slice(0, 8);
  const button = { idle: ['mic', live.turn ? 'Raise hand' : 'Talk'], turn: ['mic', 'Talk'], talk: [null, 'Stop'], rec: [null, 'Stop'], hear: [null, 'Raise hand'], next: [null, 'Lower hand'], alert: ['x', 'Close'] }[m];
  const [title, sub] = words(m);
  const bars = () => h('div.bars', { 'aria-hidden': 'true' }, [0.45, 0.75, 1, 0.75, 0.45].map((k) => h('i', { style: `--k:${k}` })));
  const nav = (name, label, props) => h('button', { type: 'button', ...props }, icon(name), label, name === 'voicemail' && fresh() ? h('em', { 'aria-label': `${fresh()} new` }, String(fresh())) : null);
  return [
    h('div.top', {},
      h('h1', {}, h('button.channel', { id: 'ch', disabled: !(calm || m === 'hear' || m === 'next'), 'aria-label': `${channel().name}, switch channel`, onclick: () => open('channels') }, h('span', {}, channel().name), icon('down', 22))),
      h('span.pill', {}, status === 'online' ? 'Online' : navigator.onLine ? 'Connecting' : 'No internet')),
    h('div.tools', {}, calm && [
      h('button.chip', { id: 'inv', onclick: () => open('invite') }, icon('invite', 20), 'Invite'),
      last && !blocked.has(last.from) && h('button.chip', { id: 'rep', onclick: replay }, icon(playing?.id === 'replay' ? 'pause' : 'replay', 20), `${playing?.id === 'replay' ? 'Playing' : 'Replay'} ${nameOf(last.from)}`)]),
    h('div.stage', {},
      h('div.ring'),
      loud && [h('div.halo.a'), h('div.halo.b')],
      people.map((f, i) => {
        const a = (i / Math.max(people.length, 1)) * 2 * Math.PI - (people.length === 1 ? Math.PI / 2 : 0.75 * Math.PI);
        const cls = [online(f.id) ? '' : '.away', blocked.has(f.id) ? '.blocked' : '', live.floor?.id === f.id && !blocked.has(f.id) ? '.loud' : '', live.queue.includes(f.id) ? '.hand' : ''].join('');
        return h('button.friend' + cls, { id: 'f' + f.id, disabled: !calm && m !== 'hear', style: `left:${50 + 50 * Math.cos(a)}%;top:${50 + 50 * Math.sin(a)}%;opacity:${blocked.has(f.id) ? 0.45 : 1}`, 'aria-label': `${f.name}, ${blocked.has(f.id) ? 'blocked' : online(f.id) ? 'online' : 'away'}`, onclick: () => open({ who: f.id }) },
          h('span.face', {}, first(f.name)), h('b', {}, f.name));
      }),
      h('button.talk' + (m === 'hear' ? '.line' : ''), { id: 'talk', disabled: calm && status !== 'online', onclick: press }, button[0] ? icon(button[0], 50) : bars(), button[1])),
    h('div.words', { id: 'words', 'aria-live': 'polite' }, h('h2', {}, title), h('p', { id: 'sub' }, sub)),
    h('nav', { 'aria-label': 'Main' }, calm && [
      nav('voicemail', 'Voicemail', { id: 'nv', onclick: () => open('voicemail') }),
      nav('signal', 'Signals', { id: 'ns', onclick: () => open('signals') }),
      nav('alert', 'Emergency', { id: 'ne', 'aria-label': 'Emergency, hold for 2 seconds', onpointerdown: sosDown, onpointerup: sosUp, onpointerleave: sosUp, onkeydown: sosDown, onkeyup: sosUp, oncontextmenu: (e) => e.preventDefault() }),
      nav('settings', 'Settings', { id: 'nt', onclick: () => open('settings') })]),
  ];
}

function drawNote() {
  const n = nameOf(note.to);
  const step = (cls, mark, title, sub) => [h('div.track' + cls, {}, h('span.face' + (cls ? '' : '.away'), {}, mark)), h('div', {}, h('strong', {}, title), sub)];
  return [h('div.note', {}, h('h1', {}, `Your voicemail is on its way to ${n}`),
    h('div.steps', {},
      step('', first(n), n, 'We’ll tell you when it arrives'),
      note.safe ? step('.solid', icon('tick'), 'Safe on the server', 'Locked, so only they can listen') : null,
      step('.last', icon('mic'), 'You', `Left it at ${note.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`)),
    h('p', {}, note.safe ? `It arrives when ${n} opens the app. You can close yours.` : 'It sends as soon as you have internet.')),
  h('button.big', { onclick: () => { note = null; draw(); } }, `Back to ${channel().name}`)];
}

function open(s) { sheet = s; sure = false; checking = null; draw(); }
let sure = false;
function drawSheet() {
  const box = $('sheet'), focus = document.activeElement?.id, typed = $('newname')?.value;
  const kids = [];
  if (sheet && (started || ['install', 'paste'].includes(sheet))) {
    const [title, body] = sheetBody();
    kids.push(h('div.shade', { onclick: () => open(null) }), h('section.sheet', { role: 'dialog', 'aria-label': title }, h('header', {}, h('h2', {}, title), h('button.x', { id: 'close', 'aria-label': 'Close', onclick: () => open(null) }, icon('x'))), body));
  }
  if (toast) kids.push(h('div.toast', { role: 'status' }, h('span', {}, toast.text), toast.action && h('button', { onclick: () => { const run = toast.action.run; toast = null; run(); } }, toast.action.label)));
  const scroll = box.querySelector('.sheet')?.scrollTop;
  box.replaceChildren(...kids);
  if (scroll) box.querySelector('.sheet')?.scrollTo(0, scroll);
  if (typed && $('newname')) $('newname').value = typed;
  if (focus && box.contains($(focus))) $(focus).focus({ preventScroll: true });
}

function sheetBody() {
  if (sheet.who) {
    const f = friends().find((x) => x.id === sheet.who), b = blocked.has(sheet.who);
    if (!f) return ['Friend', []];
    return [f.name, [h('p', {}, b ? 'Blocked. You can’t hear each other.' : online(f.id) ? 'Online' : 'Away. A voicemail waits until they’re back.'),
      !b && h('button.big', { id: 'vmto', onclick: () => record(f.id) }, icon('mic', 22), 'Leave a voicemail'),
      h('button.line2', { onclick: () => { b ? blocked.delete(f.id) : blocked.add(f.id); save(); room?.sendBlocked(); sheet = null; say(b ? `${f.name} is unblocked` : `${f.name} is blocked`); draw(); } }, b ? 'Unblock' : 'Block')]];
  }
  switch (sheet) {
    case 'paste': return ['Join with a link', [h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); joinLink($('newname').value); } },
      h('input', { type: 'text', id: 'newname', placeholder: 'Paste your friend’s link', 'aria-label': 'Friend’s link', autocomplete: 'off' }), h('button.big', { type: 'submit' }, 'Join'))]];
    case 'install': return ['Put it on your phone', [
      installPrompt ? h('button.big', { onclick: async () => { const p = installPrompt; installPrompt = null; sheet = null; await p.prompt(); draw(); } }, 'Install') :
        h('ol', {}, (iPhone ? ['Open this page in Safari.', 'Tap the Share button, the square with an arrow. You may need to tap the three dots first.', 'Scroll down and tap Add to Home Screen, then Add.'] : ['Open this page in Chrome.', 'Tap the three dots at the top right.', 'Tap Add to Home screen or Install app.']).map((t) => h('li', {}, t))),
      h('p', {}, iPhone ? 'Then open it from the new icon and type your name there.' : 'Then open it from the new icon.')]];
    case 'channels': return ['Channels', [
      channels.map((c) => h('button.row' + (c.code === current ? '.on' : ''), { onclick: () => pick(c.code) }, h('span.face', {}, first(c.name)), h('div', {}, h('strong', {}, c.name), h('small', {}, c.code === current ? 'You’re here' : c.friends.length === 1 ? '1 friend' : `${c.friends.length} friends`)), c.code === current && icon('tick', 26))),
      h('form', { style: 'display:grid;gap:10px', onsubmit: (e) => { e.preventDefault(); const v = $('newname').value; if (v.trim()) create(v); } }, h('input', { type: 'text', id: 'newname', maxlength: 20, placeholder: 'New channel name', 'aria-label': 'New channel name' }), h('button.big', { type: 'submit' }, 'Make a channel')),
      h('button.line2', { id: 'paste', onclick: () => open('paste') }, 'Join with a link'),
      h('p', {}, 'You talk and listen in one channel at a time.')]];
    case 'invite': { const qr = qrcode(0, 'M'); qr.addData(inviteLink()); qr.make(); const n = qr.getModuleCount();
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Invite QR code'); p.setAttribute('d', d); s.append(p);
      return [`Invite to ${channel().name}`, [h('p', {}, 'Only send this to people you trust. Anyone with the link can join and listen.'), h('div.qr', {}, s), h('button.big', { id: 'share', onclick: invite }, 'Send the link'), h('input', { type: 'text', id: 'link', readonly: true, value: inviteLink(), 'aria-label': 'Invite link', onfocus: (e) => e.target.select() })]]; }
    case 'signals': return ['Quick signals', [h('p', {}, `One tap sends it to everyone in ${channel().name}.`), h('div.two', {}, SIGNALS.map((t) => h('button.sig', { onclick: () => signal(t) }, t)))]];
    case 'voicemail': return ['Voicemail', [inbox.length ? null : h('p', {}, 'Nothing yet. Tap a friend to leave them one.'),
      inbox.slice(0, 30).map((v) => { const on = playing?.id === v.id, len = bytes(v.voice).length / 16;
        return h('div.row' + (v.played ? '' : '.new'), {}, h('button.face', { id: 'p' + v.id, 'aria-label': on ? 'Stop' : `Play voicemail from ${v.name}`, onclick: () => play(v.id) }, icon(on ? 'pause' : 'play', 22)),
          h('div', {}, h('strong', {}, v.name), h('small', {}, `${v.chName}, ${new Date(v.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, ${clock(len)}`), on && h('div.progress', {}, h('i', { style: `width:${playing.at * 100}%` }))),
          h('button.x', { 'aria-label': `Delete voicemail from ${v.name}`, onclick: async () => { if (on) sound.stopClip(); await remove('inbox', v.id); await loadInbox(); draw(); } }, icon('x', 20))); })]];
    case 'settings': return ['Settings', [
      h('button.switch', { id: 'quiet', role: 'switch', 'aria-checked': String(quiet), onclick: () => { quiet = !quiet; if (quiet) sound.liveClear(); save(); draw(); } }, h('span', {}, 'Quiet mode', h('small', {}, 'No sound. Live talk is saved as voicemail. Emergencies still sound.')), h('i')),
      h('button.line2', { id: 'check', onclick: soundCheck }, 'Check my sound'),
      checking && h('p', { role: 'status', id: 'checked' }, h('strong', {}, checking.step), checking.facts && h('span', { style: 'display:block;color:#4A4C55' }, checking.facts)),
      !installed && h('button.line2', { onclick: () => open('install') }, 'Put it on my Home Screen'),
      h('p', {}, `You’re ${me.name}. Keep this page open and the screen on while you talk.`),
      h('button.line2.red', { onclick: () => { if (sure) leave(); else { sure = true; drawSheet(); } } }, sure ? `Tap again to leave ${channel().name}` : `Leave ${channel().name}`)]];
  }
  return ['', []];
}

// Keeps the seconds moving without redrawing everything.
setInterval(() => { const m = mode(); if (['talk', 'rec', 'turn'].includes(m) && $('sub')) $('sub').textContent = words(m)[1]; }, 250);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet) open(null); });

readInvite();
draw();

// The Android back button closes an open panel first.
window.barkadaBack = () => { if (!sheet) return false; open(null); return true; };
