import "server-only";

import {
  AUDIO_STORAGE_BUCKET,
  SIGNED_URL_EXPIRY_SECONDS,
} from "@/lib/constants";
import { storageObjectPath } from "@/lib/storage/audio-path";
import { choosePlaybackPath, splitObjectPath } from "@/lib/storage/playback-copy";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMemberSession } from "@/lib/subscriptions/member-session";
import {
  hasSupabaseServiceRole,
  isSupabaseClientConfigured,
} from "@/lib/env";

export type PreviewAccessResult =
  | {
      ok: true;
      url: string;
      expiresIn: number;
      gated: boolean;
      previewSeconds: number | null;
    }
  | { ok: false; status: number; error: string };

export async function createPreviewAccess(
  contentId: string,
): Promise<PreviewAccessResult> {
  if (!isSupabaseClientConfigured() || !hasSupabaseServiceRole()) {
    return {
      ok: false,
      status: 503,
      error: "Preview playback is not configured yet.",
    };
  }

  const admin = createAdminClient();

  const { data: content, error: contentError } = await admin
    .from("content")
    .select("id, status, audio_storage_key, is_free_preview")
    .eq("id", contentId)
    .maybeSingle();

  if (contentError || !content) {
    return { ok: false, status: 404, error: "Track not found." };
  }

  if (content.status !== "published") {
    return { ok: false, status: 403, error: "This track is not available yet." };
  }

  if (!content.audio_storage_key) {
    return { ok: false, status: 404, error: "Audio preview is not available." };
  }

  const session = await getMemberSession();
  const hasFullAccess = Boolean(session?.hasAccess);

  if (!hasFullAccess && !content.is_free_preview) {
    return { ok: false, status: 401, error: "Sign in or create a free account to play this drop." };
  }

  const uploadPath = storageObjectPath(
    content.audio_storage_key,
    AUDIO_STORAGE_BUCKET,
  );
  // If the folder cannot be read, the upload itself still plays.
  const { data: files } = await admin.storage
    .from(AUDIO_STORAGE_BUCKET)
    .list(splitObjectPath(uploadPath).folder);
  const objectPath = choosePlaybackPath(uploadPath, files ?? []);

  const { data: signed, error: signError } = await admin.storage
    .from(AUDIO_STORAGE_BUCKET)
    .createSignedUrl(objectPath, SIGNED_URL_EXPIRY_SECONDS);

  if (signError || !signed?.signedUrl) {
    return {
      ok: false,
      status: 502,
      error: "Could not load preview audio.",
    };
  }

  return {
    ok: true,
    url: signed.signedUrl,
    expiresIn: SIGNED_URL_EXPIRY_SECONDS,
    // Past the check above, this is a member or the free sample: both play in full.
    gated: false,
    previewSeconds: null,
  };
}
