import "server-only";

import { createHmac } from "node:crypto";
import { getServerEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Counts attempts from one network address over the last hour. Kept in the database because
 * the site runs as many short-lived copies, and a count in memory is per copy.
 * Only a keyed hash of the address is stored. If the count cannot be read, people are let in.
 */
export async function withinAddressLimit(request: Request, action: string, perHour: number): Promise<boolean> {
  const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const { AUTH_FLOW_SECRET, SUPABASE_SERVICE_ROLE_KEY } = getServerEnv();
  const key = createHmac("sha256", AUTH_FLOW_SECRET || SUPABASE_SERVICE_ROLE_KEY).update(address).digest("hex");
  try {
    const admin = createAdminClient();
    const { count, error } = await admin
      .from("audit_events")
      .select("id", { count: "exact", head: true })
      .eq("action", action)
      .eq("entity_id", key)
      .gte("created_at", new Date(Date.now() - HOUR_MS).toISOString());
    if (error) throw new Error(error.message);
    if ((count ?? 0) >= perHour) return false;
    await admin.from("audit_events").insert({ action, entity_type: "address", entity_id: key });
  } catch (error) {
    console.error("[address-limit]", action, error instanceof Error ? error.message : "unknown");
  }
  return true;
}
