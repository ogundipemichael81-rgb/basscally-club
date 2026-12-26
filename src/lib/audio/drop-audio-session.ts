/**
 * Owns playback of one drop. One <audio> element is kept for the whole visit: browsers
 * unlock sound per element on the first tap.
 * A failed or expired link is replaced on the same element, at the same position.
 *
 * No React and no app imports, so scripts/test-playback-session.mjs can run it directly.
 */
export type DropAudioState = "idle" | "loading" | "playing" | "paused" | "error";

export type AudioLink = { url: string; expiresInSeconds: number };

export type PlaybackReport = {
  /** link: our server refused; start: the browser could not start; playing: it broke midway. */
  stage: "link" | "start" | "playing";
  code: string;
  recovered: boolean;
  positionSeconds: number;
};

/** The link request was answered with a refusal. `message` is shown to the player. */
export class AudioLinkError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AudioLinkError";
    this.status = status;
  }
}

type Options = {
  createAudio: () => HTMLAudioElement;
  fetchLink: () => Promise<AudioLink>;
  onState: (state: DropAudioState, message?: string) => void;
  onReport?: (report: PlaybackReport) => void;
  now?: () => number;
};

const LINK_MARGIN_MS = 5 * 60 * 1000;
export const SLOW_START_MS = 15_000;
/** Generous, because slow connections do get there; Try again starts a new request sooner. */
export const LINK_TIMEOUT_MS = 30_000;
/** A second break this soon after a recovery is a real fault, not a blip. */
const RECOVERY_PROGRESS_SECONDS = 5;

const MESSAGES = {
  blocked: "Ready. Press Play once more to start.",
  slow: "This is taking longer than usual. Press Try again, or check your connection.",
  failed: "This drop could not play. Press Play to try again.",
} as const;

export class DropAudioSession {
  readonly audio: HTMLAudioElement;
  private readonly options: Options;
  private readonly now: () => number;
  private speed = 1;
  private linkExpiresAt = 0;
  private broken = false;
  private loadingLink: Promise<void> | null = null;
  private linkRequest = 0;
  /** Raised by every play, pause and dispose, so a late answer cannot act on an old tap. */
  private token = 0;
  private wanted = false;
  private starting = false;
  private disposed = false;
  private lastRecoveryPosition: number | null = null;
  private resumeAt: number | null = null;

