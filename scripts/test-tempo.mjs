import assert from "node:assert/strict";
import fs from "node:fs";
import { addTap, beatsWithFeel, bpmForSpeed, isSteady, nextClickAfterChange, planCountIn, speedForBpm, tappedBpm, trackBpmRange } from "../src/lib/metronome/tempo.ts";
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

// Every tempo offered for a track must be playable, and come back as the number shown.
for (const track of [40, 67.3, 100.2, 118.8, 136.7, 140.5, 220]) for (const feel of [0.5, 1, 2]) {
  const own = track * feel; const { min, max } = trackBpmRange(own);
  for (let bpm = min; bpm <= max; bpm += 1) {
    const speed = speedForBpm(own, bpm);
    assert.ok(speed >= 0.5 && speed <= 1.5); assert.equal(bpmForSpeed(own, speed), bpm);
  }
  assert.equal(speedForBpm(own, Math.round(own)), 1, "the shown tempo plays the untouched recording");
}
assert.equal(bpmForSpeed(118.8, 0.75), 89);

const steady = Array.from({ length: 40 }, (_, i) => i * 0.5);
assert.equal(isSteady(steady), true);
assert.equal(isSteady(steady.map((t, i) => t + (i % 2 ? 0.006 : 0))), true, "loose playing is still steady");
assert.equal(isSteady(steady.map((t) => t + t * t * 0.004)), false, "speeding up is not");
assert.equal(isSteady([1]), true);

assert.deepEqual(beatsWithFeel([1, 2, 4], 1), [1, 2, 4]);
assert.deepEqual(beatsWithFeel([1, 2, 4], 2), [1, 1.5, 2, 3, 4]);
assert.deepEqual(beatsWithFeel([1, 2, 3, 4, 5], 0.5), [1, 3, 5]);

const tapAll = (times) => times.reduce((taps, time) => addTap(taps, time), []);
assert.equal(tappedBpm(tapAll([0, 500])), null, "two taps are not a tempo yet");
assert.equal(tappedBpm(tapAll([0, 500, 1000])), 120);
assert.equal(tappedBpm(tapAll([0, 500, 1000, 1500, 2120, 2500])), 120, "one late tap does little");
assert.deepEqual(tapAll([0, 500, 1000, 4000]), [4000], "a pause starts again");
assert.equal(tapAll(Array.from({ length: 30 }, (_, i) => i * 400)).length, 8);

near(nextClickAfterChange(10, 10.25, 120, 60), 10.5); // half a beat left stays half a beat
near(nextClickAfterChange(10, 10.25, 120, 240), 10.125);
near(nextClickAfterChange(10, 9.9, 120, 60), 10);

// The count must land on the track's own beats at any starting point and speed.
for (const rate of [0.5, 0.83, 1, 1.5]) for (const position of [0, 0.3, 0.5, 3.3, 7.49, 9.5]) {
  const beats = steady.slice(1); const first = beats.findIndex((b) => b >= position);
  const plan = planCountIn(beats, first, position, rate, 0.17); const interval = 0.5 / rate;
  const beatAt = plan.startsIn + (beats[first] - position) / rate;
  assert.equal(plan.clicksIn.length, 4);
  [...plan.clicksIn, beatAt].slice(1).forEach((time, i) => near(time - plan.clicksIn[i], interval, 1e-6)); // no gap before the beat
  assert.ok(plan.startsIn >= 0.17 - 1e-9 && plan.clicksIn[0] >= 0.17 - 1e-9, "nothing is due before it can sound");
}
{ // A quiet opening longer than the count plays first; the count still ends on the beat.
  const plan = planCountIn([6, 6.5, 7], 0, 0, 1, 0.1); near(plan.startsIn, 0.1); near(plan.clicksIn[0], 4.1); near(plan.clicksIn[3], 5.6);
}
assert.equal(planCountIn(steady, steady.length, 99, 1, 0.1), null, "no beats left to count into");

const dir = "public/beat-maps"; let about = 0;
for (const file of fs.readdirSync(dir)) { const { beats } = JSON.parse(fs.readFileSync(`${dir}/${file}`, "utf8")); if (!isSteady(beats)) about += 1; }
console.log(`TEMPO_PASS (${about} of ${fs.readdirSync(dir).length} shipped drops shown as "about")`);
