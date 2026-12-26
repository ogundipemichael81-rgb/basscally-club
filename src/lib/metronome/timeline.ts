/**
 * One straight line between the audio clock and the track. Music and clicks are both
 * placed from it, so they cannot drift apart.
 */
export type Timeline = {
  /** Audio-clock time at which this line starts. */
  startsAt: number;
  /** Track position, in seconds, at that moment. */
  position: number;
  rate: number;
};

export function positionAt(line: Timeline, clock: number): number {
  return line.position + Math.max(0, clock - line.startsAt) * line.rate;
}

export function clockTimeOf(line: Timeline, trackSeconds: number): number {
  return line.startsAt + (trackSeconds - line.position) / line.rate;
}