  constructor(options: Options) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.audio = options.createAudio();
    // The metronome fetches the same file, and a browser may refuse a copy cached without this mode.
    this.audio.crossOrigin = "anonymous";
    this.audio.preload = "metadata";
    this.audio.addEventListener("error", this.handleError);
    this.audio.addEventListener("pause", this.handlePause);
    this.audio.addEventListener("playing", this.handlePlaying);
    this.audio.addEventListener("ended", this.handleEnded);
    this.audio.addEventListener("loadedmetadata", this.handleMetadata);
  }

  /** Get the link before the first tap, so the tap can start sound at once. Failure is silent. */
  async prepare(): Promise<void> {
    try {
      if (!this.isReady()) await this.reload();
    } catch {
      // The tap will ask again and report properly if it still fails.
    }
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.applySpeed();
  }

  seek(seconds: number) {
    // While a replacement link loads, the position is applied once it is ready.
    if (this.resumeAt !== null) this.resumeAt = seconds;
    else this.audio.currentTime = seconds;
  }

  pause() {
    this.token += 1;
    this.wanted = false;
    this.starting = false;
    this.audio.pause();
    this.options.onState("paused");
  }

  /** Call directly from the tap. Never throws; the outcome arrives through onState. */
  async play(): Promise<void> {
    this.lastRecoveryPosition = null;
    await this.start("start");
  }

  dispose() {
    this.token += 1;
    this.disposed = true;
    this.wanted = false;
    this.audio.removeEventListener("error", this.handleError);
    this.audio.removeEventListener("pause", this.handlePause);
    this.audio.removeEventListener("playing", this.handlePlaying);
    this.audio.removeEventListener("ended", this.handleEnded);
    this.audio.removeEventListener("loadedmetadata", this.handleMetadata);
    this.audio.pause();
  }

  /** The working link, or null when a new one is needed. */
  get currentUrl(): string | null {
    return this.isReady() ? this.audio.src : null;
  }

  private isReady() {
    return !this.broken && this.now() < this.linkExpiresAt;
  }

  private async start(stage: "start" | "playing", firstCode?: string): Promise<void> {
    const token = ++this.token;
    this.wanted = true;
    this.starting = true;
    this.options.onState("loading");
    const slowTimer = setTimeout(() => {
      if (token !== this.token) return;
      // Let the player retry with a fresh link; the current attempt may still succeed.
      this.broken = true;
      this.loadingLink = null;
      this.report(stage, "slow_start", false);
      this.options.onState("loading", MESSAGES.slow);
    }, SLOW_START_MS);

    let failure = firstCode;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          if (!this.isReady()) {
            // Still inside the tap here: load() lets the browser allow this element to play afterwards.
            if (this.linkExpiresAt === 0) this.audio.load();
            await this.reload();
            if (token !== this.token) return;
          }
          await this.audio.play();
          if (token !== this.token) return;
          this.broken = false;
          this.starting = false;
          if (failure) this.report(stage, failure, true);
          this.options.onState("playing");
          return;
        } catch (error) {
          if (token !== this.token) return;
          const name = error instanceof Error ? error.name : "unknown";
          if (name === "NotAllowedError") {
            this.giveUp("paused", MESSAGES.blocked);
            this.report(stage, "blocked_by_browser", false);
            return;
          }
          if (error instanceof AudioLinkError) {
            failure = `link_${error.status}`;
            if (error.status === 401 || error.status === 404 || attempt === 1) {
              this.giveUp("error", error.message);
              this.report("link", failure, false);
              return;
            }
          } else {
            failure = this.mediaCode(name);
          }
          this.broken = true;
        }
      }
      this.giveUp("error", MESSAGES.failed);
      this.report(stage, failure ?? "unknown", false);
    } finally {
      clearTimeout(slowTimer);
    }
  }

  private giveUp(state: DropAudioState, message: string) {
    this.wanted = false;
    this.starting = false;
    // Never leave sound running behind a message that says it stopped.
    this.audio.pause();
    this.options.onState(state, message);
  }

  /** New link on the same element, keeping position. Simultaneous callers share one request. */
  private reload(): Promise<void> {
    if (!this.loadingLink) {
      const request: Promise<void> = this.loadLink().finally(() => {
        if (this.loadingLink === request) this.loadingLink = null;
      });
      this.loadingLink = request;
    }
    return this.loadingLink;
  }

  private async loadLink() {
    const request = ++this.linkRequest;
    const link = await this.options.fetchLink();
    // A slow answer must not replace the source a newer request already set.
    if (this.disposed || request !== this.linkRequest) return;
    const position = this.audio.currentTime;
    if (position > 0 && !this.audio.ended) this.resumeAt = position;
    this.broken = false;
    this.linkExpiresAt = this.now() + Math.max(link.expiresInSeconds * 1000 - LINK_MARGIN_MS, 60_000);
    this.audio.src = link.url;
    this.applySpeed();
  }

  private applySpeed() {
    // Loading a new source resets playbackRate to defaultPlaybackRate, so set both.
    this.audio.defaultPlaybackRate = this.speed;
    this.audio.playbackRate = this.speed;
    this.audio.preservesPitch = true;
    // Older browsers only know the prefixed name.
    (this.audio as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
  }

  private mediaCode(name: string) {
    const code = this.audio.error?.code;
    return code ? `media_error_${code}` : name;
  }

  private report(stage: PlaybackReport["stage"], code: string, recovered: boolean) {
    this.options.onReport?.({ stage, code, recovered, positionSeconds: Math.round(this.resumeAt ?? this.audio.currentTime) });
  }

  private readonly handleMetadata = () => {
    if (this.resumeAt === null) return;
    const target = this.resumeAt;
    this.resumeAt = null;
    this.audio.currentTime = target;
  };

  private readonly handleError = () => {
    this.broken = true;
    // While starting, play() rejects too and handles it. When not playing, the next tap reloads.
    if (!this.wanted || this.starting) return;
    const position = this.audio.currentTime;
    const code = this.mediaCode("unknown");
    if (this.lastRecoveryPosition !== null && Math.abs(position - this.lastRecoveryPosition) < RECOVERY_PROGRESS_SECONDS) {
      this.token += 1;
      this.giveUp("error", MESSAGES.failed);
      this.report("playing", code, false);
      return;
    }
    this.lastRecoveryPosition = position;
    void this.start("playing", code);
  };

  /** Paused from outside the page: headphones unplugged, a phone call, lock-screen controls. */
  private readonly handlePause = () => {
    if (!this.wanted || this.starting || this.broken || this.audio.ended) return;
    this.wanted = false;
    this.options.onState("paused");
  };

  /** Resumed from outside the page, such as lock-screen controls. */
  private readonly handlePlaying = () => {
    if (this.wanted || this.starting || this.audio.paused) return;
    this.wanted = true;
    this.options.onState("playing");
  };

  private readonly handleEnded = () => {
    this.wanted = false;
    this.options.onState("idle");
  };
}
