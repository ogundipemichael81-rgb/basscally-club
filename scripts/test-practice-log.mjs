import assert from "node:assert/strict";
import fs from "node:fs";
import { PracticeLog, Settled } from "../src/lib/practice/practice-log.ts";
import { deviceClass, practiceReportSchema, practiceTotals } from "../src/lib/practice/practice-report.ts";
import { practiceMetrics } from "../src/lib/practice/practice-metrics.ts";

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log("ok -", name); };
function setup(options = {}) {
  let at = 1_000_000; let ids = 0; const sent = [];
  const log = new PracticeLog({ now: () => at, newId: () => `id-${++ids}`, send: (s) => sent.push(s), ...options });
  // Time passes in ticks, as it does in the browser.
  const wait = (seconds) => { for (let left = seconds * 1000; left > 0; left -= 5000) { at += Math.min(5000, left); log.tick(); } };
  return { log, sent, wait, jump: (seconds) => { at += seconds * 1000; }, last: () => sent.at(-1) };
}

test("a 3-minute practice is one session with the right totals", () => {
  const t = setup(); t.jump(40); t.log.setPlaying(true); t.wait(30);
  t.log.setSpeed(0.8); t.log.tempoChanged("typed"); t.wait(30); t.log.seeked(); t.wait(30);
  t.log.setMetronomeOn(true); for (let i = 0; i < 20; i += 1) { t.log.setSpeed(0.8 + i / 40); t.log.tempoChanged("slider"); t.jump(0.05); }
  t.log.setSpeed(0.9); t.log.tempoChanged("slider"); t.wait(89); t.log.setPlaying(false); t.jump(20); t.log.close();
  assert.equal(t.sent.length, 1); const s = t.last();
  assert.equal(s.activeSeconds, 180); assert.equal(s.metronomeSeconds, 90); assert.equal(s.tempoChanges, 2); assert.equal(s.seeks, 1);
  assert.deepEqual([s.startSpeed, s.endSpeed, s.maxSpeed], [1, 0.9, 1]); assert.deepEqual(s.modesUsed, ["track", "both"]);
  assert.equal(s.endedSecondsAgo, 20); assert.equal(s.startedSecondsAgo, 200); assert.equal(s.completed, false);
});
test("speeds only dragged through are not the fastest speed", () => {
  const t = setup(); t.log.setSpeed(0.7); t.log.setPlaying(true); t.wait(20); t.log.setSpeed(1.5); t.jump(0.4); t.log.setSpeed(0.8); t.wait(20); t.log.close();
  assert.deepEqual([t.last().startSpeed, t.last().maxSpeed, t.last().endSpeed], [0.7, 0.8, 0.8]);
});
test("hiding the page sends the totals, and going on updates the same session", () => {
  const t = setup(); t.log.setPlaying(true); t.wait(10); t.log.flush(); t.log.flush(); assert.equal(t.sent.length, 1, "nothing new, nothing sent");
  t.wait(10); t.log.close(); assert.deepEqual(t.sent.map((s) => [s.id, s.activeSeconds]), [["id-1", 10], ["id-1", 20]]);
});
test("with the screen off, totals keep being sent", () => {
  const t = setup({ hidden: () => true }); t.log.setPlaying(true); t.log.lastSentAt = 1_000_000; t.wait(180); assert.equal(t.sent.length, 3); t.log.close();
});
test("a pause of over 10 minutes ends the session; a shorter one does not", () => {
  const t = setup(); t.log.setPlaying(true); t.wait(10); t.log.setPlaying(false); t.jump(9 * 60); t.log.setPlaying(true); t.wait(10);
  t.log.setPlaying(false); assert.equal(t.sent.length, 0); t.jump(11 * 60); t.log.setPlaying(true); t.wait(5); t.log.close();
  assert.deepEqual(t.sent.map((s) => [s.id, s.activeSeconds]), [["id-1", 20], ["id-2", 5]]);
});
test("reaching the end completes it; playing again is a new session", () => {
  const t = setup(); t.log.setPlaying(true); t.wait(10); t.log.ended(); t.log.setPlaying(true); t.wait(5); t.log.close();
  assert.deepEqual(t.sent.map((s) => [s.id, s.completed]), [["id-1", true], ["id-2", false]]);
});
test("click only is metronome time and has no song speed", () => {
  const t = setup(); t.log.setClickOnly(true); t.log.setPlaying(true); t.wait(10); t.log.close();
  assert.deepEqual([t.last().metronomeSeconds, t.last().startSpeed, t.last().maxSpeed, t.last().modesUsed[0]], [10, null, null, "click"]);
});
test("a count-in on the very first play is noticed", () => {
  const t = setup(); t.log.countedIn(); t.log.setPlaying(true); t.wait(5); t.log.close(); assert.equal(t.last().countInUsed, true);
});
test("a laptop asleep overnight adds minutes at most, and a restored page starts afresh", () => {
  const t = setup(); t.log.setPlaying(true); t.wait(10); t.jump(8 * 3600); t.log.setPlaying(false); t.log.close(); assert.equal(t.last().activeSeconds, 130);
  const u = setup(); u.log.setPlaying(true); u.wait(5); u.log.close(); u.log.setPlaying(true); u.wait(5); u.log.close(); assert.equal(u.sent.length, 2);
});
test("opening a drop without playing sends nothing", () => {
  const t = setup(); t.log.seeked(); t.log.tempoChanged("tap"); t.log.close(); assert.equal(t.sent.length, 0);
});
test("a burst of changes is one event, and leaving does not lose it", () => {
  const runs = []; const settled = new Settled(); for (let i = 0; i < 9; i += 1) settled.run("speed", () => runs.push(i)); settled.run("seek", () => runs.push("s"));
  settled.flush(); settled.flush(); assert.deepEqual(runs, [8, "s"]);
});
test("the server only accepts sensible reports and keeps its own time", () => {
  const report = { id: "6f098a40-5cb8-4df7-8342-40d6ec36a156", startedSecondsAgo: 100, endedSecondsAgo: 10, activeSeconds: 5000, startSpeed: 1, endSpeed: 1, maxSpeed: 1, tempoChanges: 0, metronomeSeconds: 6000, modesUsed: ["both", "both"], countInUsed: false, seeks: 0, completed: false };
  const { startedAt, totals } = practiceTotals(practiceReportSchema.parse(report), 1_000_000);
  assert.equal(startedAt, new Date(900_000).toISOString()); assert.equal(totals.ended_at, new Date(990_000).toISOString());
  assert.equal(totals.active_seconds, 91); assert.equal(totals.metronome_seconds, 91); assert.deepEqual(totals.modes_used, ["both"]);
  for (const bad of [{ id: "x" }, { activeSeconds: 0 }, { activeSeconds: 1e9 }, { maxSpeed: 99 }, { modesUsed: ["x"] }, { seeks: -1 }]) assert.equal(practiceReportSchema.safeParse({ ...report, ...bad }).success, false);
  assert.deepEqual(["Mozilla/5.0 (iPhone; CPU) Mobile Safari/604", "Mozilla/5.0 (iPad; CPU)", "Linux; Android 14 Mobile", "Linux; Android 14", "Windows NT 10.0", null].map(deviceClass), ["phone", "tablet", "phone", "tablet", "desktop", "desktop"]);
});

