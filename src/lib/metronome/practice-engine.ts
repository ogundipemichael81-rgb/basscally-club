import type { StretchNode } from "signalsmith-stretch";
import { leadingPaddingSeconds, trimStart } from "../audio/leading-padding";
import { firstBeatIndexAtOrAfter } from "./beat-schedule";
import { clockTimeOf, positionAt, type Timeline } from "./timeline";

const CLICK_HZ = 1046.5;
const FADE_SECONDS = 0.008;
const PUMP_MS = 100;
/** Browsers slow timers to about one a second in the background, so look further ahead than that. */
const HORIZON_SECONDS = 1.3;
const RESUME_TIMEOUT_MS = 4000;
const STRETCH_MODULE_URL = "/audio-engine/signalsmith-stretch-1.3.2.js";

type Voice = "direct" | "stretch";
type Click = { at: number; node: OscillatorNode };
type Options = {
  beats: readonly number[];
  /** The track's true length, as measured when its beats were found. */
  trackSeconds?: number;
  onEnded: () => void;
  /** The device stopped the sound: a phone call, or another app taking over. */
  onInterrupted: () => void;
  stretchModuleUrl?: string;
  /** Used by the sound check to record music and clicks separately. */
  onOutputs?: (context: AudioContext, track: AudioNode, clicks: AudioNode) => void;
};

/**
 * Plays a fully loaded track together with metronome clicks. At 1x the track plays
 * untouched; at other speeds a pitch-preserving stretcher plays it. Every change is
 * scheduled a moment ahead on the audio clock, for music and clicks alike.
 */
export class PracticeEngine {
  private readonly options: Options;
  private context: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private stretch: StretchNode | null = null;
  private trackBus: GainNode | null = null;
  private clickBus: GainNode | null = null;
  private stretchGain: GainNode | null = null;
  private direct: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private voice: Voice | null = null;
  private lead = 0.15;
  private line: Timeline | null = null;
  private nextBeat = 0;
  private clicks: Click[] = [];
  private clicksOn = true;
  private timer: ReturnType<typeof setInterval> | undefined;
  private loading: Promise<void> | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;

  constructor(options: Options) {
    this.options = options;
  }

  get ready() {
    return this.buffer !== null && this.stretch !== null;
  }

  get playing() {
    return this.line !== null;
  }

  get duration() {
    return this.buffer?.duration ?? 0;
  }

  get position() {
    if (!this.line || !this.context) return 0;
    return Math.min(positionAt(this.line, this.context.currentTime), this.duration);
  }

