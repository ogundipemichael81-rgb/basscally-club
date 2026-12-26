/** The admin practice numbers, worked out from plain rows so they can be tested without a database. */
export type SessionRow = {
  user_id: string;
  content_id: string;
  started_at: string;
  ended_at: string;
  active_seconds: number;
  start_speed: number | null;
  end_speed: number | null;
  max_speed: number | null;
  metronome_seconds: number;
  completed: boolean;
  browser: string;
};
export type MemberRow = { id: string; created_at: string; last_login_at: string | null };
export type FailureRow = { user_id: string | null; content_id: string; created_at: string; browser: string };
export type DownloadRow = { user_id: string; content_id: string; downloaded_at: string };
export type PracticeData = { sessions: SessionRow[]; members: MemberRow[]; failures: FailureRow[]; downloads: DownloadRow[] };

/** A share or an average, with how many it is based on. `value` is null when there is nothing to measure. */
export type Measure = { value: number | null; of: number };

const DAY = 24 * 60 * 60 * 1000;
const MIN_SESSIONS_FOR_PROGRESS = 3;
/** A failure this close to a session happened during it. */
const NEAR_MS = 2 * 60 * 1000;

const time = (iso: string) => new Date(iso).getTime();
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const share = (part: number, of: number): Measure => ({ value: of > 0 ? part / of : null, of });
const average = (values: number[]): Measure => ({ value: values.length ? sum(values) / values.length : null, of: values.length });

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

export function practiceMetrics(data: PracticeData, days: number, now: number) {
  const since = now - days * DAY;
  const all = [...data.sessions].sort((a, b) => time(a.started_at) - time(b.started_at));
  const sessions = all.filter((row) => time(row.started_at) >= since);
  const loggingSince = all.length ? time(all[0].started_at) : null;
  // While logging is newer than the period, divide by the time it has really covered.
  const weeks = Math.max(1, Math.min(days * DAY, now - (loggingSince ?? now)) / (7 * DAY));
  const activeMembers = new Set(sessions.map((row) => row.user_id)).size;
  const activeSeconds = sum(sessions.map((row) => row.active_seconds));
  const withTrack = sessions.filter((row) => row.start_speed !== null);

  const progress = [...groupBy(all, (row) => `${row.user_id} ${row.content_id}`).values()]
    .map((rows) => rows.filter((row) => row.max_speed !== null))
    .filter((rows) => rows.length >= MIN_SESSIONS_FOR_PROGRESS && time(rows[rows.length - 1].started_at) >= since)
    .map((rows) => ({ first: rows[0].max_speed!, latest: rows[rows.length - 1].max_speed! }));

  const byMember = groupBy(all, (row) => row.user_id);
  const practisedInWeek = (member: MemberRow, week: number) => {
    const from = time(member.created_at) + (week - 1) * 7 * DAY;
    return (byMember.get(member.id) ?? []).some((row) => time(row.started_at) >= from && time(row.started_at) < from + 7 * DAY);
  };
  // Only members whose first week was logged, and for whom that later week is over.
  const cameBack = (week: number) => {
    const cohort = data.members.filter((member) => loggingSince !== null && time(member.created_at) >= loggingSince && time(member.created_at) + week * 7 * DAY <= now && practisedInWeek(member, 1));
    return share(cohort.filter((member) => practisedInWeek(member, week)).length, cohort.length);
  };
  const signedIn = data.members.filter((member) => member.last_login_at && loggingSince !== null && time(member.last_login_at) >= Math.max(since, loggingSince));

  const downloads = groupBy(data.downloads.filter((row) => time(row.downloaded_at) >= since), (row) => row.content_id);
  const songSessions = groupBy(sessions, (row) => row.content_id);
  const songs = [...new Set([...songSessions.keys(), ...downloads.keys()])].map((contentId) => {
    const rows = songSessions.get(contentId) ?? [];
    const played = rows.filter((row) => row.start_speed !== null);
    return {
      contentId,
      minutes: sum(rows.map((row) => row.active_seconds)) / 60,
      metronomeOn: share(rows.filter((row) => row.metronome_seconds > 0).length, rows.length),
      averageSpeed: average(played.flatMap((row) => (row.end_speed === null ? [] : [row.end_speed]))),
      completed: share(played.filter((row) => row.completed).length, played.length),
      downloads: downloads.get(contentId)?.length ?? 0,
    };
  }).sort((a, b) => b.minutes - a.minutes || b.downloads - a.downloads);

  const failures = data.failures.filter((row) => time(row.created_at) >= Math.max(since, loggingSince ?? now));
  const duringPractice = (failure: FailureRow) => sessions.some((row) => row.user_id === failure.user_id && row.content_id === failure.content_id
    && time(failure.created_at) >= time(row.started_at) - NEAR_MS && time(failure.created_at) <= time(row.ended_at) + NEAR_MS);
  const browsers = [...new Set([...sessions, ...failures].map((row) => row.browser))].map((browser) => {
    const own = failures.filter((row) => row.browser === browser);
    const count = sessions.filter((row) => row.browser === browser).length;
    return { browser, sessions: count, failures: own.length, per100: count > 0 ? (own.length / count) * 100 : null, noPractice: own.filter((row) => !duringPractice(row)).length };
  }).sort((a, b) => b.sessions - a.sessions);

  return {
    days,
    sessions: sessions.length,
    activeMembers,
    minutesPerMemberWeek: activeMembers ? activeSeconds / 60 / activeMembers / weeks : null,
    sessionsPerMemberWeek: activeMembers ? sessions.length / activeMembers / weeks : null,
    metronomeSessions: share(sessions.filter((row) => row.metronome_seconds > 0).length, sessions.length),
    metronomeTime: share(sum(sessions.map((row) => row.metronome_seconds)), activeSeconds),
    slowStarts: share(withTrack.filter((row) => row.start_speed! < 1).length, withTrack.length),
    progression: {
      change: average(progress.map((row) => row.latest - row.first)),
      first: average(progress.map((row) => row.first)).value,
      latest: average(progress.map((row) => row.latest)).value,
    },
    week2: cameBack(2),
    week4: cameBack(4),
    neverPlayed: share(signedIn.filter((member) => !byMember.has(member.id)).length, signedIn.length),
    songs,
    browsers,
  };
}

export type PracticeMetrics = ReturnType<typeof practiceMetrics>;
