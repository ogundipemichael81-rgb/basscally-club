export type CanonicalAudioMimeType = "audio/mpeg" | "audio/wav";

export function audioExtension(filename: string): "mp3" | "wav" | null {
  const extension = filename.split(".").pop()?.toLowerCase();
  return extension === "mp3" || extension === "wav" ? extension : null;
}

export function canonicalAudioMimeType(filename: string): CanonicalAudioMimeType | null {
  const extension = audioExtension(filename);
  if (extension === "mp3") return "audio/mpeg";
  if (extension === "wav") return "audio/wav";
  return null;
}

export function browserMimeMatchesAudioExtension(filename: string, browserMime: string | null): boolean {
  if (!browserMime) return true;
  const extension = audioExtension(filename);
  const normalized = browserMime.toLowerCase();
  if (extension === "mp3") return normalized === "audio/mpeg" || normalized === "audio/mp3";
  if (extension === "wav") return normalized === "audio/wav" || normalized === "audio/x-wav" || normalized === "audio/wave";
  return false;
}

/**
 * The file name to store, by what the file really is: exports are often WAV data under an
 * .mp3 name. Throws for formats that cannot be used; an unrecognised start keeps its name.
 */
export function trueAudioFilename(filename: string, head: Uint8Array): string {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  const renamed = (extension: "mp3" | "wav") => `${filename.replace(/\.[^.]*$/, "")}.${extension}`;
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return renamed("wav");
  if (ascii(0, 3) === "ID3") return renamed("mp3");
  const other = ascii(4, 8) === "ftyp" ? "an M4A or video file" : ascii(0, 4) === "fLaC" ? "a FLAC file" : ascii(0, 4) === "OggS" ? "an OGG file" : ascii(0, 4) === "FORM" ? "an AIFF file" : null;
  if (other) throw new Error(`This is ${other}. Please export it as MP3 or WAV.`);
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return renamed("mp3");
  return filename;
}
