import { cancelClicks, createPlaybackContext, HORIZON_SECONDS, PUMP_MS, resumeContext, scheduleClick, ScreenHold, type Click } from "./click-sound";
import { nextClickAfterChange } from "./tempo";

type Options = {
  /** The device stopped the sound: a phone call, or another app taking over. */
  onInterrupted: () => void;
  /** Used to record the clicks when measuring them. */
  onOutput?: (context: AudioContext, clicks: AudioNode) => void;
};

/** A plain metronome with no track. Needs no download, so it works on every drop. */
export class ClickTrack {
  private readonly options: Options;
  private readonly screen = new ScreenHold();
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private copy: AudioNode | null = null;
  private clicks: Click[] = [];
  private nextClick = 0;
  private bpm = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private token = 0;

  constructor(options: Options) {
    this.options = options;
  }

  /** Makes the audio clock. Call directly from the tap. */
  open(): AudioContext {
    if (!this.context) {
      const context = createPlaybackContext();
      if (!context) throw new Error("This browser cannot play the metronome.");
      this.context = context;
      this.output = context.createGain();
      this.output.connect(context.destination);
      this.options.onOutput?.(context, this.output);
      context.onstatechange = () => {
        if (this.timer !== undefined && context.state !== "running" && context.state !== "closed") this.options.onInterrupted();
      };
    }
    if (this.context.state !== "running") this.context.resume().catch(() => undefined);
    return this.context;
  }

  /** Call directly from the tap. Returns when the first click sounds, on the audio clock. */
  async start(bpm: number): Promise<number> {
    const token = ++this.token;
    this.bpm = bpm;
    const context = this.open();
    await resumeContext(context);
    if (token !== this.token) return 0; // stopped or restarted meanwhile
    clearInterval(this.timer);
    this.clicks = cancelClicks(this.clicks, 0);
    const first = context.currentTime + 0.1;
    this.nextClick = first;
    this.timer = setInterval(() => this.pump(), PUMP_MS);
    this.pump();
    this.screen.hold();
    return first;
  }

  setBpm(bpm: number) {
    const old = this.bpm;
    this.bpm = bpm;
    if (this.timer === undefined || !this.context || bpm === old) return;
    // Clicks are queued ahead: drop the unheard ones and continue from the same point in the beat.
    const now = this.context.currentTime + 0.01;
    const unheard = this.clicks.find((click) => click.at >= now)?.at ?? this.nextClick;
    this.clicks = cancelClicks(this.clicks, now);
    this.nextClick = nextClickAfterChange(now, unheard, old, bpm);
    this.pump();
  }

  /** Sends a copy of the clicks to `node`, or stops doing so. */
  copyTo(node: AudioNode | null) {
    if (this.copy) this.output?.disconnect(this.copy);
    if (node) this.output?.connect(node);
    this.copy = node;
  }

  stop() {
    this.token += 1;
    clearInterval(this.timer);
    this.timer = undefined;
    this.clicks = cancelClicks(this.clicks, 0);
    this.screen.release();
  }

  dispose() {
    this.stop();
    if (this.context) {
      this.context.onstatechange = null;
      this.context.close().catch(() => undefined);
    }
    this.context = null;
  }

  private pump() {
    const { context, output } = this;
    if (!context || !output) return;
    const now = context.currentTime;
    this.clicks = this.clicks.filter((click) => click.at > now - 0.1);
    const interval = 60 / this.bpm;
    // After a long freeze, continue in time instead of catching up all at once.
    if (this.nextClick < now) this.nextClick += Math.ceil((now - this.nextClick) / interval) * interval;
    while (this.nextClick <= now + HORIZON_SECONDS) {
      this.clicks.push(scheduleClick(context, output, this.nextClick));
      this.nextClick += interval;
    }
  }
}
