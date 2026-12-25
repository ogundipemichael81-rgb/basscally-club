import type { PlaybackReport } from "@/lib/audio/drop-audio-session";
import { routes } from "@/lib/routes";

/** Tells the admin dashboard a play failed. Fire and forget: it must never affect playback. */
export function reportPlaybackError(contentId: string, report: PlaybackReport) {
  fetch(routes.api.contentPlaybackError(contentId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    keepalive: true,
  }).catch(() => undefined);
}
