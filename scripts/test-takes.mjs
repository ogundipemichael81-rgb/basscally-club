import assert from "node:assert/strict";
import { measureOffset, takeWav, toOffsetMs } from "../src/lib/recording/take-align.ts";
import { mixClick } from "../src/lib/metronome/click-sound.ts";
import { placeTake } from "../src/lib/metronome/practice-player.ts";

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };
let seed = 7; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
/** A plucked bass note: a quick attack, then a long ring. */
const pluck = (out, rate, at, hz, { level = 0.4, ring = 3 } = {}) => {
  for (let i = Math.round(at * rate); i < out.length; i += 1) { const t = i / rate - at; out[i] += level * Math.min(1, t / 0.004) * Math.exp(-t * ring) * (Math.sin(2 * Math.PI * hz * t) + 0.4 * Math.sin(4 * Math.PI * hz * t)); }
};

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
test("the offset goes in steps of 5 ms, up to 400 either way", () => { assert.deepEqual([0.0523, -0.013, 0.51, -0.6, 0].map(toOffsetMs), [50, -15, 400, -400, 0]); });
test("a take is placed on its beat, whatever the offset", () => {
  const close = (got, when, from) => { assert.ok(Math.abs(got.when - when) < 1e-9 && Math.abs(got.from - from) < 1e-9, JSON.stringify(got)); };
  close(placeTake(10, 2.5, 0.06, 9), 10, 2.56); close(placeTake(10, 0.05, -0.2, 9), 10.15, 0); close(placeTake(10, 2.5, 0, 14), 14, 6.5);
});
test("the downloaded file holds only the take", () => {
  const samples = new Float32Array(48_000 * 4); samples[96_000] = 0.5; const view = new DataView(takeWav(samples, 48_000, 2, 1.5)); assert.equal(view.byteLength, 44 + 72_000 * 2); assert.equal(view.getInt16(44, true), 16383);
});
test("the click mixed into a copy lands on its beat", () => { const out = new Float32Array(48_000); mixClick(out, 48_000, 0.5); assert.equal(out.findIndex((v) => Math.abs(v) > 0.001) > 24_000, true); assert.equal(out.findIndex((v) => Math.abs(v) > 0.001) < 24_100, true); assert.ok(Math.max(...out) > 0.2); });
console.log(`${passed} tests passed`);
