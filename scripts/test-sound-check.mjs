import assert from "node:assert/strict";
import { centsFrom, makeWav, measureClicks, tick, tone, TONE_HZ } from "../src/lib/metronome/sound-check-measure.ts";

// The check must catch the faults it exists for, not only pass good sound.
const SR = 48_000;
const render = (seconds, sample) => Float32Array.from({ length: seconds * SR }, (_, i) => sample(i / SR));
/** Track heard at `speed`, starting part-way in; `skipAt` jumps the music ahead by `skip` seconds. */
const track = (speed, { skipAt = Infinity, skip = 0 } = {}) => render(4, (t) => tick(1.2 + t * speed + (t > skipAt ? skip : 0)));
const clicks = (speed, late = 0) => render(4, (t) => {
  const since = ((1.2 + (t - late) * speed) % 0.5) / speed;
  return since < 0.03 ? 0.3 * Math.sin(2 * Math.PI * 1046.5 * since) : 0;
});

for (const speed of [0.5, 0.75, 1, 1.25, 1.5]) {
  const good = measureClicks(track(speed), clicks(speed), SR, speed);
  assert.ok(good.clicks >= 2 && Math.abs(good.worstClickMs) < 3 && Math.abs(good.worstGapMs) < 3, `${speed}x good sound passes: ${JSON.stringify(good)}`);
  const late = measureClicks(track(speed), clicks(speed, 0.06), SR, speed);
  assert.ok(Math.abs(late.worstClickMs - 60) < 4, `${speed}x reports 60 ms late: ${late.worstClickMs}`);
  const skipped = measureClicks(track(speed, { skipAt: 2, skip: 0.08 }), clicks(speed), SR, speed);
  assert.ok(Math.abs(skipped.worstGapMs) > 70, `${speed}x notices a skip: ${skipped.worstGapMs}`);
}
const silent = measureClicks(new Float32Array(SR * 4), new Float32Array(SR * 4), SR, 1);
assert.equal(silent.clicks, 0);
assert.equal(silent.worstGapMs, Infinity, "silence cannot pass");
assert.ok(Math.abs(centsFrom(render(1, tone), SR, TONE_HZ)) < 0.5);
assert.ok(Math.abs(centsFrom(render(1, (t) => tone(t * 2 ** (1 / 12))), SR, TONE_HZ) - 100) < 1, "a semitone sharp reads 100 cents");
assert.ok(Number.isNaN(centsFrom(new Float32Array(SR), SR, TONE_HZ)));
const wav = makeWav(0.1, tone);
assert.equal(wav.byteLength, 44 + 4410 * 2);
assert.equal(new TextDecoder().decode(wav.slice(0, 4)), "RIFF");
console.log("SOUND_CHECK_PASS");
