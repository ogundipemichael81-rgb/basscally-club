/** Picks one thing to practise next. Plain rules, in order; the first that fits is used. */
import type { PracticeModeUsed } from "./practice-log";
import type { Sitting, Song } from "./my-practice";

export type PractiseNext = {
  rule: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  songId: string;
  title: string;
  reason: string;
  speed: number;
  mode: PracticeModeUsed;
};

const DAY = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 14;
const AWAY_DAYS = 3;
const STEP = 0.05;
const TOUGH = 1;
const LEVELS = ["beginner", "intermediate", "advanced"];

const show = (speed: number) => `${Math.round(speed * 100) / 100}×`;

/** `all` is oldest first; `songs` holds published drops only. */
export function practiseNext(all: readonly Sitting[], songs: ReadonlyMap<string, Song>, now: number): PractiseNext | null {
  const newest = [...songs.values()].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  const known = all.filter((sitting) => songs.has(sitting.songId));
  const last = known.at(-1);
  if (!last) {
    const song = newest.find((item) => item.isFreePreview) ?? newest[0];
    return song ? { rule: 6, songId: song.id, title: `Start with ${song.title}`, reason: "Play it once through. Slow it down as much as you like.", speed: 1, mode: "track" } : null;
  }

  const byId = new Map<string, Sitting[]>();
  for (const sitting of known) byId.set(sitting.songId, [...(byId.get(sitting.songId) ?? []), sitting]);
  /** Most recently practised first. */
  const practised = [...byId].map(([id, list]) => {
    const speeds = list.flatMap((sitting) => (sitting.speed === null ? [] : [sitting.speed]));
    return { song: songs.get(id)!, list, last: list.at(-1)!, best: speeds.length ? Math.max(...speeds) : null };
  }).sort((a, b) => b.last.endedAt - a.last.endedAt);

  const slow = practised.find((item) => item.best !== null && item.best < 1 && item.last.endedAt >= now - RECENT_DAYS * DAY);
  if (slow) {
    const speed = Math.min(1, Math.round((slow.best! + STEP) * 100) / 100);
    const mode = slow.song.bpm && slow.last.modes.includes("both") ? "both" : "track";
    return { rule: 1, songId: slow.song.id, title: `Back to ${slow.song.title}`, reason: `Try ${show(speed)} today. Your best so far is ${show(slow.best!)}.`, speed, mode };
  }

  const tough = practised.find((item) => item.best !== null && item.best >= 1 && item.last.feel === TOUGH);
  if (tough) {
    const click = tough.song.bpm !== null;
    return { rule: 2, songId: tough.song.id, title: tough.song.title, reason: `Once more at full speed${click ? " with the click" : ""}. Last time felt tough.`, speed: 1, mode: click ? "both" : "track" };
  }

  const noTrack = practised.find((item) => item.list.some((s) => s.modes.includes("both") && s.speed !== null && s.speed >= 1) && !item.list.some((s) => s.modes.includes("click")));
  if (noTrack) return { rule: 3, songId: noTrack.song.id, title: `Now try ${noTrack.song.title} with the click only`, reason: "You can play it at full speed with the track. See if you can hold it alone.", speed: 1, mode: "click" };

  for (const item of practised) {
    const alone = item.list.filter((sitting) => sitting.modes.includes("click"));
    if (alone.length < 2 || alone.some((sitting) => sitting.feel === TOUGH)) continue;
    const level = LEVELS.indexOf(item.song.difficulty ?? "");
    const untried = newest.filter((song) => !byId.has(song.id));
    const next = [level, level + 1].flatMap((wanted) => untried.filter((song) => LEVELS.indexOf(song.difficulty ?? "") === wanted))[0];
    if (next) return { rule: 4, songId: next.id, title: `You've got ${item.song.title}`, reason: `Try ${next.title} next.`, speed: 1, mode: "track" };
  }

  if (now - last.endedAt >= AWAY_DAYS * DAY) {
    return { rule: 5, songId: last.songId, title: "Pick up where you left off", reason: songs.get(last.songId)!.title, speed: 1, mode: "track" };
  }

  // Practised lately and nothing above fits, such as a song played at full speed without the click.
  const untried = newest.find((song) => !byId.has(song.id));
  const song = untried ?? songs.get(last.songId)!;
  return { rule: 7, songId: song.id, title: untried ? `Try ${song.title}` : `Play ${song.title} again`, reason: untried ? "You haven't played this one yet." : "Keep it fresh.", speed: 1, mode: "track" };
}
