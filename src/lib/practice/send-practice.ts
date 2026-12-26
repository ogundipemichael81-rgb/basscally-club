import type { PracticeSnapshot } from "@/lib/practice/practice-log";
import { routes } from "@/lib/routes";

/** A beacon is delivered even while the page is closing. */
export function sendPractice(contentId: string, snapshot: PracticeSnapshot) {
  navigator.sendBeacon?.(routes.api.contentPractice(contentId), new Blob([JSON.stringify(snapshot)], { type: "application/json" }));
}
