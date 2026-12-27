import { closeMic, openMic, savedInput } from "../recording/mic";
import { TakeCapture } from "../recording/take-capture";
import { PracticeEngine } from "./practice-engine";
import { BEAT, centsFrom, makeWav, measureClicks, tick, tone, TONE_HZ } from "./sound-check-measure";

/**
 * Plays a test track through the real practice engine on this device, records what comes
 * out and measures it. The track has a tick on every beat, so any late click or skip shows.
 */
export type SoundCheckRow = {
  speed: number;
  clicks: number;
  /** The worst click against its beat. Positive is late. */
  worstClickMs: number;
  /** The furthest any beat strayed from even spacing: a skip or stutter shows here. */
  worstGapMs: number;
  /** 100 cents is one semitone. */
  pitchCents: number;
  passed: boolean;
};

const SPEEDS = [1, 0.5, 0.75, 1.25, 1.5] as const;
const LIMIT_MS = 20;
const LIMIT_CENTS = 10;
const BLOCK = 4096;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Recording = { track: Float32Array; clicks: Float32Array; sampleRate: number };

/** Must first be called from a tap. Records each speed in turn, switching while it plays. */
function startRecording(sample: (time: number) => number, beats: number[], secondsPerSpeed: number, onSpeed: () => void, withTake = false) {
  const blocks: [Float32Array, Float32Array][] = [];
  let context: AudioContext | undefined;
  let interrupted = false;
  const engine = new PracticeEngine({
    beats,
    onEnded: () => undefined,
    onInterrupted: () => { interrupted = true; },
    onOutputs: (ctx, track, clicks) => {
      context = ctx;
      const merger = ctx.createChannelMerger(2);
      const recorder = ctx.createScriptProcessor(BLOCK, 2, 2);
      track.connect(merger, 0, 0);
      clicks.connect(merger, 0, 1);
      merger.connect(recorder).connect(ctx.destination);
      recorder.onaudioprocess = (event) => {
        blocks.push([event.inputBuffer.getChannelData(0).slice(), event.inputBuffer.getChannelData(1).slice()]);
      };
    },
  });
  engine.unlock();
  return async (): Promise<Recording[]> => {
    let stream: MediaStream | null = null;
    let take: TakeCapture | null = null;
    try {
      if (!context) throw new Error("This browser has no Web Audio.");
      if (withTake) {
        stream = await openMic(savedInput());
        take = new TakeCapture(context, stream);
        await take.start();
      }
      const { sampleRate } = context;
      // Enough track for every speed in one pass.
      const length = SPEEDS.reduce((sum, speed) => sum + speed * (secondsPerSpeed + 1), 2);
      await engine.load(async () => makeWav(length, sample));
      const ranges: [number, number][] = [];
      for (const speed of SPEEDS) {
        onSpeed();
        if (engine.playing) engine.setRate(speed);
        else await engine.play(0, speed);
        await wait(700); // let the change land, and clear the recorder's own delay
        const from = blocks.length;
        await wait(secondsPerSpeed * 1000);
        ranges.push([from, blocks.length]);
      }
      if (interrupted) throw new Error("The sound was interrupted. Please run the check again.");
      return ranges.map(([from, to]) => {
        const part = blocks.slice(from, to);
        const join = (channel: 0 | 1) => {
          const out = new Float32Array(part.length * BLOCK);
          part.forEach((block, i) => out.set(block[channel], i * BLOCK));
          return out;
        };
        return { track: join(0), clicks: join(1), sampleRate };
      });
    } finally {
      take?.cancel();
      closeMic(stream);
      engine.dispose();
    }
  };
}

/** Call directly from the tap. `withTake` records from the microphone meanwhile, to see that it disturbs nothing. */
export async function runSoundCheck(onProgress: (percent: number) => void, withTake = false): Promise<SoundCheckRow[]> {
  let step = 0;
  const onSpeed = () => {
    onProgress(Math.round((step / (SPEEDS.length * 2)) * 100));
    step += 1;
  };
  const beats = Array.from({ length: 200 }, (_, i) => (i + 1) * BEAT);
  // Both are created inside the tap, or the browser keeps the second one silent.
  const recordTicks = startRecording(tick, beats, 3.5, onSpeed, withTake);
  const recordTone = startRecording(tone, [], 1.2, onSpeed, withTake);
  const ticks = await recordTicks();
  const tones = await recordTone();
  return SPEEDS.map((speed, i) => {
    const timing = measureClicks(ticks[i].track, ticks[i].clicks, ticks[i].sampleRate, speed);
    const pitchCents = centsFrom(tones[i].track, tones[i].sampleRate, TONE_HZ);
    const passed = timing.clicks >= 2 && Math.abs(timing.worstClickMs) <= LIMIT_MS && Math.abs(timing.worstGapMs) <= LIMIT_MS && Math.abs(pitchCents) <= LIMIT_CENTS;
    return { speed, ...timing, pitchCents, passed };
  });
}
