import fs from "node:fs";
import path from "node:path";
import {
  firstBeatIndexAtOrAfter,
  loadBeatMap,
  parseBeatMap,
} from "../src/lib/metronome/beat-schedule.ts";
import { clockTimeOf, positionAt } from "../src/lib/metronome/timeline.ts";

let passed = 0;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
  passed += 1;
};
const close = (a, b) => Math.abs(a - b) < 1e-9;

const beats = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5];

assert(firstBeatIndexAtOrAfter(beats, 0) === 0, "index before first beat");
assert(firstBeatIndexAtOrAfter(beats, 1.0) === 1, "exact beat is included");
assert(firstBeatIndexAtOrAfter(beats, 9) === beats.length, "past the end");

// Music and clicks share one line, so position and clock time must be exact opposites at every speed.
for (const rate of [0.5, 0.75, 0.9, 1, 1.25, 1.5]) {
  const line = { startsAt: 10, position: 2, rate };
  assert(positionAt(line, 9.9) === 2, `${rate}x holds its place until the change lands`);
  assert(close(clockTimeOf(line, 3), 10 + 1 / rate), `${rate}x places a beat on the clock`);
  for (const beat of beats.filter((time) => time >= 2)) assert(close(positionAt(line, clockTimeOf(line, beat)), beat), `${rate}x round trip`);
}

const good = { version: "v", contentId: "abc", durationSeconds: 5, medianBpm: 120, beats };
assert(parseBeatMap(good, "abc")?.beats.length === beats.length, "valid map accepted");
assert(parseBeatMap(good, "other") === null, "map for another drop rejected");
assert(parseBeatMap({ ...good, beats: [1, 0.5, 2, 3, 4, 5, 6, 7] }, "abc") === null, "unordered map rejected");
assert(parseBeatMap({ ...good, beats: [0.5, 1] }, "abc") === null, "too-short map rejected");
assert(parseBeatMap({ ...good, beats: [...beats.slice(0, 8), Number.NaN] }, "abc") === null, "non-finite rejected");
assert(parseBeatMap(null, "abc") === null, "missing map rejected");

// Map loading: storage record is final (even "no metronome"); static map only when storage has none.
const SUPA = "https://example.supabase.co";
const storageUrl = `${SUPA}/storage/v1/object/public/beat-maps/abc.json`;
const fakeFetch = (routes) => async (url) => {
  const route = routes[url];
  if (route === "throw") throw new Error("offline");
  return route ? { ok: true, status: 200, json: async () => route } : { ok: false, status: 400, json: async () => ({}) };
};
const staticMap = { ...good, version: "static" };
const storedMap = { ...good, version: "stored" };
assert((await loadBeatMap("abc", SUPA, fakeFetch({ [storageUrl]: storedMap, "/beat-maps/abc.json": staticMap })))?.version === "stored", "storage map preferred");
assert((await loadBeatMap("abc", SUPA, fakeFetch({ "/beat-maps/abc.json": staticMap })))?.version === "static", "falls back to shipped map when storage has none");
assert((await loadBeatMap("abc", SUPA, fakeFetch({ [storageUrl]: "throw", "/beat-maps/abc.json": staticMap })))?.version === "static", "falls back when storage unreachable");
assert((await loadBeatMap("abc", SUPA, fakeFetch({ [storageUrl]: { contentId: "abc", status: "unverified", beats: [] }, "/beat-maps/abc.json": staticMap }))) === null, "unverified storage record means no metronome, no fallback");
assert((await loadBeatMap("abc", undefined, fakeFetch({ "/beat-maps/abc.json": staticMap })))?.version === "static", "works without Supabase URL");
assert((await loadBeatMap("abc", SUPA, fakeFetch({}))) === null, "no map anywhere means no metronome");

// Every shipped beat map must parse for the drop it is named after.
const dir = path.join(process.cwd(), "public", "beat-maps");
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
for (const file of files) {
  const id = file.replace(/\.json$/, "");
  const map = parseBeatMap(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")), id);
  assert(map !== null, `shipped beat map ${file} is valid`);
  assert(map.medianBpm >= 40 && map.medianBpm <= 220, `shipped beat map ${file} has a plausible tempo`);
}

console.log(`metronome schedule: ${passed} checks passed (${files.length} shipped beat maps)`);