const DAY = 86_400_000; const now = Date.UTC(2027, 1, 1); const iso = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
const row = (user, song, daysAgo, more = {}) => ({ user_id: user, content_id: song, started_at: iso(daysAgo), ended_at: new Date(now - daysAgo * DAY + 600_000).toISOString(), active_seconds: 600, start_speed: 1, end_speed: 1, max_speed: 1, metronome_seconds: 0, completed: false, browser: "Chrome on Windows", ...more });
test("the metrics match a small case worked out by hand", () => {
  const sessions = [
    row("a", "x", 40, { max_speed: 0.6 }), row("a", "x", 32, { max_speed: 0.7, start_speed: 0.7 }), row("a", "x", 3, { max_speed: 0.9, start_speed: 0.8, end_speed: 0.9, metronome_seconds: 300, completed: true }),
    row("b", "x", 2), row("b", "y", 2, { start_speed: null, end_speed: null, max_speed: null, metronome_seconds: 600, browser: "Safari on iPhone" }), row("b", "x", 1),
  ];
  const members = [{ id: "a", created_at: iso(40), last_login_at: iso(1) }, { id: "b", created_at: iso(200), last_login_at: iso(1) }, { id: "c", created_at: iso(20), last_login_at: iso(5) }, { id: "d", created_at: iso(300), last_login_at: iso(100) }];
  const failures = [{ user_id: "b", content_id: "y", created_at: iso(2), browser: "Safari on iPhone" }, { user_id: "c", content_id: "y", created_at: iso(5), browser: "Safari on iPhone" }];
  const downloads = [{ user_id: "a", content_id: "x", downloaded_at: iso(2) }, { user_id: "a", content_id: "x", downloaded_at: iso(20) }];
  const m = practiceMetrics({ sessions, members, failures, downloads }, 7, now);
  assert.equal(m.sessions, 4); assert.equal(m.activeMembers, 2); assert.equal(m.minutesPerMemberWeek, 20); assert.equal(m.sessionsPerMemberWeek, 2);
  assert.deepEqual(m.metronomeSessions, { value: 0.5, of: 4 }); assert.equal(m.metronomeTime.value, 900 / 2400); assert.deepEqual(m.slowStarts, { value: 1 / 3, of: 3 });
  assert.equal(m.progression.change.of, 1); assert.ok(Math.abs(m.progression.change.value - 0.3) < 1e-9);
  assert.deepEqual(m.week2, { value: 1, of: 1 }); assert.deepEqual(m.week4, { value: 0, of: 1 });
  assert.deepEqual(m.neverPlayed, { value: 1 / 3, of: 3 });
  assert.deepEqual([m.songs[0].contentId, m.songs[0].minutes, m.songs[0].downloads, m.songs[0].completed.value], ["x", 30, 1, 1 / 3]);
  assert.deepEqual(m.browsers.find((b) => b.browser.startsWith("Safari")), { browser: "Safari on iPhone", sessions: 1, failures: 2, per100: 200, noPractice: 1 });
  assert.equal(practiceMetrics({ sessions, members, failures, downloads }, 30, now).songs[0].downloads, 2);
});
test("with no data there are no numbers, not zeros", () => {
  const m = practiceMetrics({ sessions: [], members: [{ id: "a", created_at: iso(5), last_login_at: iso(1) }], failures: [], downloads: [] }, 7, now);
  for (const value of [m.minutesPerMemberWeek, m.metronomeSessions.value, m.progression.change.value, m.week2.value, m.neverPlayed.value]) assert.equal(value, null);
});
test("members only, own rows only, and nothing in the audio code", () => {
  const read = (path) => fs.readFileSync(path, "utf8"); const route = read("src/app/api/content/[id]/practice/route.ts");
  assert.ok(route.indexOf("getMemberSession()") < route.indexOf(".update(")); assert.match(route, /\.eq\("user_id", session\.userId\)/);
  for (const file of fs.readdirSync("src/lib/metronome")) assert.doesNotMatch(read(`src/lib/metronome/${file}`), /practice-log|analytics/, file);
  assert.doesNotMatch(read("src/components/content/content-audio-player.tsx"), /practice_speed_\$/);
  assert.match(read("supabase/migrations/20261226120000_practice_sessions.sql"), /ENABLE ROW LEVEL SECURITY/);
});
test("a moment of the track while the click loads is not a mode that was used", () => {
  const t = setup(); t.log.setPlaying(true); t.jump(1); t.log.setMetronomeOn(true); t.wait(20); t.log.close(); assert.deepEqual(t.last().modesUsed, ["both"]);
  const u = setup(); u.log.setPlaying(true); u.jump(2); u.log.close(); assert.deepEqual(u.last().modesUsed, ["track"]);
});
test("the check-in comes after 2 minutes, across repeats, and not again until there is more practice", () => {
  const t = setup(); t.log.setPlaying(true); t.wait(70); t.log.ended(); assert.equal(t.log.checkIn(), null);
  t.log.setPlaying(true); t.wait(60); t.log.ended(); t.jump(30); const asked = t.log.checkIn();
  assert.deepEqual([asked.id, asked.activeSeconds, asked.endedSecondsAgo], ["id-2", 60, 30]);
  t.log.checkedIn(); assert.equal(t.log.checkIn(), null);
  t.log.setPlaying(true); t.wait(60); t.log.setPlaying(false); assert.equal(t.log.checkIn(), null);
  t.log.setPlaying(true); t.wait(60); t.log.setPlaying(false); assert.equal(t.log.checkIn().id, "id-3");
});
test("takes are counted, answers are checked, and later totals never clear an answer", () => {
  const t = setup(); t.log.setPlaying(true); t.log.takeStarted(); t.wait(10); t.log.takeStarted(); t.log.close(); assert.equal(t.last().takes, 2);
  const report = { ...t.last(), id: "6f098a40-5cb8-4df7-8342-40d6ec36a156" }; const parse = (more) => practiceTotals(practiceReportSchema.parse({ ...report, ...more }), 1_000_000).totals;
  const plain = parse({}); assert.deepEqual([plain.recorded, plain.takes, "feel" in plain, "note" in plain], [true, 2, false, false]);
  const answered = parse({ feel: 1, note: " tired " }); assert.deepEqual([answered.feel, answered.note], [1, "tired"]);
  const { takes, ...older } = report; assert.equal(takes, 2); assert.equal(practiceReportSchema.parse(older).takes, 0);
  for (const bad of [{ feel: 4 }, { feel: 0 }, { note: "x".repeat(281) }, { takes: -1 }]) assert.equal(practiceReportSchema.safeParse({ ...report, ...bad }).success, false);
});
test("nothing that handles a recording can reach the network", () => {
  const files = [...fs.readdirSync("src/lib/recording").map((name) => `src/lib/recording/${name}`), "src/components/content/take-panel.tsx"];
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /fetch\(|sendBeacon|XMLHttpRequest|WebSocket|RTCPeer|supabase/i, file);
});
console.log(`PRACTICE_LOG_PASS (${passed})`);
