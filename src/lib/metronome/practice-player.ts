import type { DropAudioSession, DropAudioState, PlaybackReport } from "@/lib/audio/drop-audio-session";
import type { ClickTrack } from "@/lib/metronome/click-track";
import type { PracticeEngine } from "@/lib/metronome/practice-engine";
import type { Feel } from "@/lib/metronome/tempo";
import type { Take } from "@/lib/recording/take-store";

export type MetronomeState = "off" | "loading" | "on";
export type PracticeMode = "track" | "both" | "click";

/** When a take's first beat sounds, and everything needed to play along with it again. */
export type TakeStart = Pick<Take, "mode" | "position" | "speed" | "bpm" | "feel"> & {
  at: number;
  /** When the count-in clicks before it sound. */
  countAt: number[];
};
const COUNT_IN_CLICKS = 4;

type SessionEvents = {
  onState: (state: DropAudioState, message?: string) => void;
  onEnded: () => void;
};
type EngineEvents = { onEnded: () => void; onInterrupted: () => void };

type Options = {
  createSession: (events: SessionEvents) => DropAudioSession;
  createEngine: (beats: readonly number[], events: EngineEvents, trackSeconds?: number) => PracticeEngine;
  createClickTrack: (events: { onInterrupted: () => void }) => ClickTrack;
  /** The whole track, for the metronome. `url` is the link already in use, when there is one. */
  fetchTrack: (url: string | null) => Promise<ArrayBuffer>;
  onState: (state: DropAudioState, message?: string) => void;
  onMetronome: (state: MetronomeState, message?: string) => void;
  onTime: (seconds: number) => void;
  onEnded: () => void;
  onReport?: (report: PlaybackReport) => void;
};

const METRONOME_FAILED = "The metronome could not start. The track still plays without it.";
/** With the metronome a whole track is held in memory; beyond this a phone could run out. */
export const METRONOME_MAX_SECONDS = 10 * 60;
const METRONOME_TOO_LONG = "The metronome works on tracks up to 10 minutes long. This track still plays without it.";
const CLICK_FAILED = "The metronome could not start. Press Play to try again.";
const TIME_UPDATE_MS = 200;
const TRACK_TOO_LONG = "Recording works on tracks up to 10 minutes long, or with Click only.";

/** A problem that can be shown to the member as it is. */
export class TakeError extends Error {}

/** When and from where to play a take so that `startSeconds` in it is heard at clock time `at`. */
export function placeTake(at: number, startSeconds: number, offsetSeconds: number, soonest: number) {
  let when = at;
  let from = startSeconds + offsetSeconds;
  if (from < 0) { when -= from; from = 0; }
  if (when < soonest) { from += soonest - when; when = soonest; }
  return { when, from };
}

/**
 * Chooses who plays the drop. Without the metronome it is the browser's own audio element:
 * it starts fastest and is never altered. With the metronome it is PracticeEngine, which
 * keeps music and clicks on one clock. Click only is ClickTrack, which needs no track at
 * all. Only one of them makes sound at a time.
 */
export class PracticePlayer {
  readonly session: DropAudioSession;
  private readonly options: Options;
  private engine: PracticeEngine | null = null;
  private engineActive = false;
  private metronome: MetronomeState = "off";
  private sessionState: DropAudioState = "idle";
  private speed = 1;
  private readonly clickTrack: ClickTrack;
  private clickOnly = false;
  private clickBpm = 100;
  private countIn = false;
  private feel: Feel = 1;
  private state: DropAudioState = "idle";
  private timer: ReturnType<typeof setInterval> | undefined;
  private disposed = false;
  private trackSeconds = 0;
  /** Raised by every play and pause, so a slow start cannot override a newer tap. */
  private token = 0;
  /** Set while a take is being recorded: called once, whatever stops the sound. */
  private onTakeOver: (() => void) | null = null;
  private takeSilent = false;
  private playback: { context: AudioContext; source: AudioBufferSourceNode | null; buffer: AudioBuffer; gain: number; at: number; take: Take; backing: boolean; onOver: () => void } | null = null;

