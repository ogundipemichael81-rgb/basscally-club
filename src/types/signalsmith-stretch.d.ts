declare module "signalsmith-stretch" {
  export type StretchChange = { output: number; active?: boolean; input?: number; rate?: number };
  export type StretchNode = AudioWorkletNode & {
    schedule(change: StretchChange): Promise<unknown>;
    addBuffers(channels: Float32Array[]): Promise<number>;
    latency(): Promise<number>;
  };
  type CreateStretch = {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
    /** Where the audio thread loads the library from. */
    moduleUrl?: string;
  };
  const createStretch: CreateStretch;
  export default createStretch;
}
