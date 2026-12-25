import { NextResponse } from "next/server";
import { z } from "zod";
import { describeBrowser, playbackReportSchema } from "@/lib/playback/playback-report";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMemberSession } from "@/lib/subscriptions/member-session";

export const runtime = "nodejs";

const MAX_REPORTS_PER_HOUR = 20;

type Props = { params: Promise<{ id: string }> };

/** Records a failed play for the admin dashboard. Signed-in members only. */
export async function POST(request: Request, { params }: Props) {
  const { id } = await params;
  const contentId = z.uuid().safeParse(id);
  const report = playbackReportSchema.safeParse(await request.json().catch(() => null));
  if (!contentId.success || !report.success) {
    return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  }

  const session = await getMemberSession();
  if (!session) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  const browser = describeBrowser(request.headers.get("user-agent"));
  // Also in the server log, so a failure shows even if the table is unavailable.
  console.warn("[playback]", { contentId: contentId.data, browser, ...report.data });

  try {
    const admin = createAdminClient();
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count } = await admin
      .from("playback_errors")
      .select("id", { count: "exact", head: true })
      .eq("user_id", session.userId)
      .gte("created_at", hourAgo);
    if ((count ?? 0) >= MAX_REPORTS_PER_HOUR) return new NextResponse(null, { status: 204 });

    const { error } = await admin.from("playback_errors").insert({
      content_id: contentId.data,
      user_id: session.userId,
      stage: report.data.stage,
      code: report.data.code,
      recovered: report.data.recovered,
      position_seconds: Math.round(report.data.positionSeconds),
      browser,
    });
    if (error) console.error("[playback] report not stored", error.message);
  } catch (error) {
    console.error("[playback] report not stored", error instanceof Error ? error.message : "unknown");
  }
  return new NextResponse(null, { status: 204 });
}
