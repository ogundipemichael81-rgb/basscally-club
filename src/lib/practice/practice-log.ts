/**
 * Adds up one practice session from what the player's controls already report. It only
 * listens: it never touches playback, and it has its own slow timer, apart from the audio.
 *
 * No React and no app imports, so scripts/test-practice-log.mjs can run it directly.
 */
export type TempoMethod = "preset" | "typed" | "slider" | "tap" | "step";
export type PracticeModeUsed = "track" | "both" | "click";

export type PracticeSnapshot = {
  id: string;
  startedSecondsAgo: number;
  endedSecondsAgo: number;
  activeSeconds: number;
  startSpeed: number | null;
  endSpeed: number | null;
  maxSpeed: number | null;
  tempoChanges: number;
  metronomeSeconds: number;
  modesUsed: PracticeModeUsed[];
  countInUsed: boolean;
  seeks: number;
  completed: boolean;
};

type Options = {
  /** May be called again for the same id, with later totals. */
  send?: (snapshot: PracticeSnapshot) => void;
  /** Called once when this much has been played since the page opened. */
  milestone?: { seconds: number; reached: () => void };
  /** True while the page is out of sight, when it may be closed without notice. */
  hidden?: () => boolean;
  now?: () => number;
  newId?: () => string | undefined;
};

type Session = {
  id: string;
  startedAt: number;
  lastPlayedAt: number;
  activeMs: number;
  metronomeMs: number;
  startSpeed: number | null;
  endSpeed: number | null;
  /** How long the track was played at each speed. */
  speedMs: Map<number, number>;
  modes: Set<PracticeModeUsed>;
  tempoChanges: number;
  countInUsed: boolean;
  seeks: number;
  completed: boolean;
};

export const PAUSE_ENDS_SESSION_MS = 10 * 60 * 1000;
export const TICK_MS = 5_000;
/** A longer gap between ticks means the device was asleep, not that someone was playing. */
const MAX_GAP_MS = 2 * 60 * 1000;
/** Speeds passed through on the way, such as while dragging, do not count as practised. */
const HELD_MS = 5_000;
/** One drag or one run of taps arrives as many changes; closer together than this is one. */
const SAME_GESTURE_MS = 1_000;
/** With the screen off and the music playing, totals are sent this often. */
const HIDDEN_SEND_MS = 60_000;

export class PracticeLog {
  private readonly options: Options;
  private readonly now: () => number;
  private session: Session | null = null;
  private playing = false;
  private countedAt = 0;
  private speed = 1;
  private clickOnly = false;
  private metronomeOn = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastTempo: { method: TempoMethod; at: number } | null = null;
  private lastSeekAt = -Infinity;
  private lastSent = "";
  private lastSentAt = 0;
  private countInPending = false;
  private totalMs = 0;
  private milestoneReached = false;

