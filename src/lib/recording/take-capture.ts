const MODULE_URL = "/audio-engine/take-recorder.js";
const START_TIMEOUT_MS = 4000;
type Piece = { frame: number; mic: Float32Array; last: boolean };

export type Captured = {
  /** What the microphone or interface heard. */
  mic: Float32Array;
  /** Clock time of the first sample. */
  from: number;
  sampleRate: number;
};

/**
 * Records the input on the player's own audio clock. The input goes only to the recorder,
 * never to the speakers, so members do not hear themselves late.
 */
export class TakeCapture {
  private readonly context: AudioContext;
  private readonly source: MediaStreamAudioSourceNode;
  private node: AudioWorkletNode | null = null;
  private pieces: Piece[] = [];
  private onPiece: ((piece: Piece) => void) | null = null;

  constructor(context: AudioContext, stream: MediaStream) {
    this.context = context;
    this.source = context.createMediaStreamSource(stream);
  }

  /** Resolves once sound is coming in. */
  async start(): Promise<void> {
    await this.context.audioWorklet.addModule(MODULE_URL);
    const node = new AudioWorkletNode(this.context, "basscally-take-recorder", { numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    this.node = node;
    const first = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The recorder did not start.")), START_TIMEOUT_MS);
      node.port.onmessage = ({ data }: MessageEvent<Piece>) => {
        clearTimeout(timer);
        this.pieces.push(data);
        this.onPiece?.(data);
        resolve();
      };
    });
    this.source.connect(node);
    // Silent, but browsers only run what leads to the output.
    node.connect(this.context.destination);
    await first;
  }

  async stop(): Promise<Captured> {
    const { node } = this;
    if (node) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1000);
        this.onPiece = (piece) => { if (piece.last) { clearTimeout(timer); resolve(); } };
        node.port.postMessage("stop");
      });
    }
    this.disconnect();
    const pieces = this.pieces.filter((piece) => piece.mic.length > 0);
    const from = pieces[0]?.frame ?? 0;
    const end = pieces.at(-1);
    const length = end ? end.frame + end.mic.length - from : 0;
    const mic = new Float32Array(length);
    // Placed by their own time, so a gap stays a gap and nothing after it moves.
    for (const piece of pieces) mic.set(piece.mic, piece.frame - from);
    this.pieces = [];
    return { mic, from: from / this.context.sampleRate, sampleRate: this.context.sampleRate };
  }

  cancel() {
    this.node?.port.postMessage("stop");
    this.disconnect();
    this.pieces = [];
  }

  private disconnect() {
    this.source.disconnect();
    this.node?.disconnect();
  }
}

/** A guess at the delay before anything has been measured, from what the browser reports. */
export function likelyDelay(context: AudioContext, stream: MediaStream): number {
  const input = (stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined)?.latency ?? 0;
  return (context.outputLatency || context.baseLatency || 0) + input;
}
