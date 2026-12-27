"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ClickTrack } from "@/lib/metronome/click-track";
import { mixClick, resumeContext } from "@/lib/metronome/click-sound";
import { TakeError, type PracticeMode, type PracticePlayer, type TakeStart } from "@/lib/metronome/practice-player";
import { closeMic, listInputs, micProblem, openMic, savedInput, savedInputName, savedOffsetMs, saveInput, saveOffsetMs, type AudioInput } from "@/lib/recording/mic";
import { measureOffset, OFFSET_LIMIT_MS, OFFSET_STEP_MS, takeWav, toOffsetMs } from "@/lib/recording/take-align";
import { Fft } from "@/lib/recording/fft";
import { CLEAN_FFT_SIZE, cleanTake, type Cleaned } from "@/lib/recording/take-clean";
import { likelyDelay, TakeCapture, type Captured } from "@/lib/recording/take-capture";
import { addTake, deleteTake, listTakes, TAKES_KEPT, type Take } from "@/lib/recording/take-store";

const MAX_SECONDS = 180;
const SHORTEST_SECONDS = 0.5;
const TOO_QUIET = 0.01;
/** Kept before the start of a take, so its timing can still be moved. */
const LEAD_SECONDS = 0.25;
const CALIBRATION_BPM = 90;
const CALIBRATION_NOTES = 4;
const LABEL = "font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]";
const BACKING: Record<PracticeMode, string> = { track: "Me + track", both: "Me + track and click", click: "Me + click" };

type Phase = "idle" | "starting" | "recording" | "saving" | "calibrating";
type Props = {
  contentId: string;
  memberId: string;
  title: string;
  mode: PracticeMode;
  /** The track or clicks are still loading. */
  disabled: boolean;
  getPlayer: () => PracticePlayer | null;
  /** Speed, mode and position must not change during a take. */
  onLock: (locked: boolean) => void;
  onTakeStarted: () => void;
};

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
/** Without automatic gain a bass can be quiet: bring it up beside the click. */
const playbackGain = (take: Take) => Math.min(6, Math.max(1, 0.7 / Math.max(take.peak, 0.01)));
const loudest = (samples: Float32Array) => samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);

function describe(take: Take): string {
  const tempo = take.mode === "click" ? `${take.bpm} BPM click` : `${Math.round(take.speed * 100)}% speed`;
  return `${new Date(take.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${clock(take.seconds)} · ${tempo}`;
}

