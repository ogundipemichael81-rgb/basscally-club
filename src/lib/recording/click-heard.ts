/**
 * Whether a recording already has the click in it, because the microphone heard the speaker,
 * and how late it arrived. With headphones or an interface it does not, and playback adds it.
 * No browser features, so scripts/test-takes.mjs can run it.
 */
const CLICK_HZ = 1046.5;
/** The same check at pitches that are not the click: a note's attack is as loud there. */
const OTHER_HZ = [560, 720, 1450, 1700];
const WINDOW = 0.02;
/** A click sounds strongest in the window that starts this long before it. */
const PEAK_AT = 0.006;
const LATEST = 0.45;
const ABOVE_OTHERS = 2.5;
const ABOVE_USUAL = 5;
const FAINTEST = 0.0002;

/** How strongly `hz` sounds in a short window, for windows a millisecond apart. */
function strength(samples: Float32Array, sampleRate: number, hz: number): number[] {
  const size = Math.round(WINDOW * sampleRate);
  const hop = Math.round(sampleRate / 1000);
  const cos = Float32Array.from({ length: size }, (_, i) => Math.cos((2 * Math.PI * hz * i) / sampleRate) * Math.sin((Math.PI * i) / size) ** 2);
  const sin = Float32Array.from({ length: size }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sampleRate) * Math.sin((Math.PI * i) / size) ** 2);
  const out: number[] = [];
  for (let from = 0; from + size <= samples.length; from += hop) {
    let a = 0;
    let b = 0;
    for (let i = 0; i < size; i += 1) { a += samples[from + i] * cos[i]; b += samples[from + i] * sin[i]; }
    out.push((Math.hypot(a, b) * 4) / size);
  }
  return out;
}

/** `clicksAt` in seconds from the start of `samples`. Null when the click is not in there. */
export function clickHeard(samples: Float32Array, sampleRate: number, clicksAt: readonly number[]): { delaySeconds: number } | null {
  const beat = clicksAt.length > 1 ? clicksAt[1] - clicksAt[0] : LATEST;
  const reach = Math.round((Math.min(LATEST, beat * 0.95) + WINDOW) * sampleRate);
  const starts = clicksAt.map((at) => Math.round(at * sampleRate)).filter((start) => start >= 0 && start + reach <= samples.length);
  if (starts.length === 0) return null;
  // Every click is equally late, so they add up. Notes and noise do not.
  const together = new Float32Array(reach);
  for (const start of starts) for (let i = 0; i < reach; i += 1) together[i] += samples[start + i] / starts.length;
  const click = strength(together, sampleRate, CLICK_HZ);
  const top = Math.max(...click);
  const at = click.indexOf(top);
  const usual = [...click].sort((a, b) => a - b)[click.length >> 1];
  const others = Math.max(...OTHER_HZ.map((hz) => Math.max(...strength(together, sampleRate, hz).slice(Math.max(0, at - 10), at + 11))));
  if (top < FAINTEST || top < usual * ABOVE_USUAL || top < others * ABOVE_OTHERS) return null;
  return { delaySeconds: Math.max(0, at / 1000 + PEAK_AT) };
}
