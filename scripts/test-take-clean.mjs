import assert from "node:assert/strict";
import { mixClick } from "../src/lib/metronome/click-sound.ts";
import { Fft } from "../src/lib/recording/fft.ts";
import { CLEAN_FFT_SIZE, cleanTake } from "../src/lib/recording/take-clean.ts";

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };
let seed = 11; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const RATE = 48_000; const LENGTH = RATE * 12; const fft = new Fft(CLEAN_FFT_SIZE);
const add = (...all) => all[0].map((_, i) => all.reduce((sum, one) => sum + one[i], 0));
const scale = (x, by) => x.map((v) => v * by);
const level = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (a, b) => 20 * Math.log10(level(a) / level(b));
const without = (a, b) => a.map((v, i) => v - b[i]);
const NOTES = [41, 55, 49, 73, 62, 55, 41, 49];
/** A plucked line on the beat, each note up to `loose` seconds off it. */
const line = (loose, level = 0.15) => {
  const out = new Float32Array(LENGTH);
  for (let n = 0; n < 23; n += 1) {
    const at = Math.round((0.3 + n * 0.5 + random() * 2 * loose) * RATE); const hz = NOTES[n % NOTES.length] * (1 + random() * 0.004);
    for (let i = 0; i < RATE * 0.45 && at + i < LENGTH; i += 1) { const t = i / RATE; let v = 0; for (let k = 1; k < 9; k += 1) v += Math.sin(2 * Math.PI * hz * k * t + k) * Math.exp(-t * (2 + k)) / k; out[at + i] += level * Math.min(1, t / 0.003) * v; }
  }
  return out;
};
/** Drums and chords. */
const band = () => {
  const out = new Float32Array(LENGTH);
  for (let n = 0; n < 47; n += 1) { const at = Math.round((0.3 + n * 0.25) * RATE); for (let i = 0; i < 6000 && at + i < LENGTH; i += 1) out[at + i] += (n % 4 === 2 ? 0.5 : 0.2) * random() * Math.exp(-i / 900); }
  for (let n = 0; n < 6; n += 1) for (const hz of [220, 277, 330, 415].map((f) => f * [1, 1.122, 1.335][n % 3])) for (let i = 0; i < RATE * 2; i += 1) { const at = n * RATE * 2 + i; for (const k of [1, 2, 3, 5]) out[at] += (0.04 / k) * Math.sin((2 * Math.PI * hz * k * i) / RATE) * Math.min(1, i / 300) * Math.exp(-i / RATE); }
  return out;
};
const clicks = () => { const out = new Float32Array(LENGTH); for (let at = 0.3; at < 11.8; at += 0.5) mixClick(out, RATE, at); return out; };
/** What a microphone gets from a speaker: late, thin and with the room around it. */
const speaker = (sent, late) => {
  const out = new Float32Array(LENGTH); let low = 0; const thin = sent.map((v) => { low += 0.025 * (v - low); return v - low; });
  const echoes = [[0, 1], ...Array.from({ length: 40 }, () => { const t = (random() + 0.5) * 0.1; return [t, random() * Math.exp(-t * 30)]; })];
  for (const [t, by] of echoes) { const shift = Math.round((late + t) * RATE); for (let i = shift; i < LENGTH; i += 1) out[i] += thin[i - shift] * by; }
  return out;
};
const hiss = () => new Float32Array(LENGTH).map(() => random() * 0.002);
const guides = { track: band(), both: add(band(), clicks()), click: clicks(), "track with its own bass": add(band(), line(0)) };

for (const [name, sent] of Object.entries(guides)) test(`${name}: with headphones, the recording is left exactly as it was`, () => {
  for (const loose of [0.002, 0.03]) { const mic = add(line(loose), hiss()); const result = cleanTake(fft, mic, sent, RATE); assert.equal(result.heard, false); assert.equal(result.samples, mic); }
});
for (const [name, sent] of Object.entries(guides)) test(`${name}: out of a speaker, it is taken back out and the bass stays`, () => {
  for (const late of [0.03, 0.18, 0.35]) {
    const bass = add(line(0.015), hiss()); const echo = scale(speaker(sent, late), 0.4); const { samples, heard, delaySeconds } = cleanTake(fft, add(bass, echo), sent, RATE);
    assert.ok(heard, `${late} not heard`); assert.ok(Math.abs(delaySeconds - late) < 0.003, `${late}: ${delaySeconds}`);
    const left = db(without(samples, bass), echo); const change = db(without(samples, bass), bass);
    console.log(`   ${(late * 1000).toFixed(0)} ms late: speaker ${left.toFixed(1)} dB, difference from the bass alone ${change.toFixed(1)} dB`);
    // Never louder than before, and always well under the playing.
    assert.ok(left < -2 && change < -11, `${late}: ${left.toFixed(1)} dB, ${change.toFixed(1)} dB`);
  }
});
test("silence, no input and a very short take do no harm", () => {
  for (const mic of [new Float32Array(LENGTH), new Float32Array(1000)]) assert.equal(cleanTake(fft, mic, guides.both, RATE).heard, false);
  assert.equal(cleanTake(fft, line(0), new Float32Array(LENGTH), RATE).heard, false);
});
console.log(`${passed} tests passed`);
