import "server-only";

import { cookies, headers } from "next/headers";
import { parseBeatMap } from "@/lib/metronome/beat-schedule";
import { myPractice, sittings, type PracticeRow, type Song } from "@/lib/practice/my-practice";
import { practiseNext, type PractiseNext } from "@/lib/practice/practise-next";
import { TIME_ZONE_COOKIE } from "@/lib/practice/time-zone";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;

async function memberSessions(userId: string): Promise<PracticeRow[]> {
  const rows: PracticeRow[] = [];
  for (;;) {
    const { data, error } = await createAdminClient()
      .from("practice_sessions")
      .select("id, content_id, started_at, ended_at, active_seconds, max_speed, modes_used, feel")
      .eq("user_id", userId)
      .order("started_at")
      .order("id")
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data as PracticeRow[]));
    if (data.length < PAGE) return rows;
  }
}

/** The track's tempo, from its beat file. Kept for an hour: beat files rarely change. */
async function trackBpm(contentId: string): Promise<number | null> {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/beat-maps/${contentId}.json`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(3000) });
    return response.ok ? parseBeatMap(await response.json(), contentId)?.medianBpm || null : null;
  } catch {
    return null;
  }
}

async function load(userId: string) {
  const [rows, content] = await Promise.all([
    memberSessions(userId),
    createAdminClient().from("content").select("id, title, type, difficulty, status, published_at, is_free_preview"),
  ]);
  if (content.error) throw new Error(content.error.message);
  const practised = new Set(rows.map((row) => row.content_id));
  const songs = await Promise.all(content.data.map(async (row) => ({
    published: row.status === "published",
    song: {
      id: row.id,
      title: row.title,
      type: row.type,
      difficulty: row.difficulty,
      publishedAt: row.published_at,
      isFreePreview: Boolean(row.is_free_preview),
      bpm: practised.has(row.id) ? await trackBpm(row.id) : null,
    } satisfies Song,
  })));
  const byId = (list: typeof songs) => new Map(list.map(({ song }) => [song.id, song]));
  return { rows, songs: byId(songs), published: byId(songs.filter((item) => item.published)) };
}

/** The browser's own time zone once it has told us, and until then the one its address suggests. */
async function memberTimeZone(): Promise<string> {
  const candidates = [(await cookies()).get(TIME_ZONE_COOKIE)?.value, (await headers()).get("x-vercel-ip-timezone")];
  for (const zone of candidates) {
    if (!zone) continue;
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return zone;
    } catch {
      // Not a time zone this server knows.
    }
  }
  return "UTC";
}

export async function getMyPractice(userId: string) {
  const [{ rows, songs, published }, timeZone] = await Promise.all([load(userId), memberTimeZone()]);
  const now = Date.now();
  return { timeZone, practice: myPractice(rows, songs, timeZone, now), next: practiseNext(sittings(rows), published, now), linkable: [...published.keys()] };
}

/** For the dashboard, which must open even when this cannot be worked out. */
export async function getPractiseNext(userId: string): Promise<PractiseNext | null> {
  try {
    const { rows, published } = await load(userId);
    return practiseNext(sittings(rows), published, Date.now());
  } catch (error) {
    console.error("[practice] suggestion not available", error instanceof Error ? error.message : "unknown");
    return null;
  }
}
