import { decode } from './codec.js';

export class Sound {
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
    this.mic.port.onmessage = (e) => onFrame(e.data);
    this.mic.connect(this.ctx.destination); // it only ever outputs silence
    if (this.stream) this.listen();
  }

  listen() {
    this.source?.disconnect();
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.mic);
    this.stream.getAudioTracks()[0].enabled = false;
  }

  async wake() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    if (this.stream?.getAudioTracks()[0].readyState === 'ended') {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.listen();
    }
  }

  record(on) {
    if (!this.stream) return;
    this.stream.getAudioTracks()[0].enabled = on;
    this.mic.port.postMessage(on);
  }

  live(pcm) { this.speaker?.port.postMessage(pcm); }
  liveEnd() { this.speaker?.port.postMessage('end'); }
  liveClear() { this.speaker?.port.postMessage('clear'); }

  beep(hz, length = 0.12, times = 1) {
    if (!this.ctx) return;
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
    const clip = (this.clip = { node, end: () => { clearInterval(timer); if (this.clip === clip) this.clip = null; onTime(null); } });
    node.onended = clip.end;
    node.start();
  }

  stopClip() {
    const c = this.clip;
    if (!c) return;
    c.node.onended = null;
    c.node.stop();
    c.end();
  }
}
