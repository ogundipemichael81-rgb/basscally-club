/** The sound check's test sounds and measurements. No browser features, so they can be tested directly. */
export const BEAT = 0.5;
export const TONE_HZ = 220;
const RATE = 44_100;

/** 16-bit mono WAV. */
export function makeWav(seconds: number, sample: (time: number) => number): ArrayBuffer {
  const count = Math.round(seconds * RATE);
  const view = new DataView(new ArrayBuffer(44 + count * 2));
  const text = (offset: number, value: string) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + count * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i += 1) view.setInt16(44 + i * 2, sample(i / RATE) * 32767, true);
  return view.buffer as ArrayBuffer;
}

export const tick = (time: number) => {
  const since = time % BEAT;
  return time >= BEAT && since < 0.02 ? 0.9 * Math.exp(-since * 400) * Math.cos(2 * Math.PI * 3000 * since) : 0;
};
export const tone = (time: number) => 0.3 * Math.sin(2 * Math.PI * TONE_HZ * time);

export function onsets(samples: Float32Array, threshold: number, sampleRate: number): number[] {
  const found: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (Math.abs(samples[i]) <= threshold) continue;
    found.push(i / sampleRate);
    i += Math.round(0.12 * sampleRate);
  }
  return found;
}

export function centsFrom(samples: Float32Array, sampleRate: number, target: number): number {
  let first = -1;
  let last = -1;
  let cycles = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i - 1] >= 0 || samples[i] < 0) continue;
    const at = i - samples[i] / (samples[i] - samples[i - 1]);
    if (first < 0) first = at;
    else cycles += 1;
    last = at;
  }
  return cycles ? 1200 * Math.log2((cycles * sampleRate) / (last - first) / target) : Number.NaN;
}

const furthest = (values: number[]) => values.reduce((worst, value) => (Math.abs(value) > Math.abs(worst) ? value : worst), 0);

export function measureClicks(track: Float32Array, clicks: Float32Array, sampleRate: number, speed: number) {
  const ticks = onsets(track, 0.25, sampleRate);
  // Clicks at the very edges may have lost their tick to the cut.
  const heard = onsets(clicks, 0.02, sampleRate).filter((at) => at > 0.1 && at < clicks.length / sampleRate - 0.1);
  const errors = heard.map((at) => ticks.reduce((best, time) => (Math.abs(at - time) < Math.abs(best) ? at - time : best), Infinity) * 1000);
  const gaps = ticks.slice(1).map((time, i) => ((time - ticks[i]) * speed - BEAT) * 1000);
  return { clicks: heard.length, worstClickMs: furthest(errors), worstGapMs: gaps.length ? furthest(gaps) : Infinity };
}