/** Takes the speaker's sound out of the recording, away from the page so it does not freeze. */
function clean({ mic, sent, sampleRate }: Captured): Promise<Cleaned> {
  return new Promise<Cleaned>((resolve, reject) => {
    const worker = new Worker(new URL("../../lib/recording/clean-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Cleaned>) => { worker.terminate(); resolve(data); };
    worker.onerror = () => { worker.terminate(); reject(new Error("The worker did not start.")); };
    worker.postMessage({ mic, sent, sampleRate });
  }).catch(() => cleanTake(new Fft(CLEAN_FFT_SIZE), mic, sent, sampleRate));
}

/** Record yourself and listen back. Everything stays in this browser: nothing here uses the network. */
export function TakePanel({ contentId, memberId, title, mode, disabled, getPlayer, onLock, onTakeStarted }: Props) {
  const owner = `${memberId}:${contentId}`;
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [takes, setTakes] = useState<Take[]>([]);
  const [listening, setListening] = useState<{ id: string; backing: boolean } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [inputs, setInputs] = useState<AudioInput[]>([]);
  const [input, setInput] = useState("");
  const [offsetMs, setOffsetMs] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; problem?: boolean } | null>(null);
  /** Whatever is using the microphone now, and how to drop it at once. */
  const cancelRef = useRef<(() => void) | null>(null);

  /** Shows the inputs there are now, on the one the member picked if it is plugged in. */
  const showInputs = async (used?: string) => {
    const list = await listInputs().catch(() => []);
    const has = (id: string | undefined) => list.some((item) => item.id === id);
    const picked = savedInput();
    const id = used !== undefined && has(used) ? used : has(picked) ? picked : (list[0]?.id ?? picked);
    setInputs(list);
    setInput(id);
    return id;
  };

  useEffect(() => {
    const refresh = () => {
      if (!cancelRef.current) void showInputs().then((id) => setOffsetMs(savedOffsetMs(id) ?? 0));
    };
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, []);

  useEffect(() => {
    let gone = false;
    listTakes(owner).then((list) => {
      if (!gone) setTakes(list);
    }).catch(() => undefined);
    return () => {
      gone = true;
      cancelRef.current?.();
    };
  }, [owner]);

  const problem = (error: unknown) => setMessage({ text: error instanceof TakeError ? error.message : micProblem(error), problem: true });

  /** Opens the input, and shows the choice of inputs now that their names may be read. */
  const open = async (context: AudioContext) => {
    const stream = await openMic(savedInput());
    const used = stream.getAudioTracks()[0]?.getSettings().deviceId ?? savedInput();
    await showInputs(used);
    const offset = savedOffsetMs(used) ?? toOffsetMs(likelyDelay(context, stream));
    setOffsetMs(offset);
    return { stream, used };
  };

  // The audio clock is opened before any await, so the browser still counts it as the tap.
  const record = async () => {
    const player = getPlayer();
    if (!player || phase !== "idle") return;
    let stream: MediaStream | null = null;
    let capture: TakeCapture | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    const release = () => {
      clearInterval(timer);
      capture?.cancel();
      closeMic(stream);
      cancelRef.current = null;
    };
    cancelRef.current = () => { cancelled = true; release(); };
    setMessage(null);
    setPhase("starting");
    onLock(true);
    try {
      player.pause();
      const context = player.openTakeClock();
      const opened = await open(context);
      ({ stream } = opened);
      await player.loadForTake(mode);
      if (cancelled) { closeMic(stream); return; }
      await resumeContext(context);
      capture = new TakeCapture(context, stream);
      await capture.start();
      if (cancelled) return;
      const taken = capture;
      const start = await player.startTake(taken.guide, () => {
        clearInterval(timer);
        cancelRef.current = null;
        // The browser's own figure for the delay is only settled once sound has been running.
        if (savedOffsetMs(opened.used) === null) setOffsetMs(toOffsetMs(likelyDelay(context, opened.stream)));
        void save(taken, stream, start, opened.used);
      });
      onTakeStarted();
      setSeconds(Math.min(0, context.currentTime - start.at + 0.3));
      setPhase("recording");
      timer = setInterval(() => {
        const passed = context.currentTime - start.at;
        setSeconds(passed);
        if (passed >= MAX_SECONDS) player.pause();
      }, 200);
    } catch (error) {
      if (cancelled) return;
      release();
      problem(error);
      setPhase("idle");
      onLock(false);
    }
  };

  const save = async (capture: TakeCapture, stream: MediaStream | null, start: TakeStart, used: string) => {
    setPhase("saving");
    try {
      const captured = await capture.stop();
      closeMic(stream);
      const { sampleRate } = captured;
      const first = start.at - captured.from;
      const length = Math.min(MAX_SECONDS, captured.mic.length / sampleRate - first);
      if (length < SHORTEST_SECONDS) {
        setMessage({ text: "Stopped before the first beat, so nothing was kept." });
        return;
      }
      const { samples, heard, delaySeconds } = await clean(captured);
      if (heard) {
        // The microphone heard the speaker, so the delay is known exactly: no need to calibrate.
        const ms = toOffsetMs(delaySeconds);
        setOffsetMs(ms);
        saveOffsetMs(used, ms);
      }
      const startSeconds = Math.min(LEAD_SECONDS, first);
      const audio = takeWav(samples, sampleRate, first - startSeconds, startSeconds + length);
      const peak = loudest(samples.subarray(Math.round(first * sampleRate)));
      const { mode: takeMode, position, speed, bpm, feel } = start;
      try {
        setTakes(await addTake({ id: crypto.randomUUID(), owner, createdAt: Date.now(), audio, type: "audio/wav", startSeconds, seconds: length, peak, mode: takeMode, position, speed, bpm, feel }));
      } catch {
        throw new TakeError("This browser could not save the take. Free some space, or leave private browsing, and try again.");
      }
      if (peak < TOO_QUIET) setMessage({ text: "We could hardly hear you. Check that the right input is chosen and turned up.", problem: true });
    } catch (error) {
      problem(error);
    } finally {
      closeMic(stream);
      setPhase("idle");
      onLock(false);
    }
  };

  const listen = async (take: Take, backing: boolean) => {
    const player = getPlayer();
    if (!player) return;
    if (listening?.id === take.id && listening.backing === backing) {
      player.stopTakePlayback();
      setListening(null);
      return;
    }
    setMessage(null);
    try {
      const playing = player.playTake(take, {
        backing,
        gain: playbackGain(take),
        offsetSeconds: offsetMs / 1000,
        decode: (context) => context.decodeAudioData(take.audio.slice(0)),
        onOver: () => setListening(null),
      });
      setListening({ id: take.id, backing });
      await playing;
    } catch {
      setListening(null);
      setMessage({ text: "This take could not be played. Please try again.", problem: true });
    }
  };

  const download = async (take: Take, withClick: boolean) => {
    setSaving(null);
    const context = new OfflineAudioContext(1, 1, 48_000);
    const samples = (await context.decodeAudioData(take.audio.slice(0))).getChannelData(0);
    let wav: ArrayBuffer;
    if (withClick) {
      const from = Math.round((take.startSeconds + offsetMs / 1000) * 48_000);
      const mix = Float32Array.from({ length: Math.min(samples.length - from, Math.round(take.seconds * 48_000)) }, (_, i) => (samples[from + i] ?? 0) * playbackGain(take));
      for (const at of getPlayer()?.clicksDuring(take, take.seconds) ?? []) mixClick(mix, 48_000, at);
      wav = takeWav(mix, 48_000, 0, take.seconds);
    } else {
      wav = takeWav(samples, 48_000, take.startSeconds + offsetMs / 1000, take.seconds);
    }
    const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} - my take${withClick ? " with click" : ""}.wav`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const remove = async (take: Take) => {
    if (confirming !== take.id) {
      setConfirming(take.id);
      return;
    }
    setConfirming(null);
    if (listening?.id === take.id) getPlayer()?.stopTakePlayback();
    await deleteTake(take.id).catch(() => undefined);
    setTakes(await listTakes(owner).catch(() => []));
  };

  const changeInput = (id: string) => {
    setInput(id);
    saveInput(inputs.find((item) => item.id === id) ?? { id, label: "" });
    setOffsetMs(savedOffsetMs(id) ?? 0);
  };

  const changeOffset = (ms: number) => {
    setOffsetMs(ms);
    saveOffsetMs(input, ms);
    getPlayer()?.setTakeOffset(ms / 1000);
  };

  const calibrate = async () => {
    if (phase !== "idle") return;
    getPlayer()?.pause();
    let stream: MediaStream | null = null;
    let capture: TakeCapture | null = null;
    let cancelled = false;
    let stopEarly: (() => void) | undefined;
    const clicks = new ClickTrack({ onInterrupted: () => stopEarly?.() });
    const release = () => {
      capture?.cancel();
      closeMic(stream);
      clicks.dispose();
      cancelRef.current = null;
    };
    cancelRef.current = () => { cancelled = true; release(); stopEarly?.(); };
    setMessage({ text: "Four clicks to count you in, then play one short note on each of the next four." });
    setPhase("calibrating");
    onLock(true);
    try {
      const context = clicks.open();
      const opened = await open(context);
      ({ stream } = opened);
      await resumeContext(context);
      capture = new TakeCapture(context, stream);
      await capture.start();
      const beat = 60 / CALIBRATION_BPM;
      const first = await clicks.start(CALIBRATION_BPM);
      const notes = Array.from({ length: CALIBRATION_NOTES }, (_, i) => first + (CALIBRATION_NOTES + i) * beat);
      await new Promise<void>((resolve) => {
        stopEarly = resolve;
        setTimeout(resolve, (notes.at(-1)! + beat * 0.85 - context.currentTime) * 1000);
      });
      if (cancelled) return;
      clicks.stop();
      const { mic, from, sampleRate } = await capture.stop();
      const result = measureOffset(mic, sampleRate, notes.map((at) => at - from));
      if (!result.ok) {
        setMessage({ text: result.reason === "uneven" ? "Those notes were not close enough to the clicks to measure. Please try again." : "We could not hear four clear notes. Check your input and try again.", problem: true });
      } else if (Math.abs(result.offsetSeconds) * 1000 > OFFSET_LIMIT_MS) {
        setMessage({ text: "The delay is too long to correct. Wireless headphones and speakers cause this: use a wire and try again.", problem: true });
      } else {
        const ms = toOffsetMs(result.offsetSeconds);
        setOffsetMs(ms);
        saveOffsetMs(opened.used, ms);
        setMessage({ text: `Timing set to ${ms} ms for this input.` });
      }
    } catch (error) {
      if (!cancelled) problem(error);
    } finally {
      if (!cancelled) release();
      setPhase("idle");
      onLock(false);
    }
  };

  const busy = phase !== "idle";
  const status = phase === "starting" ? "Getting ready…" : phase === "saving" ? "Saving your take…" : phase === "recording" ? (seconds < 0 ? "Counting in…" : `Recording ${clock(seconds)} of ${clock(MAX_SECONDS)}`) : null;

  return (
    <section aria-label="Record yourself" className="mt-6 border-t border-[var(--color-border)] pt-5">
      <h3 className={LABEL}>Record yourself <span className="ml-2 rounded-full border border-[var(--color-border-strong)] px-2 py-0.5 text-[var(--color-text-muted)]">Beta</span></h3>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" size="sm" variant={phase === "recording" ? "primary" : "secondary"} className="min-w-[7rem]" disabled={phase === "recording" ? false : busy || disabled} onClick={() => (phase === "recording" ? getPlayer()?.pause() : void record())}>
          {phase === "recording" ? "Stop" : "Record"}
        </Button>
        <label className="flex min-w-0 flex-1 basis-40 items-center gap-2 text-sm sm:max-w-sm">
          <span className="text-[var(--color-text-muted)]">Mic</span>
          <select value={input} disabled={busy || inputs.length === 0} onChange={(event) => changeInput(event.target.value)} className="min-h-11 w-full min-w-0 flex-1 truncate rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3">
            {inputs.length > 0 ? inputs.map((item) => <option key={item.id} value={item.id}>{item.label}</option>) : <option value={input}>{(input && savedInputName()) || "Default microphone"}</option>}
          </select>
        </label>
      </div>
      <p className="mt-2 text-sm text-[var(--color-text-muted)]" role="status">{phase === "recording" ? <span aria-hidden="true" className="mr-2 inline-block size-3 rounded-full bg-[var(--color-success)] align-[-1px]" /> : null}{status ?? "Turn your amp on and put your phone or laptop near it. Wear wired headphones so the track stays out of your recording."}</p>
      {message ? <p className={`mt-3 text-sm ${message.problem ? "text-[var(--color-warning)]" : "text-[var(--color-text-muted)]"}`} role={message.problem ? "alert" : "status"}>{message.text}</p> : null}

      {takes.length > 0 ? (
        <>
          <ul className="mt-4 space-y-3">
            {takes.map((take) => (
              <li key={take.id} className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-3">
                <p className="text-sm">{describe(take)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[false, true].map((backing) => {
                    const on = listening?.id === take.id && listening.backing === backing;
                    return <Button key={String(backing)} type="button" size="sm" variant={on ? "primary" : "secondary"} disabled={busy} aria-pressed={on} onClick={() => void listen(take, backing)}>{on ? "Stop" : backing ? BACKING[take.mode] : "Me only"}</Button>;
                  })}
                  <Button type="button" size="sm" variant="ghost" disabled={busy} aria-expanded={saving === take.id} onClick={() => setSaving(saving === take.id ? null : take.id)}>Save a copy</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void remove(take)} onBlur={() => setConfirming(null)}>{confirming === take.id ? "Delete for good?" : "Delete"}</Button>
                </div>
                {saving === take.id ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-[var(--color-text-muted)]">Save</span>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void download(take, false)}>Just me</Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void download(take, true)}>Me + click</Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[var(--color-text-dim)]">Kept in this browser, never uploaded. Your last {TAKES_KEPT} takes of this drop stay here. Save a copy of any you want to keep or share.</p>
        </>
      ) : null}

      <details className="mt-3">
        <summary className="cursor-pointer py-3 text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]">Recording settings</summary>
        <fieldset disabled={busy} className="mt-2 min-w-0 space-y-4">
          <div>
            <label htmlFor={`offset-${contentId}`} className="flex max-w-md justify-between gap-4 text-sm"><span className="text-[var(--color-text-muted)]">Timing: move your take</span><span className="tabular-nums">{offsetMs} ms {offsetMs < 0 ? "later" : "earlier"}</span></label>
            <input id={`offset-${contentId}`} type="range" min={-OFFSET_LIMIT_MS} max={OFFSET_LIMIT_MS} step={OFFSET_STEP_MS} value={offsetMs} onChange={(event) => changeOffset(Number(event.target.value))} className="mt-2 h-11 w-full max-w-md cursor-pointer accent-[var(--color-brand)]" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => void calibrate()}>Calibrate</Button>
            <p className="min-w-0 flex-1 basis-56 text-sm text-[var(--color-text-muted)]">If your takes sound early or late, play four notes on the click and we will set the timing.</p>
          </div>
        </fieldset>
      </details>
    </section>
  );
}
