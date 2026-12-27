import { NextResponse } from "next/server";
import { createPreviewAccess } from "@/lib/content/preview-access";
import { PREVIEW_MAX_SECONDS } from "@/lib/constants";

export const runtime = "nodejs";

type Props = { params: Promise<{ id: string }> };

/**
 * Members can play every published drop; visitors only the one marked as the free sample.
 */
export async function GET(_request: Request, { params }: Props) {
  const { id } = await params;
  // Preview branch only: previews have no database keys, so ask the live site for what any visitor may play.
  if (process.env.VERCEL_ENV !== "production") {
    const live = await fetch(`https://basscallyhub.vercel.app/api/content/${encodeURIComponent(id)}/preview`, { cache: "no-store" });
    return NextResponse.json(await live.json(), { status: live.status });
  }
  const result = await createPreviewAccess(id);

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({
    url: result.url,
    expiresIn: result.expiresIn,
    gated: result.gated,
    previewSeconds: result.previewSeconds ?? PREVIEW_MAX_SECONDS,
  });
}
