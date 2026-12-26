/**
 * The metronome builder saves a compact MP3 of each WAV upload beside it, named after that
 * exact upload. A replaced upload has a new eTag, so an old copy is never picked.
 */
export type StoredFile = { name: string; metadata?: { eTag?: string } | null };

export function splitObjectPath(objectPath: string): { folder: string; name: string } {
  const slash = objectPath.lastIndexOf("/");
  return { folder: objectPath.slice(0, Math.max(0, slash)), name: objectPath.slice(slash + 1) };
}

/** The file to play: the compact copy when it exists, otherwise the upload itself. */
export function choosePlaybackPath(objectPath: string, files: readonly StoredFile[]): string {
  const { folder, name } = splitObjectPath(objectPath);
  const etag = files.find((file) => file.name === name)?.metadata?.eTag?.replaceAll('"', "");
  if (!etag) return objectPath;
  const copy = `playback-${etag}.mp3`;
  return files.some((file) => file.name === copy) ? `${folder}/${copy}` : objectPath;
}
