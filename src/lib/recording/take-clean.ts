/**
 * Takes the track and click back out of a recording when the microphone heard them from the
 * speaker. No browser features, so scripts/test-take-clean.mjs can run it.
 *
 * The recording holds two things side by side: what the microphone heard, and what the player
 * was sending out. From the two, this works out how the speaker and the room changed the
 * sound, applies the same change to what was sent out, and subtracts it. The bass is not
 * filtered. With headphones or an interface nothing matches, and nothing is touched.
 */
import type { Fft } from "./fft";

const SIZE = 32_768;
/** How long the room carries on after the sound itself. */
const ROOM = 8_192;
/** Starts a little before the loudest arrival, which is not always the first. */
const EARLY = 256;
const LATEST_SECONDS = 0.45;
/** Speakers near a phone or laptop give next to nothing below this. */
const LOWEST_HZ = 60;
const HIGHEST_HZ = 12_000;
const MOST_FRAMES = 80;
/** Enough to learn the room from; the rest of a long take is only subtracted. */
const LEARN_SECONDS = 40;
/** How far one arrival must stand out from chance. */
const STANDS_OUT = 12;
const ROUNDS = 2;
const STEPS = 40;
/** Neighbouring pitches averaged together, either side. */
const SMOOTH = 24;

export type Cleaned = { samples: Float32Array; heard: boolean; /** How late the microphone heard the speaker. */ delaySeconds: number };

/** How strongly the microphone heard what was sent, for each delay. Every pitch counts the same, so arrivals are sharp. */
function path(fft: Fft, mic: Float32Array, sent: Float32Array, sampleRate: number) {
  const { size } = fft;
  const half = size / 2;
  const cross = new Float64Array(half + 1);
  const crossIm = new Float64Array(half + 1);
  const power = new Float64Array(half + 1);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const last = mic.length - size;
  const hop = Math.max(half, Math.ceil(last / MOST_FRAMES));
  for (let from = 0; from <= last; from += hop) {
    for (let i = 0; i < size; i += 1) {
      const shape = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
      re[i] = mic[from + i] * shape;
      im[i] = sent[from + i] * shape;
    }
    fft.forward(re, im);
    // Two real signals went through as one: take them apart.
    for (let k = 1; k < half; k += 1) {
      const n = size - k;
      const mr = (re[k] + re[n]) / 2; const mi = (im[k] - im[n]) / 2;
      const sr = (im[k] + im[n]) / 2; const si = (re[n] - re[k]) / 2;
      cross[k] += mr * sr + mi * si;
      crossIm[k] += mi * sr - mr * si;
      power[k] += sr * sr + si * si;
    }
  }
  const low = Math.round((LOWEST_HZ * size) / sampleRate);
  const high = Math.round((HIGHEST_HZ * size) / sampleRate);
  let most = 0;
  for (let k = low; k < high; k += 1) most = Math.max(most, power[k]);
  re.fill(0); im.fill(0);
  for (let k = low; k < high; k += 1) {
    if (power[k] <= most * 1e-5) continue;
    const by = Math.hypot(cross[k], crossIm[k]) || 1;
    re[k] = cross[k] / by; im[k] = crossIm[k] / by;
    re[size - k] = re[k]; im[size - k] = -im[k];
  }
  fft.inverse(re, im);
  return re;
}

export function cleanTake(fft: Fft, mic: Float32Array, sent: Float32Array, sampleRate: number): Cleaned {
  const same: Cleaned = { samples: mic, heard: false, delaySeconds: 0 };
  const silent = (samples: Float32Array) => samples.every((value) => Math.abs(value) < 1e-5);
  if (mic.length < SIZE * 2 || silent(mic) || silent(sent)) return same;
  const learn = Math.min(mic.length, LEARN_SECONDS * sampleRate);
  const micPart = mic.subarray(0, learn);
  const sentPart = sent.subarray(0, learn);
  const arrivals = path(fft, micPart, sentPart, sampleRate);
  const span = Math.round(LATEST_SECONDS * sampleRate);
  let at = 0;
  let sum = 0;
  for (let i = 0; i < span; i += 1) {
    sum += arrivals[i] ** 2;
    if (Math.abs(arrivals[i]) > Math.abs(arrivals[at])) at = i;
  }
  if (!(Math.abs(arrivals[at]) > STANDS_OUT * Math.sqrt(sum / span))) return same;

  const late = at - EARLY;
  // The first answer shows how loud the bass is at each pitch; the next one allows for it.
  let room = roomSound(fft, micPart, sentPart, micPart, late, sampleRate);
  for (let round = 1; round < ROUNDS; round += 1) room = roomSound(fft, micPart, sentPart, subtract(fft, micPart, sentPart, room, late), late, sampleRate);
  return { samples: subtract(fft, mic, sent, room, late), heard: true, delaySeconds: at / sampleRate };
}

/**
 * The best fit for what the speaker and room do to a sound, as an echo of `ROOM` samples.
 * Pitches where `rest`, the playing itself, is loud say little about the room, so they count less.
 */
