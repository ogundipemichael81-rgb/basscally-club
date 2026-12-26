import "server-only";

import { isAdminEmail } from "@/lib/admin/allowlist";
import { practiceMetrics, type DownloadRow, type FailureRow, type MemberRow, type SessionRow } from "@/lib/practice/practice-metrics";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;
const PERIODS = [7, 30];
const DAY = 24 * 60 * 60 * 1000;

type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

/** Supabase answers with at most 1000 rows at a time. */
async function allRows<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

/** Practice numbers for each period, without the team's own accounts. */
export async function getPracticeMetrics() {
  const admin = createAdminClient();
  const now = Date.now();
  const since = new Date(now - Math.max(...PERIODS) * DAY).toISOString();
  const [sessions, members, failures, downloads, content] = await Promise.all([
    // Every session: progress and coming back are measured from a member's first one.
    allRows<SessionRow>((from, to) => admin.from("practice_sessions").select("user_id, content_id, started_at, ended_at, active_seconds, start_speed, end_speed, max_speed, metronome_seconds, completed, browser").order("started_at").order("id").range(from, to)),
    allRows<MemberRow & { email: string }>((from, to) => admin.from("users").select("id, email, created_at, last_login_at").order("id").range(from, to)),
    allRows<FailureRow>((from, to) => admin.from("playback_errors").select("user_id, content_id, created_at, browser").gte("created_at", since).order("id").range(from, to)),
    allRows<DownloadRow>((from, to) => admin.from("downloads").select("user_id, content_id, downloaded_at").gte("downloaded_at", since).order("id").range(from, to)),
    allRows<{ id: string; title: string }>((from, to) => admin.from("content").select("id, title").order("id").range(from, to)),
  ]);
  const team = new Set(members.filter((member) => isAdminEmail(member.email)).map((member) => member.id));
  const isMember = (row: { user_id: string | null }) => !row.user_id || !team.has(row.user_id);
  const data = {
    sessions: sessions.filter(isMember),
    members: members.filter((member) => !team.has(member.id)),
    failures: failures.filter(isMember),
    downloads: downloads.filter(isMember),
  };
  return {
    periods: PERIODS.map((days) => practiceMetrics(data, days, now)),
    titles: new Map(content.map((row) => [row.id, row.title])),
  };
}
