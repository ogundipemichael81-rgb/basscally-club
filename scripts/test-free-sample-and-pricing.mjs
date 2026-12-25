import assert from "node:assert/strict";
import fs from "node:fs";
const read = (path) => fs.readFileSync(path, "utf8");

const middleware = read("src/middleware.ts");
const preview = read("src/lib/content/preview-access.ts");
assert.match(middleware, /isAuthedApiPath\(pathname\) && !isSamplePlaybackRequest\(request\)/, "visitors reach the playback route");
const pattern = new RegExp(middleware.match(/&& \/(.+)\/\.test\(request\.nextUrl\.pathname\)/)[1]);
assert.ok(pattern.test("/api/content/abc/preview"));
for (const path of ["/api/content/abc/download", "/api/content/abc/playback-error", "/api/content/abc/preview/x", "/api/admin/content"]) {
  assert.ok(!pattern.test(path), `${path} must stay signed-in only`);
}
assert.match(preview, /if \(!hasFullAccess && !content\.is_free_preview\) \{\s*return \{ ok: false, status: 401/, "other drops stay refused");
assert.ok(preview.indexOf("!content.is_free_preview") < preview.indexOf("createSignedUrl"), "refusal comes before any audio link");

// Pages and components a visitor or member can reach must not show a price.
for (const path of [
  "src/components/marketing/landing-sections.tsx", "src/components/marketing/landing-hero.tsx",
  "src/components/marketing/founding-member-offer.tsx", "src/components/marketing/faq-accordion.tsx",
  "src/components/marketing/mobile-cta-bar.tsx", "src/components/marketing/free-sample-section.tsx",
  "src/components/dashboard/dashboard-empty-state.tsx", "src/components/paywall/paywall-view.tsx",
  "src/app/(marketing)/waitlist/page.tsx", "src/app/(marketing)/join/page.tsx", "src/app/(auth)/auth/signup/page.tsx",
]) assert.doesNotMatch(read(path), /\$\d|founding (member )?price|paid (membership|period)/i, `${path} shows pricing`);
console.log("FREE_SAMPLE_AND_PRICING_PASS");
