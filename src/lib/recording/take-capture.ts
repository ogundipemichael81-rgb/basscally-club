import { ClickEar } from "./click-ear";
import { MARKER_SECONDS, markerSamples } from "./take-align";

const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
const START_TIMEOUT_MS = 4000;

/**
 * Records the input through the player's own audio clock. The input goes only to the
 * recorder, never to the speakers, so members do not hear themselves late.
 */
export class TakeCapture {
  /** Clock time of the marker that was put into the recording. */
  markerAt = 0;
  private readonly context: AudioContext;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly tap: AnalyserNode;
  private readonly ear: ClickEar;
  private readonly heard: Float32Array<ArrayBuffer>;
  private readonly gate: GainNode;
  private readonly output: MediaStreamAudioDestinationNode;
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];

  constructor(context: AudioContext, stream: MediaStream) {
    this.context = context;
    this.source = context.createMediaStreamSource(stream);
    this.tap = context.createAnalyser();
    this.tap.fftSize = 32_768;
    this.heard = new Float32Array(this.tap.fftSize);
    this.ear = new ClickEar(context.sampleRate);
    this.gate = context.createGain();
    this.gate.gain.value = 0;
    this.output = context.createMediaStreamDestination();
    this.output.channelCount = 1;
    this.source.connect(this.tap).connect(this.gate).connect(this.output);
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    this.recorder = new MediaRecorder(this.output.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 128_000 });
    this.recorder.ondataavailable = (event) => { if (event.data.size > 0) this.chunks.push(event.data); };
  }

  /** Resolves once the recorder is running and the marker is safely in. */
  async start(): Promise<void> {
    const { context, recorder } = this;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The recorder did not start.")), START_TIMEOUT_MS);
      recorder.onstart = () => { clearTimeout(timer); resolve(); };
      recorder.onerror = () => { clearTimeout(timer); reject(new Error("The recorder failed.")); };
      recorder.start();
    });
    const samples = markerSamples(context.sampleRate);
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    const marker = context.createBufferSource();
    marker.buffer = buffer;
    marker.connect(this.output);
    this.markerAt = context.currentTime + 0.12;
    marker.start(this.markerAt);
    const openAt = this.markerAt + MARKER_SECONDS + 0.02;
    this.gate.gain.setValueAtTime(0, openAt);
    this.gate.gain.linearRampToValueAtTime(1, openAt + 0.005);
    await new Promise((resolve) => setTimeout(resolve, (openAt - context.currentTime) * 1000 + 10));
  }

  /** Whether the input is picking up these count-in clicks. Ask every tenth of a second or so. */
  hearsClicks(clicksAt: readonly number[]): boolean {
    this.tap.getFloatTimeDomainData(this.heard);
    this.ear.hear(this.heard, this.context.currentTime);
    return this.ear.hearsClicks(clicksAt);
  }

  async stop(): Promise<{ audio: ArrayBuffer; type: string }> {
    const { recorder } = this;
    if (recorder.state !== "inactive") {
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.stop();
      await stopped;
    }
    this.disconnect();
    return { audio: await new Blob(this.chunks).arrayBuffer(), type: recorder.mimeType };
  }

  cancel() {
    this.recorder.ondataavailable = null;
    if (this.recorder.state !== "inactive") this.recorder.stop();
    this.disconnect();
  }

  private disconnect() {
    this.source.disconnect();
    this.tap.disconnect();
    this.gate.disconnect();
  }
}

/** A guess at the delay before anything has been calibrated, from what the browser reports. */
export function likelyDelay(context: AudioContext, stream: MediaStream): number {
  const input = (stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined)?.latency ?? 0;
  return (context.outputLatency || context.baseLatency || 0) + input;
}
