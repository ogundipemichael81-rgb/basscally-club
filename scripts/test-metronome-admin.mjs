import assert from "node:assert/strict";
import fs from "node:fs";
import { correctionBpm, metronomeStatus } from "../src/lib/metronome/metronome-record.ts";

const beats = Array.from({ length: 12 }, (_, i) => i / 2);
assert.equal(metronomeStatus(null).state, "waiting");
assert.deepEqual(metronomeStatus({ beats, medianBpm: 120 }), { state: "on", bpm: 120, requestedBpm: null, pending: false, requestFailed: false });
assert.equal(metronomeStatus({ beats: [] }).state, "none");
assert.equal(metronomeStatus({ beats, medianBpm: 60, requestedBpm: 120 }).pending, true);
assert.equal(metronomeStatus({ beats, medianBpm: 120, requestedBpm: 120, answeredBpm: 120 }).pending, false);
assert.equal(metronomeStatus({ beats, requestedBpm: null, answeredBpm: 120 }).pending, true, "going back to automatic is work too");

assert.equal(correctionBpm(97.26), 97.3);
for (const bad of [null, undefined, "120", 39, 221, NaN, Infinity]) assert.equal(correctionBpm(bad), null);

const read = (path) => fs.readFileSync(path, "utf8");
const route = read("src/app/api/admin/content/[id]/metronome/route.ts");
assert.ok(route.indexOf("requireAdminApi()") < route.indexOf("request.json()"), "admins only, checked first");
assert.match(route, /logAdminAudit/);
const starter = read("src/lib/admin/content/metronome.ts");
assert.match(starter, /import "server-only"/);
assert.doesNotMatch(starter, /console\.\w+\([^)]*token/i, "the token is never logged");
for (const path of ["src/app/api/admin/content/route.ts", "src/app/api/admin/content/[id]/route.ts"]) {
  assert.match(read(path), /after\(startMetronomeBuilder\)/, "runs after the reply, so saving never waits for GitHub");
}
console.log("METRONOME_ADMIN_PASS");
