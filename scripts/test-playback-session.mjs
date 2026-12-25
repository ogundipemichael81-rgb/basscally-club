import assert from "node:assert/strict";
import { mock } from "node:test";
import { AudioLinkError, DropAudioSession, SLOW_START_MS } from "../src/lib/audio/drop-audio-session.ts";
import { describeBrowser } from "../src/lib/playback/playback-report.ts";

const named = (name) => Object.assign(new Error(name), { name });
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

/** Behaves like a media element where it matters: a failed source stays dead until src changes. */
class FakeAudio extends EventTarget {
  paused = true; ended = false; error = null; duration = NaN; currentTime = 0;
  playbackRate = 1; defaultPlaybackRate = 1; corsWhenLoaded = null; loads = 0; log = [];
  plays = []; // scripted results: undefined = works, Error = rejects, "hang" = never settles
  set src(value) {
    this._src = value; this.log.push("src"); this.error = null; this.dead = false; this.ended = false;
    this.paused = true; this.currentTime = 0; this.playbackRate = this.defaultPlaybackRate;
    this.corsWhenLoaded = this.crossOrigin;
  }
  get src() { return this._src; }
  load() { this.loads += 1; this.log.push("load"); }
  meta() { this.duration = 60; this.dispatchEvent(new Event("loadedmetadata")); }
  play() {
    this.log.push("play");
    const step = this.plays.shift();
    if (step === "hang") return new Promise(() => {});
    if (this.dead || step instanceof Error) {
      if (step?.name !== "NotAllowedError") { this.dead = true; this.error = { code: 4 }; this.dispatchEvent(new Event("error")); }
      return Promise.reject(step ?? named("NotSupportedError"));
    }
    this.paused = false; this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event("pause")); } }
  breakNow() { this.dead = true; this.error = { code: 2 }; this.dispatchEvent(new Event("error")); }
}

function setup(links = []) {
  const audio = new FakeAudio(); const states = []; const reports = []; let fetches = 0; const clock = { t: 0 };
  const session = new DropAudioSession({
    createAudio: () => audio, now: () => clock.t,
    fetchLink: async () => { fetches += 1; const next = links.shift(); if (next instanceof Error) throw next; if (next) return next; return { url: `u${fetches}`, expiresInSeconds: 3600 }; },
    onState: (s, m) => states.push(m ? `${s}:${m}` : s), onReport: (r) => reports.push(r),
  });
  return { audio, session, states, reports, clock, fetches: () => fetches };
}
let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log("ok -", name); };

