/**
 * Listens to the microphone during the count-in and says whether it can hear the clicks.
 * No browser features, so scripts/test-takes.mjs can run it.
 */
const CLICK_HZ = 1046.5;
/** Pitches either side of the click. A plucked string or a tap is as loud there; a click is not. */
const BESIDE_HZ = [420, 560, 720, 1450, 1700, 2000];
const WINDOW_SECONDS = 0.016;
const HOP_SECONDS = 0.002;
/** The furthest a click can arrive after it was played: wireless speakers are the slowest. */
const LATEST_SECONDS = 0.45;
/** Hops either side that still count as the same delay. */
const SAME = 3;
const CLICKS_NEEDED = 3;
/** Far below what can be heard beside a bass. */
const FAINTEST = 0.0006;
const ABOVE_ROOM = 4;
const ABOVE_BESIDE = 2.4;

type Probe = { cos: Float32Array; sin: Float32Array };

export class ClickEar {
  private readonly rate: number;
  private readonly probes: Probe[];
  private readonly window: number;
  private readonly hop: number;
  /** Clock time of the first hop, then one loudness per hop for the click and for its neighbours. */
  private from: number | null = null;
  private readonly tone: number[] = [];
  private readonly beside: number[] = [];

  constructor(sampleRate: number) {
    this.rate = sampleRate;
    this.window = Math.round(WINDOW_SECONDS * sampleRate);
    this.hop = Math.round(HOP_SECONDS * sampleRate);
    this.probes = [CLICK_HZ, ...BESIDE_HZ].map((hz) => {
      const cos = new Float32Array(this.window);
      const sin = new Float32Array(this.window);
      let sum = 0;
      for (let i = 0; i < this.window; i += 1) {
        // The shape of the click itself: a quick rise, then a quick fall.
        const shape = Math.min(1, i / (0.002 * sampleRate)) * Math.exp(-i / (0.004 * sampleRate));
        sum += shape * shape;
        cos[i] = shape * Math.cos((2 * Math.PI * hz * i) / sampleRate);
        sin[i] = shape * Math.sin((2 * Math.PI * hz * i) / sampleRate);
      }
      for (let i = 0; i < this.window; i += 1) { cos[i] *= 2 / sum; sin[i] *= 2 / sum; }
      return { cos, sin };
    });
  }

  /** The latest sound from the input, ending at clock time `until`. Overlaps with earlier calls are skipped. */
  hear(samples: Float32Array, until: number) {
    const begins = until - samples.length / this.rate;
    this.from ??= begins;
    for (;;) {
      const at = Math.round((this.from + (this.tone.length * this.hop) / this.rate - begins) * this.rate);
      if (at + this.window > samples.length) return;
      // The page was too busy to listen for a moment: nothing is known about that part.
      const levels = at < 0 ? this.probes.map(() => 0) : this.probes.map((probe) => this.level(samples, at, probe));
      this.tone.push(levels[0]);
      this.beside.push(levels.slice(1).reduce((sum, level) => sum + level, 0) / BESIDE_HZ.length);
    }
  }

  private level(samples: Float32Array, at: number, { cos, sin }: Probe) {
    let a = 0;
    let b = 0;
    for (let i = 0; i < this.window; i += 1) {
      a += samples[at + i] * cos[i];
      b += samples[at + i] * sin[i];
    }
    return Math.hypot(a, b);
  }

  /** True once at least three clicks have arrived, all equally late. */
  hearsClicks(clicksAt: readonly number[]): boolean {
    if (this.from === null) return false;
    const { tone, beside } = this;
    const room = [...tone].sort((a, b) => a - b)[tone.length >> 1] ?? 0;
    const least = Math.max(FAINTEST, room * ABOVE_ROOM);
    const isClick = (index: number) => {
      let loudest = 0;
      let around = 0;
      for (let i = Math.max(0, index - SAME); i <= Math.min(tone.length - 1, index + SAME); i += 1) {
        loudest = Math.max(loudest, tone[i]);
        around = Math.max(around, beside[i]);
      }
      return loudest >= least && loudest >= around * ABOVE_BESIDE;
    };
    const places = clicksAt.map((at) => Math.round(((at - this.from!) * this.rate) / this.hop));
    for (let late = 0; late <= LATEST_SECONDS / HOP_SECONDS; late += 1) if (places.filter((place) => isClick(place + late)).length >= CLICKS_NEEDED) return true;
    return false;
  }
}
