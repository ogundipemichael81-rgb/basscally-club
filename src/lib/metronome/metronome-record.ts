/**
 * What the builder stores for each drop, as the admin page sees it. A tempo correction is
 * `requestedBpm`; the builder answers by setting `answeredBpm` to the same value.
 */
export type MetronomeRecord = {
  medianBpm?: number;
  beats?: number[];
  requestedBpm?: number | null;
  answeredBpm?: number | null;
  /** The clicks could not be lined up with the audio at the requested tempo. */
  requestFailed?: boolean;
  [key: string]: unknown;
};

export type MetronomeStatus = {
  state: "waiting" | "on" | "none";
  bpm: number | null;
  requestedBpm: number | null;
  /** A correction is stored and the builder has not dealt with it yet. */
  pending: boolean;
  requestFailed: boolean;
};

export const CORRECTION_MIN_BPM = 40;
export const CORRECTION_MAX_BPM = 220;

export function metronomeStatus(record: MetronomeRecord | null): MetronomeStatus {
  if (!record) return { state: "waiting", bpm: null, requestedBpm: null, pending: false, requestFailed: false };
  const on = (record.beats?.length ?? 0) >= 8;
  return {
    state: on ? "on" : "none",
    bpm: on ? (record.medianBpm ?? null) : null,
    requestedBpm: record.requestedBpm ?? null,
    pending: (record.requestedBpm ?? null) !== (record.answeredBpm ?? null),
    requestFailed: record.requestFailed === true,
  };
}

/** A usable correction, or null. */
export function correctionBpm(value: unknown): number | null {
  return typeof value === "number" && value >= CORRECTION_MIN_BPM && value <= CORRECTION_MAX_BPM ? Math.round(value * 10) / 10 : null;
}