  constructor(options: Options) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  setPlaying(playing: boolean) {
    this.count();
    if (playing === this.playing) return;
    clearInterval(this.timer);
    this.playing = false;
    if (!playing) return;
    if (this.session && this.now() - this.session.lastPlayedAt > PAUSE_ENDS_SESSION_MS) this.close();
    this.session ??= this.start();
    if (this.session && this.countInPending) this.session.countInUsed = true;
    this.countInPending = false;
    this.countedAt = this.now();
    this.playing = true;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  setSpeed(speed: number) {
    this.count();
    this.speed = Math.round(speed * 1000) / 1000;
  }

  setClickOnly(on: boolean) {
    this.count();
    this.clickOnly = on;
  }

  setMetronomeOn(on: boolean) {
    this.count();
    this.metronomeOn = on;
  }

  tempoChanged(method: TempoMethod) {
    const at = this.now();
    const separate = method === "preset" || method === "typed";
    const sameGesture = !separate && this.lastTempo?.method === method && at - this.lastTempo.at < SAME_GESTURE_MS;
    this.lastTempo = { method, at };
    if (this.session && !sameGesture) this.session.tempoChanges += 1;
  }

  seeked() {
    const at = this.now();
    if (this.session && at - this.lastSeekAt >= SAME_GESTURE_MS) this.session.seeks += 1;
    this.lastSeekAt = at;
  }

  /** The play now starting begins with a count-in. */
  countedIn() {
    this.countInPending = true;
  }

  /** The track reached its end. */
  ended() {
    this.count();
    if (this.session) this.session.completed = true;
    this.close();
  }

  /** Sends the totals so far; the session carries on. */
  flush() {
    this.count();
    const session = this.session;
    if (!session || session.activeMs < 1000) return;
    const snapshot = this.snapshot(session);
    // The two "seconds ago" values move on their own, so they do not count as news.
    const key = JSON.stringify({ ...snapshot, startedSecondsAgo: 0, endedSecondsAgo: 0 });
    if (key === this.lastSent) return;
    this.lastSent = key;
    this.lastSentAt = this.now();
    this.options.send?.(snapshot);
  }

  /** Ends the session. If the page comes back, the next play starts a new one. */
  close() {
    this.flush();
    this.setPlaying(false);
    this.session = null;
  }

  private tick() {
    this.count();
    if (this.options.hidden?.() && this.now() - this.lastSentAt >= HIDDEN_SEND_MS) this.flush();
  }

  private start(): Session | null {
    const id = (this.options.newId ?? (() => globalThis.crypto?.randomUUID?.()))();
    if (!id) return null;
    const at = this.now();
    this.lastTempo = null;
    this.lastSeekAt = -Infinity;
    return { id, startedAt: at, lastPlayedAt: at, activeMs: 0, metronomeMs: 0, startSpeed: null, endSpeed: null, speedMs: new Map(), modes: new Set(), tempoChanges: 0, countInUsed: false, seeks: 0, completed: false };
  }

  /** Credits the time since the last call to whatever was playing during it. */
  private count() {
    if (!this.playing) return;
    const at = this.now();
    const ms = Math.min(Math.max(0, at - this.countedAt), MAX_GAP_MS);
    this.countedAt = at;
    if (ms === 0) return;
    this.totalMs += ms;
    const { milestone } = this.options;
    if (milestone && !this.milestoneReached && this.totalMs >= milestone.seconds * 1000) {
      this.milestoneReached = true;
      milestone.reached();
    }
    const session = this.session;
    if (!session) return;
    session.activeMs += ms;
    session.lastPlayedAt = at;
    if (this.clickOnly || this.metronomeOn) session.metronomeMs += ms;
    session.modes.add(this.clickOnly ? "click" : this.metronomeOn ? "both" : "track");
    if (this.clickOnly) return;
    session.startSpeed ??= this.speed;
    session.endSpeed = this.speed;
    session.speedMs.set(this.speed, (session.speedMs.get(this.speed) ?? 0) + ms);
  }

  private snapshot(session: Session): PracticeSnapshot {
    const at = this.now();
    const speeds = [...session.speedMs];
    const held = speeds.filter(([, ms]) => ms >= HELD_MS).map(([speed]) => speed);
    const longest = [...speeds].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      id: session.id,
      startedSecondsAgo: Math.round((at - session.startedAt) / 1000),
      endedSecondsAgo: Math.round((at - session.lastPlayedAt) / 1000),
      activeSeconds: Math.round(session.activeMs / 1000),
      startSpeed: session.startSpeed,
      endSpeed: session.endSpeed,
      maxSpeed: held.length ? Math.max(...held) : longest,
      tempoChanges: session.tempoChanges,
      metronomeSeconds: Math.round(session.metronomeMs / 1000),
      modesUsed: [...session.modes],
      countInUsed: session.countInUsed,
      seeks: session.seeks,
      completed: session.completed,
    };
  }
}

/** Runs only the last of a burst of calls, such as the many changes of one slider drag. */
export class Settled {
  private readonly pending = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>();

  run(key: string, run: () => void) {
    clearTimeout(this.pending.get(key)?.timer);
    this.pending.set(key, { run, timer: setTimeout(() => this.finish(key), SAME_GESTURE_MS) });
  }

  flush() {
    for (const key of [...this.pending.keys()]) this.finish(key);
  }

  private finish(key: string) {
    const entry = this.pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(key);
    entry.run();
  }
}