function roomSound(fft: Fft, mic: Float32Array, sent: Float32Array, rest: Float32Array, late: number, sampleRate: number): Float64Array {
  const { size } = fft;
  const half = size / 2;
  const crossRe = new Float64Array(size);
  const crossIm = new Float64Array(size);
  const auto = new Float64Array(size);
  const loud = new Float64Array(half + 1);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const shortRe = new Float64Array(size);
  const shortIm = new Float64Array(size);
  const piece = size - ROOM;
  const last = mic.length - size - Math.max(0, late);
  const hop = Math.max(piece, Math.ceil(last / MOST_FRAMES));
  for (let from = Math.max(0, -late); from <= last; from += hop) {
    for (let i = 0; i < size; i += 1) {
      re[i] = mic[from + late + i];
      im[i] = sent[from + i];
      shortRe[i] = i < piece ? sent[from + i] : 0;
      shortIm[i] = rest[from + late + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    }
    fft.forward(re, im);
    fft.forward(shortRe, shortIm);
    for (let k = 1; k < half; k += 1) {
      const n = size - k;
      const mr = (re[k] + re[n]) / 2; const mi = (im[k] - im[n]) / 2;
      const sr = (im[k] + im[n]) / 2; const si = (re[n] - re[k]) / 2;
      const ar = (shortRe[k] + shortRe[n]) / 2; const ai = (shortIm[k] - shortIm[n]) / 2;
      const br = (shortIm[k] + shortIm[n]) / 2; const bi = (shortRe[n] - shortRe[k]) / 2;
      crossRe[k] += mr * ar + mi * ai;
      crossIm[k] += mi * ar - mr * ai;
      auto[k] += sr * ar + si * ai;
      loud[k] += br * br + bi * bi;
    }
  }
  const low = Math.round((LOWEST_HZ * size) / sampleRate);
  const high = Math.round((HIGHEST_HZ * size) / sampleRate);
  // Smoothed over neighbouring pitches, so single ones do not swing the answer.
  const sums = new Float64Array(half + 2);
  for (let k = 0; k <= half; k += 1) sums[k + 1] = sums[k] + loud[k];
  let floor = 0;
  for (let k = low; k < high; k += 1) floor += loud[k];
  floor = (floor / (high - low)) * 1e-4 + 1e-30;
  for (let k = 0; k <= half; k += 1) {
    const n = (size - k) % size;
    if (k < low || k >= high) {
      crossRe[k] = crossIm[k] = auto[k] = crossRe[n] = crossIm[n] = auto[n] = 0;
      continue;
    }
    const weight = 1 / ((sums[k + SMOOTH + 1] - sums[k - SMOOTH]) / (2 * SMOOTH + 1) + floor);
    crossRe[k] *= weight; crossIm[k] *= weight; auto[k] = Math.max(0, auto[k] * weight);
    crossRe[n] = crossRe[k]; crossIm[n] = -crossIm[k]; auto[n] = auto[k];
  }
  fft.inverse(crossRe, crossIm);

  // Conjugate gradients: a few dozen steps towards the echo that explains the most.
  const room = new Float64Array(ROOM);
  const left = crossRe.slice(0, ROOM);
  const towards = left.slice();
  let error = left.reduce((sum, value) => sum + value * value, 0);
  const enough = error * 1e-8;
  const ridge = (auto.reduce((sum, value) => sum + value, 0) / size) * 1e-3;
  for (let step = 0; step < STEPS && error > enough; step += 1) {
    re.fill(0); im.fill(0);
    re.set(towards);
    fft.forward(re, im);
    for (let k = 0; k < size; k += 1) { re[k] *= auto[k]; im[k] *= auto[k]; }
    fft.inverse(re, im);
    let along = 0;
    for (let i = 0; i < ROOM; i += 1) { re[i] += ridge * towards[i]; along += towards[i] * re[i]; }
    if (along <= 0) break;
    const move = error / along;
    let next = 0;
    for (let i = 0; i < ROOM; i += 1) { room[i] += move * towards[i]; left[i] -= move * re[i]; next += left[i] * left[i]; }
    for (let i = 0; i < ROOM; i += 1) towards[i] = left[i] + (next / error) * towards[i];
    error = next;
  }
  return room;
}

/** `mic` without `sent` as the room changed it. Works through the take two pieces at a time. */
function subtract(fft: Fft, mic: Float32Array, sent: Float32Array, room: Float64Array, late: number): Float32Array {
  const { size } = fft;
  const out = mic.slice();
  const roomRe = new Float64Array(size);
  const roomIm = new Float64Array(size);
  roomRe.set(room);
  fft.forward(roomRe, roomIm);
  const piece = size - room.length;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let from = 0; from < sent.length; from += piece * 2) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < piece; i += 1) { re[i] = sent[from + i] ?? 0; im[i] = sent[from + piece + i] ?? 0; }
    fft.forward(re, im);
    for (let k = 0; k < size; k += 1) {
      const a = re[k] * roomRe[k] - im[k] * roomIm[k];
      im[k] = re[k] * roomIm[k] + im[k] * roomRe[k];
      re[k] = a;
    }
    fft.inverse(re, im);
    for (let i = 0; i < size; i += 1) {
      const first = from + late + i;
      if (first >= 0 && first < out.length) out[first] -= re[i];
      const second = first + piece;
      if (second >= 0 && second < out.length) out[second] -= im[i];
    }
  }
  return out;
}

export const CLEAN_FFT_SIZE = SIZE;
