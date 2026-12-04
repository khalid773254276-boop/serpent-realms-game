// Fully procedural ambience: wind bed, canopy rustle, water lapping, insect chatter, body rustle
// while slithering, a strike hiss and a feeding thump — all synthesised with WebAudio, no assets.
//
// Audio is created lazily on the first user gesture (mobile browsers refuse to start an
// AudioContext otherwise) and degrades to silence when WebAudio is unavailable.
import { WATER_LEVEL, POND } from "./world";
import { mulberry32 } from "./noise";

export class Ambience {
  volume = 0.7;
  muted = false;
  /** number of dust motes; scaled by the graphics tier */
  dustCount = 420;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private waterGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private started = false;
  private lastInsect = 0;
  private lastBird = 0;
  private lastRustle = 0;
  private time = 0;
  private rnd = mulberry32(9911);
  private nearWater = 0;

  constructor(volume = 0.7, mute = false) {
    this.volume = volume;
    this.muted = mute;
  }

  /** Call from a real user gesture (Begin the Hunt button / first touch). */
  unlock() {
    if (this.started) {
      this.ctx?.resume?.().catch(() => {});
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume * 0.5;
      this.master.connect(ctx.destination);
      // pink-ish noise buffer reused by wind, water and rustle
      const len = Math.floor(ctx.sampleRate * 2.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099;
        b1 = 0.963 * b1 + w * 0.2965;
        b2 = 0.57 * b2 + w * 1.0526;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
      }
      this.noiseBuf = buf;

      // wind bed: filtered noise with a slowly breathing lowpass
      const wind = ctx.createBufferSource();
      wind.buffer = buf;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = "lowpass";
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.12;
      wind.connect(windFilter).connect(windGain).connect(this.master);
      wind.start();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.08;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain).connect(windFilter.frequency);
      lfo.start();
      this.windGain = windGain;

      // water: bandpassed noise, only audible near the pond
      const water = ctx.createBufferSource();
      water.buffer = buf;
      water.loop = true;
      const wf = ctx.createBiquadFilter();
      wf.type = "bandpass";
      wf.frequency.value = 900;
      wf.Q.value = 1.2;
      const wg = ctx.createGain();
      wg.gain.value = 0;
      water.connect(wf).connect(wg).connect(this.master);
      water.start();
      this.waterGain = wg;
      this.started = true;
    } catch {
      this.ctx = null;
    }
  }

  setVolume(v: number, muted: boolean) {
    this.volume = v;
    this.muted = muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : v * 0.5, this.ctx.currentTime, 0.1);
  }

  /** Wind + water + insects; called every frame with the player position. */
  update(dt: number, px: number, py: number, pz: number, t: number) {
    this.time = t;
    if (!this.ctx || !this.started) return;
    const dp = Math.hypot(px - POND.x, pz - POND.z);
    const targetWater = Math.max(0, 1 - dp / (POND.r * 2.6)) * 0.22;
    this.nearWater += (targetWater - this.nearWater) * Math.min(1, dt * 1.5);
    if (this.waterGain) this.waterGain.gain.setTargetAtTime(this.nearWater, this.ctx.currentTime, 0.2);
    if (this.windGain) {
      const gust = 0.09 + 0.05 * (0.5 + 0.5 * Math.sin(t * 0.21)) + 0.02 * Math.sin(t * 0.73 + 1.2);
      const height = Math.max(0, 1 - py / 6) * 0.02;
      this.windGain.gain.setTargetAtTime(gust + height, this.ctx.currentTime, 0.35);
    }
    // insects: intermittent chirps, denser under the canopy
    if (t - this.lastInsect > 0.35 + this.rnd() * 1.6) {
      this.lastInsect = t;
      this.chirp(3600 + this.rnd() * 1400, 0.03 + this.rnd() * 0.03, 0.05 + this.rnd() * 0.06);
    }
    if (t - this.lastBird > 7 + this.rnd() * 14) {
      this.lastBird = t;
      this.birdCall();
    }
    void py;
  }

  private chirp(freq: number, dur: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + dur + 0.02);
    // a second pulse makes it read as a cricket rather than a beep
    const o2 = ctx.createOscillator();
    o2.type = "sine";
    o2.frequency.value = freq * 1.5;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0, now + dur * 1.3);
    g2.gain.linearRampToValueAtTime(gain * 0.6, now + dur * 1.4);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + dur * 1.9);
    o2.connect(g2).connect(this.master);
    o2.start(now + dur * 1.3);
    o2.stop(now + dur * 2);
  }

  private birdCall() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "triangle";
    const f0 = 1100 + this.rnd() * 900;
    o.frequency.setValueAtTime(f0, now);
    o.frequency.exponentialRampToValueAtTime(f0 * (0.55 + this.rnd() * 0.5), now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.035, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.25);
  }

  /** Body dragging through leaf litter while slithering. */
  rustle(intensity: number) {
    if (!this.ctx || !this.started || !this.master || !this.noiseBuf) return;
    if (this.time - this.lastRustle < 0.18) return;
    this.lastRustle = this.time;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 2400 + Math.random() * 1400;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    const amp = 0.02 + 0.05 * Math.min(1, intensity);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    src.connect(f).connect(g).connect(this.master);
    src.start(now);
    src.stop(now + 0.16);
  }

  /** Strike hiss. */
  hiss() {
    this.burst(5200, 0.18, 0.12);
  }

  strike() {
    this.hiss();
  }

  private burst(cutoff: number, dur: number, amp: number) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  /** Low thump when prey is swallowed. */
  gulp() {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(150, now);
    o.frequency.exponentialRampToValueAtTime(58, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.26);
    this.burst(1400, 0.1, 0.05);
  }

  deathCue() {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(220, now);
    o.frequency.exponentialRampToValueAtTime(70, now + 1.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 1.7);
  }

  dispose() {
    try {
      this.ctx?.close();
    } catch {
      /* ignore */
    }
    this.ctx = null;
    this.started = false;
  }

  get isUnderwater() {
    return false;
  }

  static waterLevel = WATER_LEVEL;
}
