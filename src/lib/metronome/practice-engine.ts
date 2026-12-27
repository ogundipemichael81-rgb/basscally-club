import type { StretchNode } from "signalsmith-stretch";
import { leadingPaddingSeconds, trimStart } from "../audio/leading-padding";
import { firstBeatIndexAtOrAfter } from "./beat-schedule";
import { cancelClicks, createPlaybackContext, HORIZON_SECONDS, PUMP_MS, resumeContext, scheduleClick, ScreenHold, setBusSilent, type Click } from "./click-sound";
import { beatsWithFeel, planCountIn, type Feel } from "./tempo";
import { clockTimeOf, positionAt, type Timeline } from "./timeline";

const FADE_SECONDS = 0.008;
const STRETCH_MODULE_URL = "/audio-engine/signalsmith-stretch-1.3.2.js";

/** "always" counts in even when the clicks are off, for recording. */
export type CountIn = boolean | "always";
/** The first beat after a start: when it sounds, where it is in the track, and the count-in clicks before it. */
export type EngineStart = { at: number; position: number; countAt: number[] };
/** For recording against a track with no known beats. */
const PLAIN_COUNT_SECONDS = 0.6;
type Voice = "direct" | "stretch";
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
  private beats: readonly number[];
  private countingIn = false;
  private readonly screen = new ScreenHold();
  private timer: ReturnType<typeof setInterval> | undefined;
  private loading: Promise<void> | null = null;

  constructor(options: Options) {
    this.options = options;
    this.beats = options.beats;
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
  unlock(): AudioContext | null {
    if (!this.context) {
      const context = createPlaybackContext();
      if (!context) return null;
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
    return this.context;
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

  /** `countIn` plays four clicks first, leading into the track's beat. */
  async play(position: number, rate: number, countIn: CountIn = false): Promise<EngineStart> {
    const context = this.context;
    if (!context || !this.ready) throw new Error("The metronome is not ready.");
    await resumeContext(context);
    return this.begin(this.clamp(position), rate, countIn);
  }

  private begin(position: number, rate: number, countIn: CountIn): EngineStart {
    this.stop();
    const now = this.context!.currentTime;
    const firstBeat = firstBeatIndexAtOrAfter(this.beats, position);
    const plan = countIn === "always" || (countIn && this.clicksOn)
      ? planCountIn(this.beats, firstBeat, position, rate, this.lead)
      : null;
    const plain = plan || countIn !== "always" ? null : { startsIn: this.lead + 4 * PLAIN_COUNT_SECONDS, clicksIn: [0, 1, 2, 3].map((i) => this.lead + i * PLAIN_COUNT_SECONDS) };
    const count = plan ?? plain;
    const countAt = (count?.clicksIn ?? []).map((seconds) => now + seconds);
    this.moveTo({ startsAt: now + (count?.startsIn ?? this.lead), position, rate });
    for (const at of countAt) this.clicks.push(scheduleClick(this.context!, this.clickBus!, at));
    this.countingIn = count !== null;
    this.timer = setInterval(() => this.pump(), PUMP_MS);
    this.screen.hold();
    const from = plan ? this.beats[firstBeat] : position;
    return { at: clockTimeOf(this.line!, from), position: from, countAt };
  }

  /** A change during the count-in starts the count again, so it always leads into the beat. */
  private restartCountIn(position: number, rate: number): boolean {
    if (!this.countingIn || !this.line || this.context!.currentTime >= this.line.startsAt - this.lead) return false;
    this.begin(this.clamp(position), rate, true);
    return true;
  }

  /** Stops at once and returns the track position. */
  pause(): number {
    const position = this.position;
    this.stop();
    return position;
  }

  seek(position: number) {
    if (!this.line || !this.context || this.restartCountIn(position, this.line.rate)) return;
    this.moveTo({ startsAt: this.context.currentTime + this.lead, position: this.clamp(position), rate: this.line.rate });
  }

  setRate(rate: number) {
    if (!this.line || !this.context || rate === this.line.rate || this.restartCountIn(this.line.position, rate)) return;
    const startsAt = this.context.currentTime + this.lead;
    this.moveTo({ startsAt, position: this.clamp(positionAt(this.line, startsAt)), rate });
  }

  setClicks(on: boolean) {
    this.clicksOn = on;
    this.refreshClicks();
  }

  /** Everything carries on in time, without a sound. */
  setSilent(silent: boolean) {
    for (const bus of [this.trackBus, this.clickBus]) if (bus) setBusSilent(bus, silent);
  }

  /** When the clicks sound, in seconds after the track passes `position`. */
  clicksAfter(position: number, rate: number, feel: Feel, seconds: number): number[] {
    return beatsWithFeel(this.options.beats, feel).map((beat) => (beat - position) / rate).filter((at) => at > -0.001 && at < seconds);
  }

  /** Click on every beat, every other beat, or twice a beat. */
  setFeel(feel: Feel) {
    this.beats = beatsWithFeel(this.options.beats, feel);
    this.refreshClicks();
  }

  private refreshClicks() {
    if (!this.line || !this.context || this.restartCountIn(this.line.position, this.line.rate)) return;
    const soon = this.context.currentTime + 0.02;
    this.clicks = cancelClicks(this.clicks, this.clicksOn ? soon : 0);
    this.nextBeat = firstBeatIndexAtOrAfter(this.beats, positionAt(this.line, soon));
    this.pump();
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
    this.clicks = cancelClicks(this.clicks, at);
    this.line = line;
    this.nextBeat = firstBeatIndexAtOrAfter(this.beats, line.position);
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
    const { beats } = this;
    while (this.nextBeat < beats.length) {
      const at = clockTimeOf(line, beats[this.nextBeat]);
      if (at > now + HORIZON_SECONDS) break;
      this.nextBeat += 1;
      // A click that can no longer be on time is worse than none.
      if (at >= now) this.clicks.push(scheduleClick(context, this.clickBus!, at));
    }
  }

  private stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.line = null;
    this.countingIn = false;
    this.clicks = cancelClicks(this.clicks, 0);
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
    this.screen.release();
  }
}
