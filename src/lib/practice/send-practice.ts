import type { PracticeFeel, PracticeSnapshot } from "@/lib/practice/practice-log";
import { routes } from "@/lib/routes";

/** A beacon is delivered even while the page is closing. */
export function sendPractice(contentId: string, snapshot: PracticeSnapshot) {
  navigator.sendBeacon?.(routes.api.contentPractice(contentId), new Blob([JSON.stringify(snapshot)], { type: "application/json" }));
}

/** Saves how the session felt, with its totals, so it does not matter which arrives first. */
export async function sendCheckIn(contentId: string, snapshot: PracticeSnapshot, feel: PracticeFeel, note: string): Promise<boolean> {
  const response = await fetch(routes.api.contentPractice(contentId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...snapshot, feel, note }),
    keepalive: true,
  }).catch(() => null);
  return response?.ok ?? false;
}
