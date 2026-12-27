import assert from "node:assert/strict";
import { myPractice, secondsPerDay, sittings, streakDays } from "../src/lib/practice/my-practice.ts";
import { practiseNext } from "../src/lib/practice/practise-next.ts";

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };
const NOW = Date.parse("2026-12-27T12:00:00Z"); // a Sunday
const DAY = 86_400_000;
let ids = 0;
/** One session that started `daysAgo` days before NOW. */
const row = (song, daysAgo, speed, extra = {}) => {
  const seconds = extra.seconds ?? 180; const start = extra.start ? Date.parse(extra.start) : NOW - daysAgo * DAY;
  return { id: `r${++ids}`, content_id: song, started_at: new Date(start).toISOString(), ended_at: new Date(start + (extra.span ?? seconds) * 1000).toISOString(), active_seconds: seconds, max_speed: speed, modes_used: extra.modes ?? ["track"], feel: extra.feel ?? null };
};
const song = (id, extra = {}) => ({ id, title: `Song ${id}`, type: "groove", difficulty: "beginner", publishedAt: "2026-11-01", isFreePreview: false, bpm: 120, ...extra });
const library = (...list) => new Map(list.map((item) => [item.id, item]));
const songs = library(song("a"), song("b", { publishedAt: "2026-11-02", difficulty: "intermediate", type: "fill" }), song("c", { publishedAt: "2026-11-03", difficulty: "advanced" }));
const next = (rows, of = songs, now = NOW) => practiseNext(sittings(rows), of, now);

test("0.7, 0.8 and 0.9 on one song: the progress line, and 0.95 next", () => {
  const rows = [row("a", 3, 0.7), row("a", 2, 0.8), row("a", 1, 0.9)];
  const [progress] = myPractice(rows, songs, "Africa/Lagos", NOW).songs;
  assert.deepEqual([progress.speeds, progress.best, progress.bestBpm, progress.sessions, progress.seconds], [[0.7, 0.8, 0.9], 0.9, 108, 3, 540]);
  const card = next(rows); assert.deepEqual([card.rule, card.songId, card.speed], [1, "a", 0.95]); assert.match(card.reason, /0\.95×/);
});
test("the same three speeds, played straight after each other, are still three sessions", () => {
  const rows = [0.7, 0.8, 0.9].map((speed, i) => row("a", 0, speed, { start: `2026-12-27T10:0${i * 3}:00Z`, seconds: 150 }));
  assert.equal(myPractice(rows, songs, "UTC", NOW).songs[0].sessions, 3); assert.equal(next(rows).speed, 0.95);
});
test("a short track played over and over counts as one session, with all its time", () => {
  const rows = Array.from({ length: 8 }, (_, i) => row("a", 0, 0.7, { start: new Date(Date.parse("2026-12-27T10:00:00Z") + i * 25_000).toISOString(), seconds: 20, feel: i === 7 ? 2 : null }));
  const mine = myPractice(rows, songs, "UTC", NOW);
  assert.deepEqual([mine.recent.length, mine.recent[0].seconds, mine.recent[0].feel, mine.streak], [1, 160, 2, 1]);
});

test("rule 1: the step stops at full speed, and keeps the click if it was used", () => {
  assert.equal(next([row("a", 1, 0.97)]).speed, 1);
  assert.equal(next([row("a", 1, 0.8, { modes: ["both"] })]).mode, "both"); assert.equal(next([row("a", 1, 0.8)]).mode, "track");
  assert.notEqual(next([row("a", 15, 0.8)]).rule, 1, "over 14 days ago");
  assert.equal(next([row("a", 5, 0.8), row("b", 2, 0.6)]).songId, "b", "the latest one first");
});
test("rule 2: tough at full speed", () => {
  const card = next([row("a", 1, 1, { feel: 1 })]); assert.deepEqual([card.rule, card.mode, card.speed], [2, "both", 1]); assert.match(card.reason, /with the click/);
  const plain = next([row("a", 1, 1, { feel: 1 })], library(song("a", { bpm: null }))); assert.deepEqual([plain.rule, plain.mode], [2, "track"], "no click without a beat file");
  assert.notEqual(next([row("a", 2, 1, { feel: 1 }), row("a", 1, 1, { feel: 3 })]).rule, 2, "only the last session counts");
});
test("rule 3: full speed with the click, never the click alone", () => {
  const card = next([row("a", 1, 1, { modes: ["both"] })]); assert.deepEqual([card.rule, card.mode], [3, "click"]); assert.equal(card.title, "Now try Song a with the click only");
  assert.notEqual(next([row("a", 2, 1, { modes: ["both"] }), row("a", 1, null, { modes: ["click"] })]).rule, 3);
  assert.notEqual(next([row("a", 1, 1)]).rule, 3, "never had the click");
});
test("rule 4: solid on the click alone moves on to an untried drop of the same or next level", () => {
  const alone = [row("a", 3, 1, { modes: ["both"] }), row("a", 2, null, { modes: ["click"] }), row("a", 1, null, { modes: ["click"], feel: 3 })];
  const card = next(alone); assert.deepEqual([card.rule, card.songId, card.title], [4, "b", "You've got Song a"]);
  assert.equal(next(alone, library(song("a"), song("b", { difficulty: "intermediate" }), song("d"))).songId, "d", "the same level before the next one");
  assert.notEqual(next(alone, library(song("a"), song("c", { difficulty: "advanced" }))).rule, 4, "two levels up is too far");
  assert.notEqual(next(alone.slice(0, 2)).rule, 4, "one session is not enough");
  assert.notEqual(next([...alone.slice(0, 2), row("a", 1, null, { modes: ["click"], feel: 1 })]).rule, 4, "tough is not solid");
});
test("rule 5: away for three days", () => {
  const card = next([row("a", 4, 1), row("b", 3.1, 1)]); assert.deepEqual([card.rule, card.songId, card.reason], [5, "b", "Song b"]);
  assert.equal(next([row("b", 2.5, 1)]).rule, 7);
});
test("rule 6: a new member gets the free sample, or else the newest drop", () => {
  assert.deepEqual([next([]).rule, next([]).songId], [6, "c"]); assert.equal(next([], library(song("a", { isFreePreview: true }), song("b", { publishedAt: "2026-12-01" }))).songId, "a");
  assert.equal(next([], new Map()), null, "nothing published");
});
test("nothing else fits: an untried drop, and never one that was taken down", () => {
  assert.deepEqual([next([row("a", 1, 1)]).rule, next([row("a", 1, 1)]).songId], [7, "c"]); assert.equal(next([row("gone", 1, 0.7)]).rule, 6);
});
test("the rules go in order", () => {
  const rows = [row("c", 9, 1, { modes: ["both"] }), row("b", 8, 1, { feel: 1 }), row("a", 7, 0.8)]; assert.equal(next(rows).rule, 1); assert.equal(next(rows.slice(0, 2)).rule, 2); assert.equal(next(rows.slice(0, 1)).rule, 3);
});

