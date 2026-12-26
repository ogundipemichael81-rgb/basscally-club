import assert from "node:assert/strict";
import fs from "node:fs";
import { downloadWithProgress } from "../src/lib/audio/download.ts";
import { leadingPaddingSeconds } from "../src/lib/audio/leading-padding.ts";
import { METRONOME_MAX_SECONDS, PracticePlayer } from "../src/lib/metronome/practice-player.ts";
import { choosePlaybackPath } from "../src/lib/storage/playback-copy.ts";

const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log("ok -", name); };

function setup({ load = async () => {}, play = async () => {} } = {}) {
  const log = []; const states = []; const metro = []; const reports = []; let ended = 0; let engineEvents;
  const audio = { currentTime: 0, ended: false };
  let sessionEvents;
  const session = {
    audio, currentUrl: "link", playing: false,
    async play() { log.push("element play"); this.playing = true; sessionEvents.onState("loading"); if (!this.slow) sessionEvents.onState("playing"); },
    pause() { log.push("element pause"); this.playing = false; sessionEvents.onState("paused"); },
    seek(s) { audio.currentTime = s; audio.ended = false; }, setSpeed(s) { log.push(`element speed ${s}`); }, dispose() { log.push("element dispose"); },
  };
  const engine = {
    ready: false, playing: false, position: 0, clicks: true,
    unlock() { log.push("unlock"); },
    async load(fetchTrack) { await fetchTrack(); await load(); this.ready = true; },
    async play(position, rate) { log.push(`engine play ${position} @${rate}`); await play(); this.playing = true; this.position = position; },
    pause() { this.playing = false; return this.position; }, seek(s) { this.position = s; }, setRate(r) { log.push(`engine rate ${r}`); },
    setClicks(on) { this.clicks = on; }, dispose() { log.push("engine dispose"); },
  };
  const player = new PracticePlayer({
    createSession: (events) => { sessionEvents = events; return session; },
    createEngine: (_beats, events) => { engineEvents = events; return engine; },
    fetchTrack: async (url) => { log.push(`fetch ${url}`); return new ArrayBuffer(0); },
    onState: (s, m) => states.push(m ? `${s}:${m}` : s), onMetronome: (s, m) => metro.push(m ? `${s}:${m}` : s),
    onTime: () => {}, onEnded: () => { ended += 1; }, onReport: (r) => reports.push(r),
  });
  player.setBeats([1, 2, 3]);
  return { player, session, engine, audio, log, states, metro, reports, sessionEvents, engineEvents, ended: () => ended };
}