await test("link is ready before the tap, so play() runs directly inside it", async () => {
  const t = setup(); await t.session.prepare(); t.audio.log.length = 0;
  const p = t.session.play();
  assert.deepEqual(t.audio.log, ["play"], "play() must be called synchronously");
  await p; assert.deepEqual(t.states, ["loading", "playing"]); assert.equal(t.fetches(), 1); assert.equal(t.reports.length, 0);
});
await test("cross-origin mode is set before the source, so the metronome never silences the track", async () => {
  const t = setup(); await t.session.prepare(); assert.equal(t.audio.corsWhenLoaded, "anonymous");
});
await test("tap before the link arrives unlocks the element first and shares one request", async () => {
  const t = setup(); const prep = t.session.prepare(); const p = t.session.play();
  assert.equal(t.audio.log[0], "load"); await prep; await p;
  assert.equal(t.fetches(), 1); assert.equal(t.states.at(-1), "playing");
});
await test("one failed load recovers on its own with a new link", async () => {
  const t = setup(); await t.session.prepare(); t.audio.plays = [named("NotSupportedError")];
  await t.session.play();
  assert.equal(t.states.at(-1), "playing"); assert.equal(t.fetches(), 2);
  assert.deepEqual(t.reports.map((r) => [r.stage, r.code, r.recovered]), [["start", "media_error_4", true]]);
});
await test("after a full failure the next tap works without refreshing the page", async () => {
  const t = setup(); await t.session.prepare(); t.audio.plays = [named("NotSupportedError"), named("NotSupportedError")];
  await t.session.play(); assert.match(t.states.at(-1), /^error:This drop could not play/); assert.equal(t.reports.at(-1).recovered, false);
  await t.session.play(); assert.equal(t.states.at(-1), "playing");
});
await test("browser refusing sound asks for one more press, which works", async () => {
  const t = setup(); await t.session.prepare(); t.audio.plays = [named("NotAllowedError")];
  await t.session.play(); assert.match(t.states.at(-1), /^paused:Ready/); assert.equal(t.reports[0].code, "blocked_by_browser");
  await t.session.play(); assert.equal(t.states.at(-1), "playing"); assert.equal(t.fetches(), 1);
});
await test("a page left open over an hour gets a new link, same position and speed", async () => {
  const t = setup(); await t.session.prepare(); t.session.setSpeed(0.75); await t.session.play();
  t.audio.currentTime = 31; t.session.pause(); t.clock.t = 3_600_000;
  await t.session.play(); assert.equal(t.fetches(), 2); t.audio.meta();
  assert.equal(t.audio.currentTime, 31); assert.equal(t.audio.playbackRate, 0.75);
});
await test("breaking midway resumes at the same place", async () => {
  const t = setup(); await t.session.prepare(); await t.session.play(); t.audio.currentTime = 42;
  t.audio.breakNow(); await settle(); t.audio.meta();
  assert.equal(t.audio.currentTime, 42); assert.equal(t.states.at(-1), "playing");
  assert.deepEqual(t.reports[0], { stage: "playing", code: "media_error_2", recovered: true, positionSeconds: 42 });
});
await test("giving up midway stops any sound and keeps the position for the next press", async () => {
  const t = setup([{ url: "u", expiresInSeconds: 3600 }, new AudioLinkError("busy", 502), new AudioLinkError("busy", 502)]);
  await t.session.prepare(); await t.session.play(); t.audio.currentTime = 20; t.audio.breakNow(); await settle();
  assert.equal(t.states.at(-1), "error:busy"); assert.equal(t.audio.paused, true);
  await t.session.play(); t.audio.meta(); assert.equal(t.audio.currentTime, 20); assert.equal(t.states.at(-1), "playing");
});
await test("breaking again at the same place stops instead of looping", async () => {
  const t = setup(); await t.session.prepare(); await t.session.play(); t.audio.currentTime = 42;
  t.audio.breakNow(); await settle(); t.audio.meta(); t.audio.breakNow(); await settle();
  assert.match(t.states.at(-1), /^error/); assert.equal(t.fetches(), 2);
});
await test("refusals: signed out is not retried, a server hiccup is", async () => {
  const a = setup([new AudioLinkError("Sign in required.", 401)]); await a.session.play();
  assert.match(a.states.at(-1), /Sign in required/); assert.equal(a.fetches(), 1);
  const b = setup([new AudioLinkError("busy", 502)]); await b.session.play();
  assert.equal(b.states.at(-1), "playing"); assert.equal(b.reports[0].code, "link_502");
  const c = setup([named("TimeoutError")]); await c.session.play(); assert.equal(c.states.at(-1), "playing");
});
await test("pausing while loading wins over the late start", async () => {
  const t = setup(); const p = t.session.play(); t.session.pause(); await p;
  assert.equal(t.states.at(-1), "paused"); assert.equal(t.audio.paused, true);
});
await test("a stuck start offers Try again, and that uses a new link", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const t = setup(); await t.session.prepare(); t.audio.plays = ["hang"]; void t.session.play();
  mock.timers.tick(SLOW_START_MS); assert.match(t.states.at(-1), /^loading:This is taking longer/);
  await t.session.play(); assert.equal(t.states.at(-1), "playing"); assert.equal(t.fetches(), 2); mock.timers.reset();
});
await test("Try again does not wait for a hung link request, and its late answer is ignored", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let release; const answers = [new Promise((r) => { release = r; }), Promise.resolve({ url: "new", expiresInSeconds: 3600 })];
  const audio = new FakeAudio(); const states = [];
  const session = new DropAudioSession({ createAudio: () => audio, fetchLink: () => answers.shift(), onState: (s) => states.push(s) });
  const first = session.play(); mock.timers.tick(SLOW_START_MS); await session.play();
  assert.equal(states.at(-1), "playing"); release({ url: "old", expiresInSeconds: 3600 }); await first; await settle();
  assert.equal(audio.src, "new"); assert.equal(states.at(-1), "playing"); mock.timers.reset();
});
await test("a call or unplugged headphones shows Play, not a stuck Pause; lock-screen resume follows", async () => {
  const t = setup(); await t.session.prepare(); await t.session.play(); t.audio.pause();
  assert.equal(t.states.at(-1), "paused"); await t.audio.play(); assert.equal(t.states.at(-1), "playing");
});
await test("leaving the page stops sound and ignores late answers", async () => {
  const t = setup(); const p = t.session.play(); t.session.dispose(); await p;
  assert.equal(t.audio.paused, true); assert.equal(t.audio.src, undefined);
});
await test("browser names are coarse", () => {
  const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(describeBrowser(`${ios} Version/27.3 Mobile/15E148 Safari/604.1`), "Safari on iPhone");
  assert.equal(describeBrowser(`${ios} CriOS/140.0 Mobile/15E148 Safari/604.1`), "Chrome on iPhone");
  assert.equal(describeBrowser(null), "Other browser on other device");
});
console.log(`PLAYBACK_SESSION_PASS (${passed})`);
