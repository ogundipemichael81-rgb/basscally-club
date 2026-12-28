// Regression checks for the December 2026 security test. Each one failed before its fix.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("sign-in never sends people to another site", async () => {
  const { safeNextPath, safeMemberNextPath } = await import("../src/lib/security/safe-next.ts");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/\\/evil.example", "/\t/evil.example", "/\n/evil.example", "/..//evil.example", "/.//evil.example", "javascript:alert(1)", "", null, undefined]) {
    assert.equal(safeNextPath(bad), null, JSON.stringify(bad));
  }
  assert.equal(safeNextPath("/c/abc?speed=0.8&mode=both#take"), "/c/abc?speed=0.8&mode=both#take");
  assert.equal(safeMemberNextPath("/x/../admin/content"), null);
  assert.equal(safeMemberNextPath("/dashboard?filter=all"), "/dashboard?filter=all");
  assert.match(read("src/app/(auth)/auth/continue/route.ts"), /safeMemberNextPath\(/);
  assert.match(read("src/middleware.ts"), /safeMemberNextPath\(/);
  assert.match(read("src/components/auth/login-form.tsx"), /safeNextPath\(params/);
});

test("one address cannot create accounts without limit", () => {
  const route = read("src/app/api/join/create-account/route.ts");
  const limit = route.indexOf('withinAddressLimit(request, "sign_up_attempt"');
  assert.ok(limit > 0 && limit < route.indexOf("createUser("));
  assert.match(route, /SIGN_UPS_PER_HOUR = 200;/);
});

test("scrambled addresses are deleted after 24 hours, as the privacy page says", () => {
  const job = read("supabase/migrations/20261228010000_delete_address_hashes.sql");
  assert.match(job, /DELETE FROM public\.audit_events WHERE entity_type = 'address' AND action IN \('sign_up_attempt', 'waitlist_attempt'\) AND created_at < now\(\) - interval '24 hours'/);
  assert.match(read("src/lib/security/address-limit.ts"), /entity_type: "address"/);
  assert.match(read("src/content/legal.ts"), /scrambled version of your IP address[^"]*deleted after 24 hours/);
});

test("the waitlist refuses oversized and odd entries, is limited, and keeps existing entries", async () => {
  const { waitlistEntrySchema } = await import("../src/lib/security/waitlist-entry.ts");
  const ok = (value) => waitlistEntrySchema.safeParse(value).success;
  for (const bad of [null, { email: 5 }, { email: { a: 1 } }, { email: "a@b.co", note: 7 }, { email: "a@b.co", note: "x".repeat(1001) }, { email: `${"x".repeat(400)}@b.co` }, { email: "<script>@x.y" }]) assert.equal(ok(bad), false);
  assert.deepEqual(waitlistEntrySchema.parse({ email: " A@B.co ", note: "hi" }), { email: "a@b.co", experienceLevel: null, styleInterest: null, note: "hi" });
  const route = read("src/app/api/waitlist/route.ts");
  const limit = route.indexOf('withinAddressLimit(request, "waitlist_attempt"');
  assert.ok(limit > 0 && limit < route.indexOf(".upsert("));
  assert.match(route, /ignoreDuplicates: true/);
});

test("Next.js is past its published critical holes, and only our own storage feeds the image service", () => {
  const [major, minor] = JSON.parse(read("package-lock.json")).packages["node_modules/next"].version.split(".").map(Number);
  assert.ok(major > 16 || (major === 16 && minor >= 5), `next ${major}.${minor}`);
  assert.doesNotMatch(read("next.config.ts"), /hostname: "\*\*/);
});

test("the two member-changing database functions stay closed", () => {
  const sql = read("supabase/migrations/20261227233145_close_public_function_access.sql");
  for (const name of ["complete_checkout_intent", "backfill_existing_launch_trials"]) {
    assert.match(sql, new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
  }
});