  /** Call directly from the tap, before any await, so the browser allows sound. */
  unlock() {
    if (!this.context) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      // Where supported: keeps the phone's silent switch from muting this and not ordinary players.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = "playback";
      const context = new Context();
      this.context = context;
      this.trackBus = context.createGain();
      this.clickBus = context.createGain();
      this.trackBus.connect(context.destination);
      this.clickBus.connect(context.destination);
      this.options.onOutputs?.(context, this.trackBus, this.clickBus);
      context.onstatechange = () => {
        if (this.line && context.state !== "running" && context.state !== "closed") this.options.onInterrupted();
      };
    }
    if (this.context.state !== "running") this.context.resume().catch(() => undefined);
  }

  /** Simultaneous callers share one load; a failed load can be tried again. */
  load(fetchTrack: () => Promise<ArrayBuffer>): Promise<void> {
    if (this.ready) return Promise.resolve();
    this.loading ??= this.doLoad(fetchTrack).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async doLoad(fetchTrack: () => Promise<ArrayBuffer>) {
    const context = this.context;
    if (!context?.audioWorklet) throw new Error("This browser cannot play the metronome.");
    const [bytes, { default: createStretch }] = await Promise.all([fetchTrack(), import("signalsmith-stretch")]);
    createStretch.moduleUrl = this.options.stretchModuleUrl ?? STRETCH_MODULE_URL;
    const [decoded, stretch] = await Promise.all([
      context.decodeAudioData(bytes),
      createStretch(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }),
    ]);
    if (this.context !== context) return; // disposed meanwhile
    const buffer = trimStart(context, decoded, leadingPaddingSeconds(decoded.duration, this.options.trackSeconds));
    await stretch.addBuffers(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
    // The stretcher needs this much notice for a change to land exactly on time.
    this.lead = Math.max(0.1, (await stretch.latency()) + 0.05);
    if (this.context !== context || !this.trackBus) return;
    this.stretchGain = context.createGain();
    this.stretchGain.gain.value = 0;
    stretch.connect(this.stretchGain).connect(this.trackBus);
    this.stretch = stretch;
    this.buffer = buffer;
  }

  async play(position: number, rate: number): Promise<void> {
    const context = this.context;
    if (!context || !this.ready) throw new Error("The metronome is not ready.");
    if (context.state !== "running") {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        context.resume(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The browser did not allow sound.")), RESUME_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
    }
    this.moveTo({ startsAt: context.currentTime + this.lead, position: this.clamp(position), rate });
    clearInterval(this.timer);
    this.timer = setInterval(() => this.pump(), PUMP_MS);
    this.holdScreen();
  }

  /** Stops at once and returns the track position. */
  pause(): number {
    const position = this.position;
    this.stop();
    return position;
  }

  seek(position: number) {
    if (!this.line || !this.context) return;
    this.moveTo({ startsAt: this.context.currentTime + this.lead, position: this.clamp(position), rate: this.line.rate });
  }

  setRate(rate: number) {
    if (!this.line || !this.context || rate === this.line.rate) return;
    const startsAt = this.context.currentTime + this.lead;
    this.moveTo({ startsAt, position: this.clamp(positionAt(this.line, startsAt)), rate });
  }

  setClicks(on: boolean) {
    this.clicksOn = on;
    if (!on) this.cancelClicks(0);
    else if (this.line && this.context) {
      this.nextBeat = firstBeatIndexAtOrAfter(this.options.beats, positionAt(this.line, this.context.currentTime + 0.02));
      this.pump();
    }
  }

  dispose() {
    this.stop();
    const context = this.context;
    this.context = null;
    this.buffer = null;
    this.stretch = null;
    if (context) {
      context.onstatechange = null;
      context.close().catch(() => undefined);
    }
  }

  private clamp(position: number) {
    return Math.max(0, Math.min(position, Math.max(0, this.duration - 0.05)));
  }

  /** The single place where music and clicks are given a new timeline. */
  private moveTo(line: Timeline) {
    const context = this.context!;
    const stretchGain = this.stretchGain!.gain;
    const at = line.startsAt;
    const voice: Voice = line.rate === 1 ? "direct" : "stretch";

    if (this.direct) {
      this.fade(this.direct.gain.gain, 1, 0, at);
      this.direct.source.onended = null;
      this.direct.source.stop(at + FADE_SECONDS);
      this.direct = null;
    }
    if (voice === "direct") {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = this.buffer;
      source.connect(gain).connect(this.trackBus!);
      this.fade(gain.gain, 0, 1, at);
      source.start(at, line.position);
      this.direct = { source, gain };
      if (this.voice === "stretch") {
        this.fade(stretchGain, 1, 0, at);
        void this.stretch!.schedule({ output: at + FADE_SECONDS, active: false });
      }
    } else {
      void this.stretch!.schedule({ output: at, active: true, input: line.position, rate: line.rate });
      if (this.voice !== "stretch") this.fade(stretchGain, 0, 1, at);
    }
    this.voice = voice;
    this.cancelClicks(at);
    this.line = line;
    this.nextBeat = firstBeatIndexAtOrAfter(this.options.beats, line.position);
    this.pump();
  }

  private fade(param: AudioParam, from: number, to: number, at: number) {
    param.cancelScheduledValues(0);
    param.setValueAtTime(from, this.context!.currentTime);
    param.setValueAtTime(from, at);
    param.linearRampToValueAtTime(to, at + FADE_SECONDS);
  }

  private pump() {
    const { line, context } = this;
    if (!line || !context) return;
    const now = context.currentTime;
    this.clicks = this.clicks.filter((click) => click.at > now - 0.1);
    if (positionAt(line, now) >= this.duration) {
      this.stop();
      this.options.onEnded();
      return;
    }
    if (!this.clicksOn) return;
    const { beats } = this.options;
    while (this.nextBeat < beats.length) {
      const at = clockTimeOf(line, beats[this.nextBeat]);
      if (at > now + HORIZON_SECONDS) break;
      this.nextBeat += 1;
      // A click that can no longer be on time is worse than none.
      if (at >= now) this.click(context, at);
    }
  }

  private click(context: AudioContext, at: number) {
    const node = context.createOscillator();
    const gain = context.createGain();
    node.frequency.value = CLICK_HZ;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
    node.connect(gain).connect(this.clickBus!);
    node.start(at);
    node.stop(at + 0.04);
    this.clicks.push({ at, node });
  }

  private cancelClicks(from: number) {
    this.clicks = this.clicks.filter((click) => {
      if (click.at < from) return true;
      click.node.disconnect();
      return false;
    });
  }

  private stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.line = null;
    this.cancelClicks(0);
    if (this.direct) {
      this.direct.source.stop();
      this.direct.gain.disconnect();
      this.direct = null;
    }
    if (this.stretchGain && this.context) {
      this.stretchGain.gain.cancelScheduledValues(0);
      this.stretchGain.gain.setValueAtTime(0, this.context.currentTime);
      void this.stretch?.schedule({ output: this.context.currentTime, active: false });
    }
    this.voice = null;
    this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  /** A locked phone may silence this engine, so keep the screen on while practising. */
  private holdScreen() {
    if (this.wakeLock || !("wakeLock" in navigator)) return;
    navigator.wakeLock.request("screen").then((lock) => {
      if (this.line && !this.wakeLock) this.wakeLock = lock;
      else void lock.release();
    }, () => undefined);
  }
}
