import { z } from "zod";

const count = z.number().int().min(0).max(10_000);
const seconds = z.number().int().min(0).max(86_400);
const speed = z.number().min(0.25).max(3).nullable();

export const practiceReportSchema = z.object({
  id: z.uuid(),
  startedSecondsAgo: seconds,
  endedSecondsAgo: seconds,
  activeSeconds: seconds.min(1),
  startSpeed: speed,
  endSpeed: speed,
  maxSpeed: speed,
  tempoChanges: count,
  metronomeSeconds: seconds,
  modesUsed: z.array(z.enum(["track", "both", "click"])).max(3),
  countInUsed: z.boolean(),
  seeks: count,
  completed: z.boolean(),
  // Pages opened before this was added do not send it.
  takes: count.default(0),
  feel: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  note: z.string().trim().max(280).optional(),
});

export type DeviceClass = "phone" | "tablet" | "desktop";

/** iPads that ask for desktop pages say they are a Mac, and are counted as desktop. */
export function deviceClass(userAgent: string | null): DeviceClass {
  const ua = userAgent ?? "";
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return "tablet";
  return /iPhone|Android|Mobile/.test(ua) ? "phone" : "desktop";
}

/** Database values, timed by the server's clock because a phone's own can be wrong. */
export function practiceTotals(report: z.infer<typeof practiceReportSchema>, now: number) {
  const startedAgo = Math.max(report.startedSecondsAgo, report.endedSecondsAgo);
  const active = Math.max(1, Math.min(report.activeSeconds, startedAgo - report.endedSecondsAgo + 1));
  return {
    startedAt: new Date(now - startedAgo * 1000).toISOString(),
    totals: {
      ended_at: new Date(now - report.endedSecondsAgo * 1000).toISOString(),
      active_seconds: active,
      start_speed: report.startSpeed,
      end_speed: report.endSpeed,
      max_speed: report.maxSpeed,
      tempo_changes: report.tempoChanges,
      metronome_seconds: Math.min(report.metronomeSeconds, active),
      modes_used: [...new Set(report.modesUsed)],
      count_in_used: report.countInUsed,
      seeks: report.seeks,
      completed: report.completed,
      recorded: report.takes > 0,
      takes: report.takes,
      // Left out unless given, so later totals do not clear an answer.
      ...(report.feel ? { feel: report.feel, note: report.note || null } : {}),
    },
  };
}