  constructor(options: Options) {
    this.options = options;
    this.clickTrack = options.createClickTrack({ onInterrupted: () => this.pause() });
    this.session = options.createSession({
      onState: (state, message) => {
        this.sessionState = state;
        if (this.engineActive) return;
        if (this.clickOnly) {
          // Started from outside the page, such as lock-screen controls.
          if (state === "playing") this.session.pause();
          return;
        }
        // The metronome was switched on while the track was still starting.
        if (state === "playing" && this.metronome === "on" && this.engine?.ready) {
          void this.enterEngine(this.session.audio.currentTime);
          return;
        }
        this.setState(state, message);
      },
      onEnded: () => {
        if (!this.engineActive) options.onEnded();
      },
    });
  }

  /** Set once the drop's beats are known. Without beats there is no metronome. */
  setBeats(beats: readonly number[], trackSeconds?: number) {
    this.trackSeconds = trackSeconds ?? 0;
    this.engine?.dispose();
    this.engine = this.options.createEngine(beats, {
      onEnded: () => {
        if (this.playback) {
          this.stopTakePlayback();
          return;
        }
        this.leaveEngine(0);
        this.options.onTime(0);
        this.setState("idle");
        this.options.onEnded();
      },
      onInterrupted: () => this.pause(),
    }, trackSeconds);
    this.engine.setFeel(this.feel);
  }

  get position() {
    return this.engineActive && this.engine ? this.engine.position : this.session.audio.currentTime;
  }

  /** Call directly from the tap. */
  play() {
    this.stopTakePlayback();
    if (this.clickOnly) {
      void this.startClicks();
      return;
    }
    if (this.metronome !== "off") this.engine?.unlock();
    if (this.metronome === "on" && this.engine?.ready) {
      const audio = this.session.audio;
      void this.enterEngine(audio.ended ? 0 : audio.currentTime, this.countIn);
      return;
    }
    this.token += 1;
    void this.session.play();
  }

  pause() {
    this.token += 1;
    if (this.playback) {
      this.stopTakePlayback();
      return;
    }
    if (this.clickOnly) {
      this.clickTrack.stop();
      this.setState("paused");
      return;
    }
    if (this.engineActive && this.engine) {
      // Still starting: the audio element holds the place.
      const position = this.engine.playing ? this.engine.position : this.session.audio.currentTime;
      this.engine.pause();
      this.leaveEngine(position);
      this.setState("paused");
      return;
    }
    this.session.pause();
  }

  seek(seconds: number) {
    if (this.engineActive) this.engine?.seek(seconds);
    else this.session.seek(seconds);
    this.options.onTime(seconds);
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.session.setSpeed(speed);
    if (this.engineActive) this.engine?.setRate(speed);
  }

  /** Call directly from the tap. If something was playing, the new mode carries on playing. */
  setMode(mode: PracticeMode) {
    this.stopTakePlayback();
    const wasPlaying = this.state === "playing" || this.state === "loading";
    if (mode === "click") {
      if (this.clickOnly) return;
      if (wasPlaying) this.pause();
      if (!this.isOff()) void this.setMetronome(false);
      this.clickOnly = true;
      if (wasPlaying) void this.startClicks();
      return;
    }
    const wasClickOnly = this.clickOnly;
    if (wasClickOnly) {
      this.pause();
      this.clickOnly = false;
    }
    void this.setMetronome(mode === "both");
    if (wasClickOnly && wasPlaying) this.play();
  }

  /** The tempo for Click only. With the track, tempo is the speed. */
  setClickBpm(bpm: number) {
    this.clickBpm = bpm;
    this.clickTrack.setBpm(bpm);
  }

  setCountIn(on: boolean) {
    this.countIn = on;
  }

  setFeel(feel: Feel) {
    this.feel = feel;
    this.engine?.setFeel(feel);
  }

  /** The clock a take is recorded against. Call directly from the tap. */
  openTakeClock(): AudioContext {
    const context = this.clickOnly ? this.clickTrack.open() : this.engine?.unlock();
    if (!context) throw new Error("This browser has no Web Audio.");
    return context;
  }

  /** The track must be fully loaded before it can be recorded or played against a take. */
  async loadForTake(mode: PracticeMode): Promise<void> {
    if (mode === "click") return;
    if (Math.max(this.trackSeconds, this.session.audio.duration || 0) > METRONOME_MAX_SECONDS) throw new TakeError(TRACK_TOO_LONG);
    await this.engine!.load(() => this.options.fetchTrack(this.session.currentUrl));
  }

