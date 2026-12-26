/** Tempo arithmetic for the practice player. Pure, so scripts/test-tempo.mjs can run it directly. */
export const CLICK_MIN_BPM = 40;
export const CLICK_MAX_BPM = 240;
export const CLICK_DEFAULT_BPM = 100;
const SPEED_MIN = 0.5;
const SPEED_MAX = 1.5;
const COUNT_IN_BEATS = 4;
const TAP_RESET_MS = 2000;
const TAPS_KEPT = 8;

/** How often to click against the track's beat: half, every beat, or double. */
export type Feel = 0.5 | 1 | 2;

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The tempos a track can be played at, as whole BPM. */
export function trackBpmRange(trackBpm: number) {
  return { min: Math.ceil(trackBpm * SPEED_MIN), max: Math.floor(trackBpm * SPEED_MAX) };
}

export const bpmForSpeed = (trackBpm: number, speed: number) => Math.round(trackBpm * speed);

export function speedForBpm(trackBpm: number, bpm: number): number {
  // The track's own tempo, as shown, plays the untouched recording.
  if (Math.round(bpm) === Math.round(trackBpm)) return 1;
  return clamp(bpm / trackBpm, SPEED_MIN, SPEED_MAX);
}

/** Whether the tempo stays within 1.5% throughout. Compared over 8 beats, so one loose beat does not count. */
export function isSteady(beats: readonly number[]): boolean {
  const span = Math.min(8, beats.length - 1);
  if (span < 1) return true;
  let shortest = Infinity;
  let longest = 0;
  for (let i = span; i < beats.length; i += 1) {
    const length = beats[i] - beats[i - span];
    shortest = Math.min(shortest, length);
    longest = Math.max(longest, length);
  }
  return longest / shortest <= 1.03;
}

export function beatsWithFeel(beats: readonly number[], feel: Feel): readonly number[] {
  if (feel === 0.5) return beats.filter((_, i) => i % 2 === 0);
  if (feel === 2) return beats.flatMap((beat, i) => (i + 1 < beats.length ? [beat, (beat + beats[i + 1]) / 2] : [beat]));
  return beats;
}

/** Adds a tap. A pause of two seconds starts a new count. */
export function addTap(taps: readonly number[], now: number): number[] {
  const last = taps.at(-1);
  return last === undefined || now - last > TAP_RESET_MS ? [now] : [...taps, now].slice(-TAPS_KEPT);
}

/** The tapped tempo, from the third tap. The middle interval is used, so one uneven tap does little. */
export function tappedBpm(taps: readonly number[]): number | null {
  if (taps.length < 3) return null;
  const gaps = taps.slice(1).map((tap, i) => tap - taps[i]).sort((a, b) => a - b);
  const middle = gaps.length >> 1;
  const gap = gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
  return gap > 0 ? Math.round(60_000 / gap) : null;
}

/** When the next click falls after a tempo change: the part of the beat already passed still counts. */
export function nextClickAfterChange(now: number, nextClick: number, oldBpm: number, newBpm: number): number {
  return now + Math.max(0, nextClick - now) * (oldBpm / newBpm);
}

/**
 * Four clicks that lead straight into the track's next beat. Times are seconds after now.
 * `startsIn` is when the track itself starts: a quiet opening or pickup plays under the count.
 */
export function planCountIn(beats: readonly number[], firstBeat: number, position: number, rate: number, soonest: number) {
  if (firstBeat >= beats.length || beats.length < 2) return null;
  const from = Math.min(firstBeat, beats.length - 2);
  const interval = (beats[from + 1] - beats[from]) / rate;
  const untilBeat = (beats[firstBeat] - position) / rate;
  const beatIn = soonest + Math.max(COUNT_IN_BEATS * interval, untilBeat);
  return {
    startsIn: beatIn - untilBeat,
    clicksIn: Array.from({ length: COUNT_IN_BEATS }, (_, i) => beatIn - (COUNT_IN_BEATS - i) * interval),
  };
}
