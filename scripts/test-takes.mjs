import assert from "node:assert/strict";
import { findMarker, markerSamples, measureOffset, takeWav, toOffsetMs } from "../src/lib/recording/take-align.ts";
import { ClickEar } from "../src/lib/recording/click-ear.ts";
import { mixClick } from "../src/lib/metronome/click-sound.ts";
import { placeTake } from "../src/lib/metronome/practice-player.ts";

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };
let seed = 7; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
/** A plucked bass note: a quick attack, then a long ring. */
const pluck = (out, rate, at, hz, { level = 0.4, ring = 3 } = {}) => {
  for (let i = Math.round(at * rate); i < out.length; i += 1) { const t = i / rate - at; out[i] += level * Math.min(1, t / 0.004) * Math.exp(-t * ring) * (Math.sin(2 * Math.PI * hz * t) + 0.4 * Math.sin(4 * Math.PI * hz * t)); }
};

test("the marker is found to within a fifth of a millisecond, in noise, at both common rates", () => {
  for (const rate of [44_100, 48_000]) for (const at of [0.0123, 0.31, 2.4]) {
    const samples = new Float32Array(rate * 5).map(() => random() * 0.02); markerSamples(rate).forEach((v, i) => { samples[Math.round(at * rate) + i] += v * 0.8; });
    pluck(samples, rate, at + 0.5, 41, { level: 0.9 }); assert.ok(Math.abs(findMarker(samples, rate) - at) < 0.0002, `${rate} ${at}`);
  }
});
test("no marker means no guess", () => { const s = new Float32Array(48_000 * 3); pluck(s, 48_000, 0.4, 55, { level: 0.9 }); assert.equal(findMarker(s, 48_000), null); assert.equal(findMarker(new Float32Array(48_000), 48_000), null); });