const streak = (rows, zone, now) => streakDays(rows, zone, Date.parse(now));
test("streak: a late night in Lagos is the next day there, and the same day in London", () => {
  // 23:30 UTC on the 25th is 00:30 on the 26th in Lagos (UTC+1), and still the 25th in London.
  const rows = [row("a", 0, 1, { start: "2026-12-25T12:00:00Z" }), row("a", 0, 1, { start: "2026-12-25T23:30:00Z" })];
  assert.equal(streak(rows, "Africa/Lagos", "2026-12-26T20:00:00Z"), 2); assert.equal(streak(rows, "Europe/London", "2026-12-26T20:00:00Z"), 1);
});
test("streak: a session across midnight is shared between both days", () => {
  // 10 minutes from 23:55 to 00:05 local time, in each zone.
  for (const [zone, start, now] of [["Africa/Lagos", "2026-12-26T22:55:00Z", "2026-12-27T08:00:00Z"], ["Europe/London", "2026-12-26T23:55:00Z", "2026-12-27T08:00:00Z"]]) {
    const rows = [row("a", 0, 1, { start, seconds: 600 })];
    assert.deepEqual([...secondsPerDay(rows, zone)].map(([day, s]) => [day, Math.round(s)]), [["2026-12-26", 300], ["2026-12-27", 300]], zone); assert.equal(streak(rows, zone, now), 2, zone);
  }
  const brief = [row("a", 0, 1, { start: "2026-12-26T23:55:00Z", seconds: 330 })]; assert.equal(streak(brief, "Europe/London", "2026-12-27T08:00:00Z"), 1, "30 seconds after midnight is not a day of practice");
});
test("streak: 2 minutes in total make a day, today can still come, and a missed day ends it", () => {
  const short = (start) => row("a", 0, 1, { start, seconds: 60 });
  assert.equal(streak([short("2026-12-27T08:00:00Z")], "UTC", "2026-12-27T12:00:00Z"), 0); assert.equal(streak([short("2026-12-27T08:00:00Z"), short("2026-12-27T09:00:00Z")], "UTC", "2026-12-27T12:00:00Z"), 1);
  const yesterday = [row("a", 0, 1, { start: "2026-12-25T08:00:00Z" }), row("a", 0, 1, { start: "2026-12-26T08:00:00Z" })];
  assert.equal(streak(yesterday, "UTC", "2026-12-27T12:00:00Z"), 2); assert.equal(streak(yesterday, "UTC", "2026-12-28T12:00:00Z"), 0);
});
test("streak: runs through the night London's clocks change", () => {
  const rows = ["2026-10-24T22:30:00Z", "2026-10-25T23:30:00Z", "2026-10-26T23:30:00Z"].map((start) => row("a", 0, 1, { start })); assert.equal(streak(rows, "Europe/London", "2026-10-26T23:50:00Z"), 3);
});
test("this week runs from Monday, against the whole of last week", () => {
  const mine = myPractice([row("a", 0, 1), row("b", 5, 1), row("a", 8, 1, { seconds: 600 })], songs, "UTC", NOW);
  assert.deepEqual([Math.round(mine.thisWeek.seconds), mine.thisWeek.sessions, Math.round(mine.lastWeek.seconds), mine.lastWeek.sessions], [360, 2, 600, 1]);
});
test("the focus mix covers 30 days, and a new member gets nothing rather than zeros", () => {
  assert.deepEqual(myPractice([row("a", 1, 1), row("b", 2, 1, { seconds: 540 }), row("c", 40, 1)], songs, "UTC", NOW).focus, [{ type: "fill", seconds: 540, share: 0.75 }, { type: "groove", seconds: 180, share: 0.25 }]);
  const none = myPractice([], songs, "UTC", NOW); assert.deepEqual([none.songs, none.focus, none.recent, none.streak], [[], [], [], 0]);
});
test("only the last 10 sessions are listed, newest first", () => {
  const { recent } = myPractice(Array.from({ length: 14 }, (_, i) => row(i % 2 ? "a" : "b", 14 - i, 1)), songs, "UTC", NOW); assert.equal(recent.length, 10); assert.ok(recent[0].startedAt > recent[9].startedAt);
});
console.log(`${passed} tests passed`);
