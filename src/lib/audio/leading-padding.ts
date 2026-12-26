/** Silence an MP3 encoder and decoder add at the start: 576 + 529 samples. */
const MP3_PADDING_SECONDS = 1105 / 44_100;
const TOLERANCE_SECONDS = 0.015;

/**
 * Browsers differ on whether they remove that silence. The beats were measured without it,
 * so a decoded track that is longer than it should be starts late by this much.
 */
export function leadingPaddingSeconds(decodedSeconds: number, trueSeconds: number | undefined): number {
  if (!trueSeconds || !(decodedSeconds - trueSeconds > TOLERANCE_SECONDS)) return 0;
  return Math.min(MP3_PADDING_SECONDS, decodedSeconds - trueSeconds);
}

export function trimStart(context: BaseAudioContext, buffer: AudioBuffer, seconds: number): AudioBuffer {
  const skip = Math.round(seconds * buffer.sampleRate);
  if (skip <= 0 || skip >= buffer.length) return buffer;
  const trimmed = context.createBuffer(buffer.numberOfChannels, buffer.length - skip, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) trimmed.copyToChannel(buffer.getChannelData(c).subarray(skip), c);
  return trimmed;
}
