/** Works out how late an input is, and cuts and saves takes. No browser features, so scripts/test-takes.mjs can run it. */
const BEFORE = 0.12;
const AFTER = 0.32;
const RISE = 0.008;
const QUIET = 0.004;
const FAINT = 0.25;
/** Notes further apart than this were not played steadily enough to trust. */
const MAX_SPREAD = 0.08;

/** Where a note starts near `expected`: the sharpest rise in loudness, traced back to its beginning. */
function noteNear(samples: Float32Array, sampleRate: number, expected: number): { at: number; rise: number } | null {
  const size = Math.round(RISE * sampleRate);
  const hop = Math.max(1, Math.round(sampleRate / 2000));
  const loudness = (from: number) => {
    let sum = 0;
    for (let i = from; i < from + size; i += 1) sum += (samples[i] ?? 0) ** 2;
    return Math.sqrt(sum / size);
  };
  const rises: { at: number; rise: number }[] = [];
  const first = Math.max(size, Math.round((expected - BEFORE) * sampleRate));
  for (let at = first; at < Math.min(samples.length - size, (expected + AFTER) * sampleRate); at += hop) rises.push({ at, rise: loudness(at) - loudness(at - size) });
  const top = rises.reduce((best, item) => (item.rise > best.rise ? item : best), { at: 0, rise: 0 });
  if (top.rise < QUIET) return null;
  let index = rises.indexOf(top);
  while (index > 0 && top.at - rises[index - 1].at <= size * 2 && rises[index - 1].rise > top.rise * 0.1) index -= 1;
  // A rise is first seen when the note enters the later of the two windows.
  return { at: (rises[index].at + size * 0.7) / sampleRate, rise: top.rise };
}

export type Calibration = { ok: true; offsetSeconds: number } | { ok: false; reason: "quiet" | "uneven" };

/** How late the notes arrived after their clicks, taking the middle one. */
export function measureOffset(samples: Float32Array, sampleRate: number, expected: readonly number[]): Calibration {
  const found = expected.flatMap((at) => {
    const note = noteNear(samples, sampleRate, at);
    return note ? [{ gap: note.at - at, rise: note.rise }] : [];
  });
  // Where a note was missed, the ring of the one before can look like a faint new one.
  const loudest = Math.max(0, ...found.map((note) => note.rise));
  const gaps = found.filter((note) => note.rise >= loudest * FAINT).map((note) => note.gap).sort((a, b) => a - b);
  if (gaps.length < 3) return { ok: false, reason: "quiet" };
  // Of four, the earlier of the middle two: a ringing note can hide the start of the next one, never bring it forward.
  const offsetSeconds = gaps[(gaps.length - 1) >> 1];
  if (gaps.filter((gap) => Math.abs(gap - offsetSeconds) <= MAX_SPREAD / 2).length < 3) return { ok: false, reason: "uneven" };
  return { ok: true, offsetSeconds };
}

export const OFFSET_LIMIT_MS = 400;
export const OFFSET_STEP_MS = 5;
export const toOffsetMs = (seconds: number) => Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, Math.round((seconds * 1000) / OFFSET_STEP_MS) * OFFSET_STEP_MS));

/** The take alone, without its count-in, as a file any program can open. */
export function takeWav(samples: Float32Array, sampleRate: number, startSeconds: number, seconds: number): ArrayBuffer {
  const from = Math.max(0, Math.round(startSeconds * sampleRate));
  const count = Math.max(0, Math.min(samples.length - from, Math.round(seconds * sampleRate)));
  const view = new DataView(new ArrayBuffer(44 + count * 2));
  const text = (offset: number, value: string) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + count * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i += 1) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[from + i])) * 32767, true);
  return view.buffer as ArrayBuffer;
}
