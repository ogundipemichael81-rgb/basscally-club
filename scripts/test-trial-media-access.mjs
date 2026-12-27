import assert from "node:assert/strict";
import fs from "node:fs";

// Free access: any signed-in member can play and download, whatever their old trial says.
// Signed-out visitors get the free sample only.
const session = fs.readFileSync("src/lib/subscriptions/member-session.ts", "utf8");
const preview = fs.readFileSync("src/lib/content/preview-access.ts", "utf8");
const download = fs.readFileSync("src/lib/downloads/guarded-download.ts", "utf8");

assert.match(session, /if \(!member\) return null;/);
assert.match(session, /hasAccess: true/);
assert.doesNotMatch(session, /trial_ends_at|subscriptionGrantsAccess/);
assert.match(preview, /const hasFullAccess = Boolean\(session\?\.hasAccess\)/);
assert.match(preview, /if \(!hasFullAccess && !content\.is_free_preview\)/);
assert.match(download, /if \(!session\) \{\s*return \{ ok: false, status: 401/);
assert.match(download, /if \(!session\.hasAccess\)/);

// The checks must come before any audio link is made.
assert.ok(preview.indexOf("!hasFullAccess &&") < preview.indexOf("createSignedUrl("));
assert.ok(download.indexOf("if (!session)") < download.indexOf("createSignedUrl("));

console.log("TRIAL_MEDIA_ACCESS_REGRESSION_PASS");
