import { createAdminClient } from "@/lib/supabase/admin";

const DAYS = 7;
const STAGE_LABELS: Record<string, string> = {
  link: "Could not get the audio link",
  start: "Did not start",
  playing: "Stopped midway",
};

type Row = {
  id: string;
  stage: string;
  code: string;
  recovered: boolean;
  browser: string;
  created_at: string;
  content: { title: string } | { title: string }[] | null;
};

async function loadProblems() {
  try {
    const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data, count, error } = await createAdminClient()
      .from("playback_errors")
      .select("id, stage, code, recovered, browser, created_at, content(title)", { count: "exact" })
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(20);
    return error ? null : { rows: (data ?? []) as Row[], total: count ?? 0 };
  } catch {
    return null;
  }
}

export async function AdminPlaybackProblems() {
  const problems = await loadProblems();
  return (
    <section className="basscally-depth-card mt-6 rounded-[var(--radius-xl)] border border-[var(--color-border)] p-6" aria-labelledby="playback-problems">
      <h2 id="playback-problems" className="font-[family-name:var(--font-display)] text-xl font-bold">
        Playback problems, last {DAYS} days{problems ? `: ${problems.total}` : ""}
      </h2>
      {!problems ? (
        <p className="mt-3 text-sm text-[var(--color-warning)]">Playback reports could not be loaded.</p>
      ) : problems.rows.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--color-text-muted)]">No failed plays reported.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--color-border)]">
          {problems.rows.map((row) => {
            const content = Array.isArray(row.content) ? row.content[0] : row.content;
            return (
              <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 text-sm">
                <span className="font-semibold">{content?.title ?? "Removed drop"}</span>
                <span className="text-[var(--color-text-muted)]">
                  {STAGE_LABELS[row.stage] ?? row.stage} · {row.recovered ? "fixed itself" : "player was affected"} · {row.browser} · {row.code}
                </span>
                <time dateTime={row.created_at} className="text-[var(--color-text-dim)]">
                  {new Date(row.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