const RATE = 48_000; const clicks = [2.8, 3.467, 4.133, 4.8];
const played = (delays, options = {}) => { const s = new Float32Array(RATE * 6).map(() => random() * (options.noise ?? 0.002)); delays.forEach((d, i) => { if (d !== null) pluck(s, RATE, clicks[i] + d, options.hz?.[i] ?? 55, options); }); return s; };
test("calibration finds the delay within 5 ms, on low and high notes, short or ringing", () => {
  for (const delay of [-0.06, 0, 0.045, 0.12, 0.19]) for (const hz of [[41, 41, 41, 41], [55, 73, 98, 73], [98, 98, 98, 98]]) for (const ring of [2, 12]) for (const level of [0.05, 0.6]) {
    const result = measureOffset(played([delay, delay, delay, delay], { hz, ring, level }), RATE, clicks);
    assert.ok(result.ok && Math.abs(result.offsetSeconds - delay) <= 0.005, `${delay} ${hz} ring ${ring} level ${level}: ${JSON.stringify(result)}`);
  }
});
test("human timing: the middle gap is used, and one bad or missing note does no harm", () => {
  const near = (delays, want) => { const r = measureOffset(played(delays), RATE, clicks); assert.ok(r.ok && Math.abs(r.offsetSeconds - want) <= 0.008, JSON.stringify(r)); };
  near([0.05, 0.06, 0.055, 0.045], 0.0525); near([0.05, 0.05, 0.2, 0.05], 0.05); near([0.05, null, 0.05, 0.05], 0.05);
});
test("silence and scattered notes are refused, not guessed", () => {
  assert.deepEqual(measureOffset(played([null, null, null, null]), RATE, clicks), { ok: false, reason: "quiet" }); assert.deepEqual(measureOffset(played([-0.08, 0.02, 0.12, 0.25]), RATE, clicks), { ok: false, reason: "uneven" });
});
test("the offset goes in steps of 5 ms, up to 200 either way", () => { assert.deepEqual([0.0523, -0.013, 0.31, -0.4, 0].map(toOffsetMs), [50, -15, 200, -200, 0]); });
test("a take is placed on its beat, whatever the offset", () => {
  const close = (got, when, from) => { assert.ok(Math.abs(got.when - when) < 1e-9 && Math.abs(got.from - from) < 1e-9, JSON.stringify(got)); };
  close(placeTake(10, 2.5, 0.06, 9), 10, 2.56); close(placeTake(10, 0.05, -0.2, 9), 10.15, 0); close(placeTake(10, 2.5, 0, 14), 14, 6.5);
});
test("the downloaded file holds only the take", () => {
  const samples = new Float32Array(48_000 * 4); samples[96_000] = 0.5; const view = new DataView(takeWav(samples, 48_000, 2, 1.5)); assert.equal(view.byteLength, 44 + 72_000 * 2); assert.equal(view.getInt16(44, true), 16383);
});
/** What a microphone gets during a count-in that starts at 1 s, heard in overlapping pieces as in the browser. */
const listen = ({ bpm = 120, late = 0.08, leak = 0, noise = 0.001, echo = 0, rate = 48_000, tone = 1, add = () => {} }) => {
  const beat = 60 / bpm; const countAt = [0, 1, 2, 3].map((i) => 1 + i * beat); const start = 1 + 4 * beat; const s = new Float32Array(Math.ceil(start * rate)).map(() => random() * 2 * noise);
  for (const at of countAt) { const one = new Float32Array(s.length); mixClick(one, rate, at + late); if (echo) for (let k = 1; k < 9; k += 1) mixClick(one, rate, at + late + k * 0.023); let low = 0; for (let i = 0; i < s.length; i += 1) { low += tone * (one[i] - low); s[i] += (low * leak) / 0.35; } }
  add(s, rate, countAt); const ear = new ClickEar(rate); let heardAt = null;
  for (let now = 0.7; now < start && heardAt === null; now += 0.08) { ear.hear(s.slice(Math.max(0, Math.round((now - 0.68) * rate)), Math.round(now * rate)), now); if (ear.hearsClicks(countAt)) heardAt = now; }
  return { heardAt, start };
};
test("a click in the mic is heard before the take starts: loud, faint, late, fast, slow, echoing or muffled", () => {
  for (const bpm of [40, 90, 120, 180, 240]) for (const late of [0.02, 0.09, 0.2]) for (const leak of [0.4, 0.05, 0.004]) for (const echo of [0, 1]) for (const rate of [44_100, 48_000]) {
    const r = listen({ bpm, late, leak, echo, rate, noise: leak / 20 }); assert.ok(r.heardAt !== null && r.heardAt < r.start, `${bpm} ${late} ${leak} ${echo} ${rate}`);
  }
  assert.ok(listen({ late: 0.35, leak: 0.05 }).heardAt); assert.ok(listen({ leak: 0.05, tone: 0.05 }).heardAt);
  assert.ok(listen({ leak: 0.1, add: (s, rate) => pluck(s, rate, 1.2, 55, { level: 0.3 }) }).heardAt, "while a note rings");
});
test("with headphones the sound stays on: silence, hiss, hum, talking hands, and playing or tapping on the count", () => {
  for (const bpm of [60, 90, 120, 180, 240]) for (const rate of [44_100, 48_000]) {
    for (const noise of [0, 0.0005, 0.02, 0.2]) assert.equal(listen({ bpm, rate, noise }).heardAt, null, `noise ${noise} ${bpm}`);
    for (const hz of [41, 55, 73, 98, 131]) assert.equal(listen({ bpm, rate, add: (s, r, at) => at.forEach((t) => pluck(s, r, t + 0.05, hz, { level: 0.5 })) }).heardAt, null, `playing ${hz} ${bpm}`);
    assert.equal(listen({ bpm, rate, add: (s, r, at) => at.forEach((t) => { for (let i = 0; i < 0.03 * r; i += 1) s[Math.round((t + 0.03) * r) + i] += random() * Math.exp(-i / (0.004 * r)); }) }).heardAt, null, `tapping ${bpm}`);
  }
});
test("a page too busy to listen for a moment does not invent a click", () => { const ear = new ClickEar(48_000); ear.hear(new Float32Array(32_768), 1); ear.hear(new Float32Array(32_768), 4); assert.equal(ear.hearsClicks([1, 1.5, 2, 2.5]), false); });
test("the click mixed into a copy lands on its beat", () => { const out = new Float32Array(48_000); mixClick(out, 48_000, 0.5); assert.equal(out.findIndex((v) => Math.abs(v) > 0.001) > 24_000, true); assert.equal(out.findIndex((v) => Math.abs(v) > 0.001) < 24_100, true); assert.ok(Math.max(...out) > 0.2); });
console.log(`${passed} tests passed`);