await test("without the metronome only the browser's own player is used", async () => {
  const t = setup(); t.player.play(); t.player.setSpeed(0.75); t.player.pause();
  assert.deepEqual(t.log, ["element play", "element speed 0.75", "element pause"]);
});
await test("switching on mid-song moves to the engine at the same place and speed", async () => {
  const t = setup(); t.player.setSpeed(0.75); t.player.play(); t.audio.currentTime = 12;
  await t.player.setMetronome(true);
  assert.deepEqual(t.metro, ["loading", "on"]); assert.ok(t.log.includes("engine play 12 @0.75"));
  assert.equal(t.session.playing, false, "never both at once"); assert.equal(t.states.at(-1), "playing"); t.player.dispose();
});
await test("sound is unlocked inside the tap, before anything loads", async () => {
  const t = setup(); void t.player.setMetronome(true); assert.equal(t.log[0], "unlock"); await settle();
  t.log.length = 0; t.player.play(); assert.equal(t.log[0], "unlock"); await settle(); t.player.dispose();
});
await test("the track keeps playing while the metronome loads; switching off meanwhile cancels it", async () => {
  let finish; const t = setup({ load: () => new Promise((r) => { finish = r; }) });
  t.player.play(); const loading = t.player.setMetronome(true); await settle();
  assert.equal(t.session.playing, true); await t.player.setMetronome(false); finish(); await loading;
  assert.equal(t.metro.at(-1), "off"); assert.equal(t.session.playing, true); assert.ok(!t.log.some((l) => l.startsWith("engine play")));
});
await test("metronome that cannot load leaves the track playing, says so and reports it", async () => {
  const t = setup({ load: async () => { throw Object.assign(new Error("x"), { name: "EncodingError" }); } });
  t.player.play(); await t.player.setMetronome(true);
  assert.equal(t.session.playing, true); assert.match(t.metro.at(-1), /^off:The metronome could not start/); assert.equal(t.reports[0].code, "metronome_EncodingError");
});
await test("engine that cannot start falls back to the normal player at the same place", async () => {
  const t = setup({ play: async () => { throw new Error("blocked"); } });
  t.player.play(); t.audio.currentTime = 9; await t.player.setMetronome(true);
  assert.equal(t.session.playing, true); assert.equal(t.audio.currentTime, 9); assert.match(t.metro.at(-1), /^off:/); assert.equal(t.states.at(-1), "playing");
});
await test("pause keeps the place, and the next play resumes from it either way", async () => {
  const t = setup(); t.player.play(); await t.player.setMetronome(true); t.engine.position = 21; t.player.pause();
  assert.equal(t.audio.currentTime, 21); assert.equal(t.states.at(-1), "paused");
  t.player.play(); await settle(); assert.ok(t.log.includes("engine play 21 @1")); t.engine.position = 25; t.player.pause();
  await t.player.setMetronome(false); t.log.length = 0; t.player.play(); assert.ok(t.log.includes("element play")); assert.equal(t.audio.currentTime, 25);
});
await test("pausing during the switch keeps the place and stays paused", async () => {
  let go; const t = setup({ play: () => new Promise((r) => { go = r; }) });
  t.player.play(); t.audio.currentTime = 14; const switching = t.player.setMetronome(true); await settle();
  t.player.pause(); go(); await switching; await settle();
  assert.equal(t.audio.currentTime, 14); assert.equal(t.states.at(-1), "paused"); assert.equal(t.engine.playing, false);
});
await test("switched on while the track is still starting, clicks join once it plays", async () => {
  const t = setup(); t.session.slow = true; t.player.play(); await t.player.setMetronome(true);
  assert.ok(!t.log.some((l) => l.startsWith("engine play"))); t.sessionEvents.onState("playing"); await settle();
  assert.ok(t.log.some((l) => l.startsWith("engine play"))); t.player.dispose();
});
await test("switching off mid-song silences the clicks without touching the track", async () => {
  const t = setup(); t.player.play(); await t.player.setMetronome(true); t.log.length = 0; await t.player.setMetronome(false);
  assert.equal(t.engine.clicks, false); assert.equal(t.engine.playing, true); assert.deepEqual(t.log, []);
  await t.player.setMetronome(true); assert.equal(t.engine.clicks, true); assert.equal(t.metro.at(-1), "on"); t.player.dispose();
});
await test("speed and position changes reach the engine", async () => {
  const t = setup(); t.player.play(); await t.player.setMetronome(true); t.player.setSpeed(1.25); t.player.seek(5);
  assert.ok(t.log.includes("engine rate 1.25")); assert.equal(t.player.position, 5); t.player.dispose();
});
await test("the end resets to the start; a phone call pauses", async () => {
  const t = setup(); t.player.play(); await t.player.setMetronome(true); t.engineEvents.onEnded();
  assert.equal(t.ended(), 1); assert.equal(t.audio.currentTime, 0); assert.equal(t.states.at(-1), "idle");
  t.player.play(); await settle(); t.engine.position = 7; t.engineEvents.onInterrupted(); assert.equal(t.states.at(-1), "paused"); assert.equal(t.audio.currentTime, 7);
});
await test("the served audio library matches the installed package", () => {
  const { version } = JSON.parse(fs.readFileSync("node_modules/signalsmith-stretch/package.json", "utf8"));
  const text = (path) => fs.readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  assert.equal(text(`public/audio-engine/signalsmith-stretch-${version}.js`), text("node_modules/signalsmith-stretch/SignalsmithStretch.mjs"));
  assert.ok(fs.readFileSync("src/lib/metronome/practice-engine.ts", "utf8").includes(`signalsmith-stretch-${version}.js`));
});
const body = (chunks, { hang = false } = {}) => (signal) => new ReadableStream({
  start(c) { for (const chunk of chunks) c.enqueue(new Uint8Array(chunk)); if (!hang) c.close(); else signal.addEventListener("abort", () => c.error(new Error("aborted"))); },
});
const withFetch = async (make, status, fn) => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, { signal }) => new Response(make(signal), { status, headers: { "content-length": "4" } });
  try { await fn(); } finally { globalThis.fetch = original; }
};
await test("the track download is complete, in order and reports progress", () => withFetch(body([[1, 2], [3], [4]]), 200, async () => {
  const seen = []; const file = await downloadWithProgress("x", (p) => seen.push(p));
  assert.deepEqual([...new Uint8Array(file)], [1, 2, 3, 4]); assert.deepEqual(seen, [50, 75, 100]);
}));
await test("a refused or stalled download fails instead of loading for ever", async () => {
  await withFetch(body([[1]]), 403, () => assert.rejects(downloadWithProgress("x", () => {}), /403/));
  await withFetch(body([[1, 2]], { hang: true }), 200, () => assert.rejects(downloadWithProgress("x", () => {}, 50)));
});
await test("a very long track is refused before anything downloads, and keeps playing", async () => {
  const t = setup(); t.player.setBeats([1, 2, 3], METRONOME_MAX_SECONDS + 1); t.player.play(); t.log.length = 0;
  await t.player.setMetronome(true); assert.deepEqual(t.log, []); assert.match(t.metro.at(-1), /^off:.*10 minutes/); assert.equal(t.session.playing, true);
});
await test("the compact copy plays only when it belongs to the current upload", () => {
  const path = "drops/x/audio.wav"; const upload = { name: "audio.wav", metadata: { eTag: '"new"' } };
  assert.equal(choosePlaybackPath(path, [upload, { name: "playback-new.mp3" }]), "drops/x/playback-new.mp3");
  assert.equal(choosePlaybackPath(path, [upload, { name: "playback-old.mp3" }]), path, "replaced upload");
  assert.equal(choosePlaybackPath(path, [upload]), path); assert.equal(choosePlaybackPath(path, []), path, "folder unreadable");
});
await test("encoder silence is removed only when the browser left it in", () => {
  assert.equal(leadingPaddingSeconds(20, 20), 0); assert.equal(leadingPaddingSeconds(20.001, 20), 0); assert.equal(leadingPaddingSeconds(20.05, undefined), 0);
  assert.ok(Math.abs(leadingPaddingSeconds(20.05, 20) - 0.02506) < 0.0001);
});
console.log(`PRACTICE_PLAYER_PASS (${passed})`);
process.exit(0);
