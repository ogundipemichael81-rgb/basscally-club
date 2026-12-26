import "server-only";

import { metronomeStatus, type MetronomeRecord, type MetronomeStatus } from "@/lib/metronome/metronome-record";
import { createAdminClient } from "@/lib/supabase/admin";

const MAP_BUCKET = "beat-maps";
const DISPATCH_URL = "https://api.github.com/repos/ogundipemichael81-rgb/basscally-club/actions/workflows/metronome-builder.yml/dispatches";

/**
 * Asks GitHub to run the metronome builder now. Without the token, or if GitHub cannot be
 * reached, the builder's own schedule still picks the work up later. Never throws.
 */
export async function startMetronomeBuilder(): Promise<boolean> {
  const token = process.env.GITHUB_BUILDER_TOKEN;
  if (!token) return false;
  try {
    const res = await fetch(DISPATCH_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error("metronome builder was not started", res.status);
    return res.ok;
  } catch (error) {
    console.error("metronome builder was not started", error instanceof Error ? error.name : "unknown");
    return false;
  }
}

async function readRecord(contentId: string): Promise<MetronomeRecord | null> {
  const { data } = await createAdminClient().storage.from(MAP_BUCKET).download(`${contentId}.json`);
  if (!data) return null;
  try {
    return JSON.parse(await data.text()) as MetronomeRecord;
  } catch {
    return null;
  }
}

export async function getMetronomeStatus(contentId: string): Promise<MetronomeStatus> {
  return metronomeStatus(await readRecord(contentId));
}

/** Stores the right tempo, or null for automatic. The current beats keep playing until the builder is done. */
export async function requestTempo(contentId: string, bpm: number | null): Promise<MetronomeStatus | null> {
  const record = await readRecord(contentId);
  if (!record) return null;
  const next: MetronomeRecord = { ...record, requestedBpm: bpm, requestFailed: false };
  const { error } = await createAdminClient().storage
    .from(MAP_BUCKET)
    .upload(`${contentId}.json`, JSON.stringify(next), { contentType: "application/json", cacheControl: "60", upsert: true });
  if (error) throw new Error("Could not save the tempo.");
  return metronomeStatus(next);
}
