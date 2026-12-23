import { decode } from './codec.js';

export class Sound {
  frames = 0;

  async start(onFrame) {
    // Must begin inside a tap, or iPhones keep it silent.
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx.resume();
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      .catch((e) => { if (e.name === 'NotFoundError') return null; throw e; }); // no microphone: listen only
    await this.ctx.audioWorklet.addModule('worklet.js');
    this.speaker = new AudioWorkletNode(this.ctx, 'speaker', { numberOfInputs: 0, outputChannelCount: [2] });
    this.volume = this.ctx.createGain();
    this.speaker.connect(this.volume).connect(this.ctx.destination);
    this.mic = new AudioWorkletNode(this.ctx, 'mic');
    this.mic.port.onmessage = (e) => { this.frames++; onFrame(e.data); };
    this.mic.connect(this.ctx.destination); // it only ever outputs silence
    if (this.stream) this.listen();
    // iPhones pause sound while the microphone question is showing, and may not start it again.
    this.ctx.onstatechange = () => { if (!this.ready) this.wake().catch(() => {}); this.onChange?.(); };
    await this.wake();
  }

  get ready() { return this.ctx?.state === 'running'; }

  listen() {
    this.source?.disconnect();
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.mic);
    this.stream.getAudioTracks()[0].enabled = false;
  }

  async wake() {
    if (!this.ctx) return;
    if (!this.ready) await Promise.race([this.ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    if (this.stream?.getAudioTracks()[0].readyState === 'ended') {
      await this.reopen();
    }
  }

  async reopen() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.listen();
  }

  record(on) {
    if (!this.stream) return;
    this.stream.getAudioTracks()[0].enabled = on;
    this.mic.port.postMessage(on);
    this.recording = on;
    clearTimeout(this.check);
    if (!on) return;
    const before = this.frames;
    this.check = setTimeout(async () => { // nothing came out of the microphone: open it again
      if (!this.recording || this.frames > before) return;
      await this.wake().catch(() => {});
      await this.reopen().catch(() => {});
      if (this.recording) { this.stream.getAudioTracks()[0].enabled = true; this.mic.port.postMessage(true); }
      this.onStuck?.();
    }, 1200);
  }

  /** This phone is making sound, or just stopped. Hands-free must not hear that as a voice. */
  get busy() { return !!this.clip || (this.ctx?.currentTime ?? 0) < this.until + 0.5; }
  until = 0;
  hold(seconds, after = 0) { this.until = Math.max(this.until, this.ctx.currentTime + after) + seconds; }

  live(pcm) { if (this.speaker) this.hold(pcm.length / 16000, 0.4); this.speaker?.port.postMessage(pcm); }
  loud(v) { if (this.volume) this.volume.gain.value = v; }
  liveEnd() { this.speaker?.port.postMessage('end'); }
  liveClear() { if (this.ctx) this.until = Math.min(this.until, this.ctx.currentTime + 0.3); this.speaker?.port.postMessage('clear'); }

  beep(hz, length = 0.12, times = 1) {
    if (!this.ctx) return;
    this.until = Math.max(this.until, this.ctx.currentTime + times * (length + 0.08));
    for (let i = 0; i < times; i++) {
      const t = this.ctx.currentTime + i * (length + 0.08), o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.25, t + 0.01);
      g.gain.setValueAtTime(0.25, t + length - 0.02);
      g.gain.linearRampToValueAtTime(0, t + length);
      o.connect(g).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + length);
    }
  }

  /** Plays a saved recording. onTime gets 0..1 and then null at the end. */
  play(voice, onTime) {
    this.stopClip();
    const pcm = decode(voice), buffer = this.ctx.createBuffer(1, Math.max(1, pcm.length), 16000), data = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768;
    const node = this.ctx.createBufferSource(), begin = this.ctx.currentTime;
    node.buffer = buffer;
    node.connect(this.ctx.destination);
    const timer = setInterval(() => onTime(Math.min(1, (this.ctx.currentTime - begin) / buffer.duration)), 100);
    const clip = (this.clip = { node, end: () => { clearInterval(timer); if (this.clip === clip) this.clip = null; this.until = Math.max(this.until, this.ctx.currentTime); onTime(null); } });
    node.onended = clip.end;
    node.start();
  }

  /** A fun sound or an effect, on top of anything else. */
  fx(voice) {
    if (!this.ctx) return;
    const pcm = decode(voice), buffer = this.ctx.createBuffer(1, Math.max(1, pcm.length), 16000), data = buffer.getChannelData(0), node = this.ctx.createBufferSource();
    this.until = Math.max(this.until, this.ctx.currentTime + buffer.duration);
    for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768;
    node.buffer = buffer;
    node.connect(this.ctx.destination);
    node.start();
  }

  stopClip() {
    const c = this.clip;
    if (!c) return;
    c.node.onended = null;
    c.node.stop();
    c.end();
    this.until = Math.max(this.until, this.ctx.currentTime);
  }
}
