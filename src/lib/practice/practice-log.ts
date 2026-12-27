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
  /** Recordings started. The recordings themselves never leave the device. */
  takes: number;
};

/** How a session felt: 1 tough, 2 getting there, 3 nailed it. */
export type PracticeFeel = 1 | 2 | 3;

type Options = {
  /** May be called again for the same id, with later totals. */
  send?: (snapshot: PracticeSnapshot) => void;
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
  /** How long each mode was played. */
  modeMs: Map<PracticeModeUsed, number>;
  tempoChanges: number;
  countInUsed: boolean;
  seeks: number;
  completed: boolean;
  takes: number;
};

/** Practice of at least this long is worth asking about. */
export const CHECK_IN_MS = 2 * 60 * 1000;
export const PAUSE_ENDS_SESSION_MS = 10 * 60 * 1000;
export const TICK_MS = 5_000;
/** A longer gap between ticks means the device was asleep, not that someone was playing. */
const MAX_GAP_MS = 2 * 60 * 1000;
/** Speeds and modes passed through on the way, such as while the click loads, do not count as practised. */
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
  /** Practice since the last check-in. Short tracks end a session each time, so this runs across them. */
  private sinceCheckInMs = 0;
  private last: { snapshot: PracticeSnapshot; at: number } | null = null;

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

  takeStarted() {
    if (this.session) this.session.takes += 1;
  }

  /** The session to ask about, once there has been enough practice; otherwise null. */
  checkIn(): PracticeSnapshot | null {
    this.count();
    if (this.sinceCheckInMs < CHECK_IN_MS) return null;
    if (this.session) return this.snapshot(this.session);
    if (!this.last) return null;
    const { snapshot, at } = this.last;
    const later = Math.round((this.now() - at) / 1000);
    return { ...snapshot, startedSecondsAgo: snapshot.startedSecondsAgo + later, endedSecondsAgo: snapshot.endedSecondsAgo + later };
  }

  /** Answered or skipped: do not ask again until there has been more practice. */
  checkedIn() {
    this.count();
    this.sinceCheckInMs = 0;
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
    this.last = { snapshot, at: this.now() };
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
    return { id, startedAt: at, lastPlayedAt: at, activeMs: 0, metronomeMs: 0, startSpeed: null, endSpeed: null, speedMs: new Map(), modeMs: new Map(), tempoChanges: 0, countInUsed: false, seeks: 0, completed: false, takes: 0 };
  }

  /** Credits the time since the last call to whatever was playing during it. */
  private count() {
    if (!this.playing) return;
    const at = this.now();
    const ms = Math.min(Math.max(0, at - this.countedAt), MAX_GAP_MS);
    this.countedAt = at;
    if (ms === 0) return;
    const session = this.session;
    if (!session) return;
    session.activeMs += ms;
    this.sinceCheckInMs += ms;
    session.lastPlayedAt = at;
    if (this.clickOnly || this.metronomeOn) session.metronomeMs += ms;
    const mode = this.clickOnly ? "click" : this.metronomeOn ? "both" : "track";
    session.modeMs.set(mode, (session.modeMs.get(mode) ?? 0) + ms);
    if (this.clickOnly) return;
    session.startSpeed ??= this.speed;
    session.endSpeed = this.speed;
    session.speedMs.set(this.speed, (session.speedMs.get(this.speed) ?? 0) + ms);
  }

  private snapshot(session: Session): PracticeSnapshot {
    const at = this.now();
    const speeds = practised(session.speedMs);
    return {
      id: session.id,
      startedSecondsAgo: Math.round((at - session.startedAt) / 1000),
      endedSecondsAgo: Math.round((at - session.lastPlayedAt) / 1000),
      activeSeconds: Math.round(session.activeMs / 1000),
      startSpeed: session.startSpeed,
      endSpeed: session.endSpeed,
      maxSpeed: speeds.length ? Math.max(...speeds) : null,
      tempoChanges: session.tempoChanges,
      metronomeSeconds: Math.round(session.metronomeMs / 1000),
      modesUsed: practised(session.modeMs),
      countInUsed: session.countInUsed,
      seeks: session.seeks,
      completed: session.completed,
      takes: session.takes,
    };
  }
}

/** What was played for a while, or if nothing was, what was played longest. */
function practised<T>(times: Map<T, number>): T[] {
  const all = [...times];
  const held = all.filter(([, ms]) => ms >= HELD_MS);
  return (held.length ? held : all.sort((a, b) => b[1] - a[1]).slice(0, 1)).map(([value]) => value);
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
