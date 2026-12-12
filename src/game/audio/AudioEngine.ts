/**
 * Fully synthesized audio (Web Audio API) — no sample files to license.
 * Engine note follows RPM, tyre squeal follows slip, wind follows speed,
 * ambience follows the region, plus UI cues and a gentle generative radio.
 */
import { clamp } from "../util/math";

type Cue = "checkpoint" | "success" | "fail" | "count" | "go" | "pickup" | "shutter" | "click" | "levelup" | "door" | "buy";

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private engineOsc: OscillatorNode[] = [];
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private noiseBuffer!: AudioBuffer;
  private squealGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private wavesGain!: GainNode;
  private cityGain!: GainNode;
  private musicTimer: number | null = null;
  private volumes = { master: 0.8, music: 0.5 };
  private musicStep = 0;

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volumes.master;
    this.master.connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = this.volumes.music * 0.35;
    this.music.connect(this.master);

    const len = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Engine: two detuned oscillators through a low-pass filter.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 600;
    this.engineFilter.Q.value = 2;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfx);
    for (const [type, detune, gain] of [["sawtooth", 0, 0.5], ["square", 7, 0.25], ["triangle", -1200, 0.6]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(this.engineFilter);
      o.start();
      this.engineOsc.push(o);
    }

    const loopNoise = (filterType: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.sfx);
      src.start();
      return { g, f };
    };
    const squeal = loopNoise("bandpass", 1800, 8);
    this.squealGain = squeal.g;
    const wind = loopNoise("lowpass", 400, 0.5);
    this.windGain = wind.g;
    this.windFilter = wind.f;
    const waves = loopNoise("lowpass", 500, 0.3);
    this.wavesGain = waves.g;
    const city = loopNoise("lowpass", 220, 0.7);
    this.cityGain = city.g;
    this.startMusic();
  }

  setVolumes(master: number, music: number) {
    this.volumes = { master, music };
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(master, this.ctx.currentTime, 0.05);
    this.music.gain.setTargetAtTime(music * 0.35, this.ctx.currentTime, 0.05);
  }

  suspend(paused: boolean) {
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** Per-frame update of continuous sounds. */
  update(o: { driving: boolean; rpm: number; throttle: number; speed: number; slip: number; coast: number; city: number; boost: boolean }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const base = 38 + o.rpm * 150 + (o.boost ? 18 : 0);
    for (const osc of this.engineOsc) osc.frequency.setTargetAtTime(base, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(300 + o.rpm * 1400 + o.throttle * 600, t, 0.05);
    this.engineGain.gain.setTargetAtTime(o.driving ? 0.05 + o.throttle * 0.07 + o.rpm * 0.03 : 0, t, 0.08);
    this.squealGain.gain.setTargetAtTime(o.driving ? clamp((o.slip - 2.5) / 6, 0, 1) * 0.12 : 0, t, 0.05);
    const speedK = clamp(o.speed / 60, 0, 1);
    this.windGain.gain.setTargetAtTime(speedK * 0.12, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + speedK * 1500, t, 0.1);
    const swell = 0.5 + 0.5 * Math.sin(t * 0.45);
    this.wavesGain.gain.setTargetAtTime(o.coast * (0.04 + swell * 0.06), t, 0.3);
    this.cityGain.gain.setTargetAtTime(o.city * 0.05, t, 0.5);
  }

  play(cue: Cue) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const tone = (freq: number, start: number, dur: number, type: OscillatorType = "sine", vol = 0.18) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + start);
      g.gain.linearRampToValueAtTime(vol, t + start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      o.connect(g).connect(this.sfx);
      o.start(t + start);
      o.stop(t + start + dur + 0.05);
    };
    switch (cue) {
      case "checkpoint":
        tone(880, 0, 0.15, "triangle");
        tone(1320, 0.07, 0.2, "triangle");
        break;
      case "success":
      case "levelup":
        [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.35, "triangle", 0.16));
        break;
      case "fail":
        tone(392, 0, 0.3, "triangle");
        tone(311, 0.18, 0.45, "triangle");
        break;
      case "count":
        tone(660, 0, 0.18, "square", 0.08);
        break;
      case "go":
        tone(1320, 0, 0.4, "square", 0.08);
        break;
      case "pickup":
        [988, 1319, 1976].forEach((f, i) => tone(f, i * 0.05, 0.25, "sine", 0.14));
        break;
      case "buy":
        tone(784, 0, 0.12, "sine");
        tone(1175, 0.08, 0.25, "sine");
        break;
      case "door":
        tone(140, 0, 0.12, "square", 0.08);
        break;
      case "shutter": {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.25, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        src.connect(g).connect(this.sfx);
        src.start(t, 0, 0.15);
        break;
      }
      case "click":
      default:
        tone(1200, 0, 0.05, "sine", 0.06);
    }
  }

  /** Gentle generative "radio": chord pads + soft plucked arpeggio, I–V–vi–IV in C. */
  private startMusic() {
    const ctx = this.ctx!;
    const chords = [
      [261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66],
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
    ];
    const beat = 0.5;
    const schedule = () => {
      if (!this.ctx) return;
      const t = ctx.currentTime + 0.05;
      const chord = chords[Math.floor(this.musicStep / 8) % chords.length];
      const step = this.musicStep % 8;
      if (step === 0) {
        for (const f of chord) {
          const o = ctx.createOscillator();
          o.type = "sine";
          o.frequency.value = f / 2;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t);
          g.gain.linearRampToValueAtTime(0.06, t + 0.6);
          g.gain.linearRampToValueAtTime(0.0001, t + beat * 8);
          o.connect(g).connect(this.music);
          o.start(t);
          o.stop(t + beat * 8 + 0.1);
        }
      }
      if (step % 2 === 0 || Math.random() < 0.3) {
        const f = chord[(step * 2 + (step > 3 ? 1 : 0)) % 3] * (step % 4 === 3 ? 2 : 1);
        const o = ctx.createOscillator();
        o.type = "triangle";
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.07, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        o.connect(g).connect(this.music);
        o.start(t);
        o.stop(t + 0.5);
      }
      this.musicStep++;
    };
    this.musicTimer = window.setInterval(schedule, beat * 1000);
  }

  dispose() {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    void this.ctx?.close();
    this.ctx = null;
  }
}
