import type { DropAudioSession, DropAudioState, PlaybackReport } from "@/lib/audio/drop-audio-session";
import type { PracticeEngine } from "@/lib/metronome/practice-engine";

export type MetronomeState = "off" | "loading" | "on";

type SessionEvents = {
  onState: (state: DropAudioState, message?: string) => void;
  onEnded: () => void;
};
type EngineEvents = { onEnded: () => void; onInterrupted: () => void };

type Options = {
  createSession: (events: SessionEvents) => DropAudioSession;
  createEngine: (beats: readonly number[], events: EngineEvents, trackSeconds?: number) => PracticeEngine;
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
const TIME_UPDATE_MS = 200;

/**
 * Chooses who plays the drop. Without the metronome it is the browser's own audio element:
 * it starts fastest and is never altered. With the metronome it is PracticeEngine, which
 * keeps music and clicks on one clock. Only one of them makes sound at a time.
 */
export class PracticePlayer {
  readonly session: DropAudioSession;
  private readonly options: Options;
  private engine: PracticeEngine | null = null;
  private engineActive = false;
  private metronome: MetronomeState = "off";
  private sessionState: DropAudioState = "idle";
  private speed = 1;
  private timer: ReturnType<typeof setInterval> | undefined;
  private disposed = false;
  private trackSeconds = 0;
  /** Raised by every play and pause, so a slow start cannot override a newer tap. */
  private token = 0;

  constructor(options: Options) {
    this.options = options;
    this.session = options.createSession({
      onState: (state, message) => {
        this.sessionState = state;
        if (this.engineActive) return;
        // The metronome was switched on while the track was still starting.
        if (state === "playing" && this.metronome === "on" && this.engine?.ready) {
          void this.enterEngine(this.session.audio.currentTime);
          return;
        }
        options.onState(state, message);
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
        this.leaveEngine(0);
        this.options.onTime(0);
        this.options.onState("idle");
        this.options.onEnded();
      },
      onInterrupted: () => this.pause(),
    }, trackSeconds);
  }

  get position() {
    return this.engineActive && this.engine ? this.engine.position : this.session.audio.currentTime;
  }

  /** Call directly from the tap. */
  play() {
    if (this.metronome !== "off") this.engine?.unlock();
    if (this.metronome === "on" && this.engine?.ready) {
      const audio = this.session.audio;
      void this.enterEngine(audio.ended ? 0 : audio.currentTime);
      return;
    }
    this.token += 1;
    void this.session.play();
  }

  pause() {
    this.token += 1;
    if (this.engineActive && this.engine) {
      // Still starting: the audio element holds the place.
      const position = this.engine.playing ? this.engine.position : this.session.audio.currentTime;
      this.engine.pause();
      this.leaveEngine(position);
      this.options.onState("paused");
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
    this.disposed = true;
    this.token += 1;
    clearInterval(this.timer);
    this.engine?.dispose();
    this.engine = null;
    this.session.dispose();
  }

  private isOff() {
    return this.metronome === "off";
  }

  private setMetronomeState(state: MetronomeState, message?: string) {
    this.metronome = state;
    this.options.onMetronome(state, message);
  }

  private async enterEngine(position: number) {
    const engine = this.engine!;
    const token = ++this.token;
    this.engineActive = true;
    this.session.pause();
    this.options.onState("loading");
    try {
      await engine.play(position, this.speed);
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
    clearInterval(this.timer);
    this.timer = setInterval(() => this.options.onTime(engine.position), TIME_UPDATE_MS);
    this.options.onState("playing");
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
