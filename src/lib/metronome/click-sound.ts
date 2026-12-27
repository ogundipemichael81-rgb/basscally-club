const CLICK_HZ = 1046.5;
/** Browsers slow timers to about one a second in the background, so look further ahead than that. */
export const HORIZON_SECONDS = 1.3;
export const PUMP_MS = 100;
const RESUME_TIMEOUT_MS = 4000;

/** Within a few thousandths of a second, without a pop. */
export function setBusSilent(bus: GainNode, silent: boolean) {
  const now = bus.context.currentTime;
  bus.gain.cancelScheduledValues(now);
  bus.gain.setTargetAtTime(silent ? 0 : 1, now, 0.002);
  bus.gain.setValueAtTime(silent ? 0 : 1, now + 0.03);
}

/** The same click as samples, mixed into `out` from `at` seconds. */
export function mixClick(out: Float32Array, sampleRate: number, at: number) {
  const from = Math.round(at * sampleRate);
  for (let i = 0; i < 0.035 * sampleRate; i += 1) {
    if (from + i < 0 || from + i >= out.length) continue;
    const time = i / sampleRate;
    const level = time < 0.002 ? 0.0001 * 3500 ** (time / 0.002) : 0.35 * (1 / 3500) ** ((time - 0.002) / 0.033);
    out[from + i] += level * Math.sin(2 * Math.PI * CLICK_HZ * time);
  }
}

export type Click = { at: number; node: OscillatorNode };

export function scheduleClick(context: AudioContext, output: AudioNode, at: number): Click {
  const node = context.createOscillator();
  const gain = context.createGain();
  node.frequency.value = CLICK_HZ;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.35, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
  node.connect(gain).connect(output);
  node.start(at);
  node.stop(at + 0.04);
  return { at, node };
}

/** Removes clicks due at or after `from`, and returns the rest. */
export function cancelClicks(clicks: Click[], from: number): Click[] {
  return clicks.filter((click) => {
    if (click.at < from) return true;
    click.node.disconnect();
    return false;
  });
}

/** Returns null where the browser has no Web Audio. */
export function createPlaybackContext(): AudioContext | null {
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  // Where supported: keeps the phone's silent switch from muting this and not ordinary players.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
  return new Context();
}

export async function resumeContext(context: AudioContext): Promise<void> {
  if (context.state === "running") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    context.resume(),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The browser did not allow sound.")), RESUME_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

/** Keeps the screen on while sounding, because a locked phone may silence Web Audio. */
export class ScreenHold {
  private lock: { release: () => Promise<void> } | null = null;
  private wanted = false;

  hold() {
    this.wanted = true;
    if (this.lock || !("wakeLock" in navigator)) return;
    navigator.wakeLock.request("screen").then((lock) => {
      if (this.wanted && !this.lock) this.lock = lock;
      else void lock.release();
    }, () => undefined);
  }

  release() {
    this.wanted = false;
    this.lock?.release().catch(() => undefined);
    this.lock = null;
  }
}
