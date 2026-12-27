import { NextResponse } from "next/server";
import { z } from "zod";
import { describeBrowser } from "@/lib/playback/playback-report";
import { deviceClass, practiceReportSchema, practiceTotals } from "@/lib/practice/practice-report";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMemberSession } from "@/lib/subscriptions/member-session";

export const runtime = "nodejs";

/** New sessions, not updates. A 14-second track played on repeat for an hour makes about 250. */
const MAX_SESSIONS_PER_HOUR = 300;
const ALREADY_STORED = "23505";

type Props = { params: Promise<{ id: string }> };

/** Stores a practice session, or its later totals. Signed-in members only. */
export async function POST(request: Request, { params }: Props) {
  const { id } = await params;
  const contentId = z.uuid().safeParse(id);
  const report = practiceReportSchema.safeParse(await request.json().catch(() => null));
  if (!contentId.success || !report.success) return NextResponse.json({ error: "Invalid report." }, { status: 400 });

  const session = await getMemberSession();
  if (!session) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  const now = Date.now();
  const { startedAt, totals } = practiceTotals(report.data, now);
  const userAgent = request.headers.get("user-agent");
  try {
    // Only the member's own row, and never back to earlier totals that arrive late.
    const update = async () => {
      const updated = await createAdminClient()
        .from("practice_sessions")
        .update(totals)
        .eq("id", report.data.id)
        .eq("user_id", session.userId)
        .eq("content_id", contentId.data)
        .lte("active_seconds", totals.active_seconds)
        .select("id");
      if (updated.error) throw new Error(updated.error.message);
      return updated.data.length > 0;
    };
    if (await update()) return new NextResponse(null, { status: 204 });

    const { count } = await createAdminClient()
      .from("practice_sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", session.userId)
      .gte("started_at", new Date(now - 60 * 60 * 1000).toISOString());
    if ((count ?? 0) >= MAX_SESSIONS_PER_HOUR) return new NextResponse(null, { status: 204 });

    const { error } = await createAdminClient().from("practice_sessions").insert({
      id: report.data.id,
      user_id: session.userId,
      content_id: contentId.data,
      started_at: startedAt,
      ...totals,
      device_class: deviceClass(userAgent),
      browser: describeBrowser(userAgent),
    });
    if (error && error.code !== ALREADY_STORED) throw new Error(error.message);
    // Another report for the same session got there first.
    if (error) await update();
  } catch (error) {
    console.error("[practice] session not stored", error instanceof Error ? error.message : "unknown");
    // Only someone waiting to see their answer saved needs to know.
    if (report.data.feel) return NextResponse.json({ error: "Not saved." }, { status: 503 });
  }
  return new NextResponse(null, { status: 204 });
}
