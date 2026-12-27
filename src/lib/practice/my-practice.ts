/** A member's own practice, worked out from their sessions. Pure, so scripts/test-my-practice.mjs can run it. */
import type { PracticeModeUsed } from "./practice-log";

export type PracticeRow = {
  id: string;
  content_id: string;
  started_at: string;
  ended_at: string;
  active_seconds: number;
  max_speed: number | null;
  modes_used: PracticeModeUsed[];
  feel: number | null;
};

export type Song = {
  id: string;
  title: string;
  type: string;
  difficulty: string | null;
  publishedAt: string | null;
  isFreePreview: boolean;
  /** The track's own tempo, when it has a beat file. */
  bpm: number | null;
};

/** One go at a song. Playing a short track again straight away, at the same speed and mode, is the same go. */
export type Sitting = {
  id: string;
  songId: string;
  startedAt: number;
  endedAt: number;
  seconds: number;
  speed: number | null;
  modes: PracticeModeUsed[];
  feel: number | null;
};

const REPLAY_GAP_MS = 10 * 60 * 1000;
const STREAK_SECONDS = 120;
const RECENT = 10;
const FOCUS_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Oldest first. */
export function sittings(rows: readonly PracticeRow[]): Sitting[] {
  const list: Sitting[] = [];
  for (const row of [...rows].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))) {
    const next: Sitting = {
      id: row.id,
      songId: row.content_id,
      startedAt: Date.parse(row.started_at),
      endedAt: Date.parse(row.ended_at),
      seconds: row.active_seconds,
      speed: row.max_speed === null ? null : Number(row.max_speed),
      modes: [...row.modes_used].sort(),
      feel: row.feel,
    };
    const last = list.at(-1);
    if (last && last.songId === next.songId && last.speed === next.speed && String(last.modes) === String(next.modes) && next.startedAt - last.endedAt < REPLAY_GAP_MS) {
      last.endedAt = Math.max(last.endedAt, next.endedAt);
      last.seconds += next.seconds;
      last.feel = next.feel ?? last.feel;
    } else {
      list.push(next);
    }
  }
  return list;
}

/** Calendar days as "2026-12-27", in the member's own time zone. */
export function dayIn(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (at: number) => format.format(at);
}

const shiftDay = (day: string, by: number) => new Date(Date.parse(day) + by * DAY).toISOString().slice(0, 10);
const mondayOf = (day: string) => shiftDay(day, -((new Date(Date.parse(day)).getUTCDay() + 6) % 7));

/** Practice seconds on each day. A session across midnight is shared between both days. */
export function secondsPerDay(rows: readonly PracticeRow[], timeZone: string): Map<string, number> {
  const day = dayIn(timeZone);
  const days = new Map<string, number>();
  const add = (key: string, seconds: number) => days.set(key, (days.get(key) ?? 0) + seconds);
  for (const row of rows) {
    const end = Date.parse(row.ended_at);
    let from = Date.parse(row.started_at);
    const perMs = row.active_seconds / Math.max(1, end - from);
    while (day(from) !== day(end)) {
      // The first moment of the next day, which clock changes can put at any hour.
      let before = from;
      let after = Math.min(end, from + DAY);
      while (after - before > 1) {
        const middle = Math.floor((before + after) / 2);
        if (day(middle) === day(from)) before = middle;
        else after = middle;
      }
      add(day(from), (after - from) * perMs);
      from = after;
    }
    add(day(from), Math.max(1, end - from) * perMs);
  }
  return days;
}

/** Days in a row with enough practice. Today counts once done, and does not break the run before that. */
export function streakDays(rows: readonly PracticeRow[], timeZone: string, now: number): number {
  const days = secondsPerDay(rows, timeZone);
  // Half a second of slack, because splitting at midnight leaves fractions.
  const practised = (key: string) => (days.get(key) ?? 0) >= STREAK_SECONDS - 0.5;
  let key = dayIn(timeZone)(now);
  if (!practised(key)) key = shiftDay(key, -1);
  let count = 0;
  for (; practised(key); key = shiftDay(key, -1)) count += 1;
  return count;
}

export function songProgress(all: readonly Sitting[], songs: ReadonlyMap<string, Song>) {
  const bySong = new Map<string, Sitting[]>();
  for (const sitting of all) bySong.set(sitting.songId, [...(bySong.get(sitting.songId) ?? []), sitting]);
  return [...bySong].flatMap(([id, list]) => {
    const song = songs.get(id);
    if (!song) return [];
    const speeds = list.flatMap((sitting) => (sitting.speed === null ? [] : [sitting.speed]));
    const best = speeds.length ? Math.max(...speeds) : null;
    return [{
      song,
      sessions: list.length,
      seconds: list.reduce((sum, sitting) => sum + sitting.seconds, 0),
      best,
      bestBpm: best !== null && song.bpm ? Math.round(song.bpm * best) : null,
      speeds,
      lastAt: list.at(-1)!.endedAt,
    }];
  }).sort((a, b) => b.lastAt - a.lastAt);
}

export function myPractice(rows: readonly PracticeRow[], songs: ReadonlyMap<string, Song>, timeZone: string, now: number) {
  const all = sittings(rows);
  const day = dayIn(timeZone);
  const days = secondsPerDay(rows, timeZone);
  const monday = mondayOf(day(now));
  const week = (start: string) => {
    const inWeek = (key: string) => key >= start && key < shiftDay(start, 7);
    return {
      seconds: [...days].reduce((sum, [key, seconds]) => (inWeek(key) ? sum + seconds : sum), 0),
      sessions: all.filter((sitting) => inWeek(day(sitting.startedAt))).length,
    };
  };
  const focus = new Map<string, number>();
  for (const sitting of all) {
    const song = songs.get(sitting.songId);
    if (song && sitting.endedAt >= now - FOCUS_DAYS * DAY) focus.set(song.type, (focus.get(song.type) ?? 0) + sitting.seconds);
  }
  const focusTotal = [...focus.values()].reduce((sum, seconds) => sum + seconds, 0);
  return {
    streak: streakDays(rows, timeZone, now),
    thisWeek: week(monday),
    lastWeek: week(shiftDay(monday, -7)),
    songs: songProgress(all, songs),
    focus: [...focus].map(([type, seconds]) => ({ type, seconds, share: seconds / focusTotal })).sort((a, b) => b.seconds - a.seconds),
    recent: all.slice(-RECENT).reverse().flatMap((sitting) => {
      const song = songs.get(sitting.songId);
      return song ? [{ ...sitting, song }] : [];
    }),
  };
}

export type MyPractice = ReturnType<typeof myPractice>;
