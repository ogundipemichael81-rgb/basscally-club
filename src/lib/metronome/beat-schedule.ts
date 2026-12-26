/** Beat maps: loading, checking and looking up. Beat times are seconds in the source audio. */

export type BeatMap = {
  version: string;
  contentId: string;
  durationSeconds: number;
  medianBpm: number;
  beats: number[];
};

export function firstBeatIndexAtOrAfter(beats: readonly number[], sourceSeconds: number): number {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (beats[middle] < sourceSeconds) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Accepts only well-formed, ordered, finite maps; anything else means no metronome. */
export function parseBeatMap(value: unknown, contentId: string): BeatMap | null {
  if (!value || typeof value !== "object") return null;
  const map = value as Partial<BeatMap>;
  if (map.contentId !== contentId || !Array.isArray(map.beats) || map.beats.length < 8) return null;
  const beats = map.beats;
  for (let i = 0; i < beats.length; i += 1) {
    if (typeof beats[i] !== "number" || !Number.isFinite(beats[i]) || beats[i] < 0) return null;
    if (i > 0 && beats[i] <= beats[i - 1]) return null;
  }
  return {
    version: String(map.version ?? ""),
    contentId,
    durationSeconds: Number(map.durationSeconds ?? 0),
    medianBpm: Number(map.medianBpm ?? 0),
    beats,
  };
}

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * Maps built automatically live in the public `beat-maps` storage bucket. A record there
 * is final, including one that says "no metronome" (unverified audio). Only when storage
 * has no record (or cannot be reached) does the player fall back to a map shipped with
 * the app in /beat-maps.
 */
export async function loadBeatMap(contentId: string, supabaseUrl: string | undefined, fetchImpl: FetchLike): Promise<BeatMap | null> {
  if (supabaseUrl) {
    try {
      const res = await fetchImpl(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/beat-maps/${encodeURIComponent(contentId)}.json`);
      if (res.ok) return parseBeatMap(await res.json(), contentId);
    } catch {
      // Storage unreachable: use the shipped map below.
    }
  }
  try {
    const res = await fetchImpl(`/beat-maps/${encodeURIComponent(contentId)}.json`);
    return res.ok ? parseBeatMap(await res.json(), contentId) : null;
  } catch {
    return null;
  }
}