  /** Counts in and plays in the current mode, always through Web Audio so that all share one clock. */
  async startTake(onOver: () => void): Promise<TakeStart> {
    this.stopTakePlayback();
    const token = ++this.token;
    if (this.clickOnly) {
      const { clickBpm } = this;
      const first = await this.clickTrack.start(clickBpm);
      if (token !== this.token) throw new Error("Stopped while starting.");
      this.onTakeOver = onOver;
      this.setState("playing");
      const beat = 60 / clickBpm;
      return { mode: "click", at: first + COUNT_IN_CLICKS * beat, countAt: Array.from({ length: COUNT_IN_CLICKS }, (_, i) => first + i * beat), position: 0, speed: 1, bpm: clickBpm, feel: 1 };
    }
    const engine = this.engine!;
    const { audio } = this.session;
    const clicks = this.metronome === "on";
    const position = audio.ended || audio.currentTime > engine.duration - 1 ? 0 : audio.currentTime;
    engine.setClicks(clicks);
    this.engineActive = true;
    this.session.pause();
    this.setState("loading");
    try {
      const start = await engine.play(position, this.speed, "always");
      if (token !== this.token) throw new Error("Stopped while starting.");
      this.onTakeOver = onOver;
      this.followEngine();
      return { ...start, mode: clicks ? "both" : "track", speed: this.speed, bpm: 0, feel: this.feel };
    } catch (error) {
      if (token === this.token) {
        this.engineActive = false;
        this.setState("paused");
      }
      throw error;
    }
  }

  /** Stops the click and track being heard, for the rest of the take. Its timing is not touched. */
  silenceTake() {
    if (!this.onTakeOver) return;
    this.takeSilent = true;
    (this.clickOnly ? this.clickTrack : this.engine)?.setSilent(true);
  }

  /** When each click falls, in seconds after the first beat of a take. */
  clicksDuring(take: Pick<Take, "mode" | "position" | "speed" | "bpm" | "feel">, seconds: number): number[] {
    if (take.mode === "click") return Array.from({ length: Math.ceil((seconds * take.bpm) / 60) }, (_, i) => (i * 60) / take.bpm);
    return this.engine?.clicksAfter(take.position, take.speed, take.feel, seconds) ?? [];
  }

  /** Plays a take, alone or with what it was recorded against. Call directly from the tap. */
  async playTake(take: Take, options: { backing: boolean; gain: number; offsetSeconds: number; decode: (context: AudioContext) => Promise<AudioBuffer>; onOver: () => void }): Promise<void> {
    this.pause();
    const token = ++this.token;
    const engine = options.backing && take.mode !== "click" ? this.engine : null;
    const context = engine ? engine.unlock() : this.clickTrack.open();
    if (!context) throw new Error("This browser has no Web Audio.");
    const [buffer] = await Promise.all([options.decode(context), engine ? this.loadForTake(take.mode) : null]);
    if (token !== this.token || this.disposed) return;
    let at = context.currentTime + 0.1;
    if (engine) {
      engine.setFeel(take.feel);
      engine.setClicks(take.mode === "both");
      at = (await engine.play(take.position, take.speed)).at;
    } else if (options.backing) {
      at = await this.clickTrack.start(take.bpm);
    } else if (context.state !== "running") {
      await context.resume();
      at = context.currentTime + 0.1;
    }
    if (token !== this.token) {
      engine?.pause();
      return;
    }
    this.playback = { context, source: null, buffer, gain: options.gain, at, take, backing: options.backing, onOver: options.onOver };
    this.placeTakeSource(options.offsetSeconds);
  }

  /** Moves a playing take against the beat, to set its timing by ear. */
  setTakeOffset(seconds: number) {
    if (this.playback) this.placeTakeSource(seconds);
  }

  stopTakePlayback() {
    const { playback } = this;
    if (!playback) return;
    this.playback = null;
    if (playback.source) {
      playback.source.onended = null;
      playback.source.stop();
    }
    if (playback.backing && playback.take.mode === "click") this.clickTrack.stop();
    else if (playback.backing && this.engine) {
      this.engine.pause();
      this.engine.setClicks(this.metronome !== "off");
      this.engine.setFeel(this.feel);
    }
    playback.onOver();
  }

