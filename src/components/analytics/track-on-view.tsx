"use client";

import { useEffect } from "react";
import { trackAnalyticsEvent } from "@/lib/analytics/client-events";

/** Records that a page was seen. */
export function TrackOnView({ event }: { event: string }) {
  useEffect(() => trackAnalyticsEvent(event), [event]);
  return null;
}
