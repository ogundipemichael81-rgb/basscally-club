import { NextResponse } from "next/server";
import { z } from "zod";
import { describeBrowser } from "@/lib/playback/playback-report";
import { deviceClass, practiceReportSchema, practiceTotals } from "@/lib/practice/practice-report";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMemberSession } from "@/lib/subscriptions/member-session";

export const runtime = "nodejs";

/** New sessions, not updates: enough for someone trying many drops in a row. */
const MAX_SESSIONS_PER_HOUR = 60;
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
    const sessions = createAdminClient().from("practice_sessions");
    // Only the member's own row, and never back to earlier totals that arrive late.
    const updated = await sessions
      .update(totals)
      .eq("id", report.data.id)
      .eq("user_id", session.userId)
      .eq("content_id", contentId.data)
      .lte("active_seconds", totals.active_seconds)
      .select("id");
    if (updated.error) throw new Error(updated.error.message);
    if (updated.data.length > 0) return new NextResponse(null, { status: 204 });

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
  } catch (error) {
    console.error("[practice] session not stored", error instanceof Error ? error.message : "unknown");
  }
  return new NextResponse(null, { status: 204 });
}
