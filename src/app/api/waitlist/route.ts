import { NextResponse } from "next/server";
import { withinAddressLimit } from "@/lib/security/address-limit";
import { WAITLIST_MAX_BYTES, waitlistEntrySchema } from "@/lib/security/waitlist-entry";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  hasSupabaseServiceRole,
  isSupabaseClientConfigured,
} from "@/lib/env";

export const runtime = "nodejs";

/** Generous, because phone networks and schools put many people behind one address. */
const ENTRIES_PER_HOUR = 20;

export async function POST(request: Request) {
  if (!isSupabaseClientConfigured() || !hasSupabaseServiceRole()) {
    return NextResponse.json(
      { error: "Waitlist is not configured yet. Try again soon." },
      { status: 503 },
    );
  }

  const raw = await request.text();
  if (raw.length > WAITLIST_MAX_BYTES) return NextResponse.json({ error: "That is too long." }, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Refused below.
  }
  const entry = waitlistEntrySchema.safeParse(body);
  if (!entry.success) {
    const onEmail = entry.error.issues.some((issue) => issue.path[0] === "email" || issue.path.length === 0);
    return NextResponse.json({ error: onEmail ? "Enter a valid email address." : "One of your answers is too long." }, { status: 400 });
  }
  if (!(await withinAddressLimit(request, "waitlist_attempt", ENTRIES_PER_HOUR))) {
    return NextResponse.json({ error: "Please wait before trying again." }, { status: 429 });
  }

  // An entry already there is kept: anyone can type someone else's email.
  const { error } = await createAdminClient().from("waitlist").upsert(
    {
      email: entry.data.email,
      experience_level: entry.data.experienceLevel,
      style_interest: entry.data.styleInterest,
      note: entry.data.note,
      source: "waitlist_page",
    },
    { onConflict: "email", ignoreDuplicates: true },
  );

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json({
        ok: true,
        message: "You are already on the waitlist.",
      });
    }
    return NextResponse.json(
      { error: "Could not save your details. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    message: "You are on the waitlist. We will email you when your spot opens.",
  });
}
