import { NextResponse } from "next/server";
import { logAdminAudit } from "@/lib/admin/audit";
import { requireAdminApi } from "@/lib/admin/auth";
import { requestTempo, startMetronomeBuilder } from "@/lib/admin/content/metronome";
import { getAdminContentById } from "@/lib/admin/content/queries";
import { hasSupabaseServiceRole, isSupabaseClientConfigured } from "@/lib/env";
import { CORRECTION_MAX_BPM, CORRECTION_MIN_BPM, correctionBpm } from "@/lib/metronome/metronome-record";

export const runtime = "nodejs";
type Props = { params: Promise<{ id: string }> };

/** Corrects a drop's tempo. `{ "bpm": 120 }`, or `{ "bpm": null }` to go back to automatic. */
export async function POST(request: Request, { params }: Props) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  if (!isSupabaseClientConfigured() || !hasSupabaseServiceRole()) return NextResponse.json({ error: "Admin content storage is not configured yet." }, { status: 503 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { bpm?: unknown } | null;
  const bpm = correctionBpm(body?.bpm);
  if (!body || (body.bpm !== null && bpm === null)) return NextResponse.json({ error: `Enter a tempo from ${CORRECTION_MIN_BPM} to ${CORRECTION_MAX_BPM} BPM.` }, { status: 400 });
  if (!(await getAdminContentById(id))) return NextResponse.json({ error: "Drop not found." }, { status: 404 });
  try {
    const status = await requestTempo(id, bpm);
    if (!status) return NextResponse.json({ error: "This drop's beats are not ready yet. Try again in a few minutes." }, { status: 409 });
    await logAdminAudit(auth.session, { action: "content.tempo", entityType: "content", entityId: id, metadata: { bpm } });
    return NextResponse.json({ status, started: await startMetronomeBuilder() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the tempo." }, { status: 500 });
  }
}