  private placeTakeSource(offsetSeconds: number) {
    const playback = this.playback!;
    const { context, take } = playback;
    if (playback.source) {
      playback.source.onended = null;
      playback.source.stop();
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = playback.gain;
    source.buffer = playback.buffer;
    source.connect(gain).connect(context.destination);
    const { when, from } = placeTake(playback.at, take.startSeconds, offsetSeconds, context.currentTime + 0.02);
    source.onended = () => this.stopTakePlayback();
    source.start(when, from, Math.max(0.01, take.startSeconds + take.seconds - from));
    playback.source = source;
  }

  private async startClicks() {
    const token = ++this.token;
    try {
      // Reached synchronously, so the browser still counts it as the tap.
      const started = this.clickTrack.start(this.clickBpm);
      this.setState("playing");
      await started;
    } catch {
      if (token !== this.token) return;
      this.clickTrack.stop();
      this.setState("paused", CLICK_FAILED);
    }
  }

  private setState(state: DropAudioState, message?: string) {
    this.state = state;
    this.options.onState(state, message);
    if (state === "playing" || state === "loading") return;
    if (this.takeSilent) {
      this.takeSilent = false;
      this.clickTrack.setSilent(false);
      this.engine?.setSilent(false);
    }
    const { onTakeOver } = this;
    this.onTakeOver = null;
    onTakeOver?.();
  }

  /** Call directly from the tap. The track keeps playing normally while the metronome loads. */
  async setMetronome(on: boolean): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    if (!on) {
      engine.setClicks(false);
      this.setMetronomeState("off");
      return;
    }
    if (this.trackSeconds > METRONOME_MAX_SECONDS) {
      this.setMetronomeState("off", METRONOME_TOO_LONG);
      return;
    }
    engine.unlock();
    engine.setClicks(true);
    if (this.engineActive) {
      this.setMetronomeState("on");
      return;
    }
    if (!engine.ready) {
      this.setMetronomeState("loading");
      try {
        await engine.load(() => this.options.fetchTrack(this.session.currentUrl));
      } catch (error) {
        if (!this.disposed && this.engine === engine) this.metronomeFailed(error);
        return;
      }
      // Switched off, or another drop opened, while it was loading.
      if (this.disposed || this.engine !== engine || this.isOff()) return;
    }
    this.setMetronomeState("on");
    if (this.sessionState === "playing" && !this.engineActive) await this.enterEngine(this.session.audio.currentTime);
  }

  dispose() {
    this.stopTakePlayback();
    this.onTakeOver = null;
    this.disposed = true;
    this.token += 1;
    clearInterval(this.timer);
    this.engine?.dispose();
    this.engine = null;
    this.clickTrack.dispose();
    this.session.dispose();
  }

  private isOff() {
    return this.metronome === "off";
  }

  private setMetronomeState(state: MetronomeState, message?: string) {
    this.metronome = state;
    this.options.onMetronome(state, message);
  }

  private async enterEngine(position: number, countIn = false) {
    const engine = this.engine!;
    const token = ++this.token;
    this.engineActive = true;
    this.session.pause();
    this.setState("loading");
    try {
      await engine.play(position, this.speed, countIn);
    } catch (error) {
      if (token !== this.token) return;
      this.engineActive = false;
      this.metronomeFailed(error);
      void this.session.play();
      return;
    }
    if (token !== this.token) {
      // Paused while starting.
      if (!this.engineActive) engine.pause();
      return;
    }
    this.followEngine();
  }

  private followEngine() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.options.onTime(this.engine?.position ?? 0), TIME_UPDATE_MS);
    this.setState("playing");
  }

  /** Hand the position back, so the next play starts from the same place either way. */
  private leaveEngine(position: number) {
    clearInterval(this.timer);
    this.engineActive = false;
    this.session.seek(position);
  }

  private metronomeFailed(error: unknown) {
    this.setMetronomeState("off", METRONOME_FAILED);
    const name = error instanceof Error ? error.name.replace(/\W/g, "").slice(0, 25) : "unknown";
    this.options.onReport?.({ stage: "start", code: `metronome_${name}`, recovered: true, positionSeconds: Math.round(this.session.audio.currentTime) });
  }
}
