import { Fft } from "./fft";
import { CLEAN_FFT_SIZE, cleanTake } from "./take-clean";

self.onmessage = ({ data }: MessageEvent<{ mic: Float32Array; sent: Float32Array; sampleRate: number }>) => {
  self.postMessage(cleanTake(new Fft(CLEAN_FFT_SIZE), data.mic, data.sent, data.sampleRate));
};
