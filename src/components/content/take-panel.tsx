"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ClickTrack } from "@/lib/metronome/click-track";
import { resumeContext } from "@/lib/metronome/click-sound";
import { TakeError, type PracticeMode, type PracticePlayer, type TakeStart } from "@/lib/metronome/practice-player";
import { closeMic, listInputs, micProblem, openMic, savedInput, savedOffsetMs, saveInput, saveOffsetMs, type AudioInput } from "@/lib/recording/mic";
import { findMarker, measureOffset, OFFSET_LIMIT_MS, OFFSET_STEP_MS, takeWav, toOffsetMs } from "@/lib/recording/take-align";
import { likelyDelay, TakeCapture } from "@/lib/recording/take-capture";
import { addTake, deleteTake, listTakes, TAKES_KEPT, type Take } from "@/lib/recording/take-store";

const MAX_SECONDS = 180;
const SHORTEST_SECONDS = 0.5;
const TOO_QUIET = 0.01;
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
const loudest = (samples: Float32Array) => samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);

function describe(take: Take): string {
  const tempo = take.mode === "click" ? `${take.bpm} BPM click` : `${Math.round(take.speed * 100)}% speed`;
  return `${new Date(take.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${clock(take.seconds)} · ${tempo}`;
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
  const [message, setMessage] = useState<{ text: string; problem?: boolean } | null>(null);
  /** Whatever is using the microphone now, and how to drop it at once. */
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let gone = false;
    listTakes(owner).then((list) => {
      if (gone) return;
      const id = savedInput();
      setTakes(list);
      setInput(id);
      setOffsetMs(savedOffsetMs(id) ?? 0);
    }).catch(() => undefined);
    return () => {
      gone = true;
      cancelRef.current?.();
    };
  }, [owner]);

  const problem = (error: unknown) => setMessage({ text: error instanceof TakeError ? error.message : micProblem(error), problem: true });

  /** Opens the input, and shows the choice of inputs now that their names may be read. */
  const open = async (context: AudioContext) => {
    const stream = await openMic(input);
    const used = stream.getAudioTracks()[0]?.getSettings().deviceId ?? input;
    const list = await listInputs().catch(() => []);
    const offset = savedOffsetMs(used) ?? toOffsetMs(likelyDelay(context, stream));
    setInputs(list);
    setInput(used);
    saveInput(used);
    setOffsetMs(offset);
    return stream;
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
      stream = await open(context);
      await player.loadForTake(mode);
      if (cancelled) { closeMic(stream); return; }
      await resumeContext(context);
      capture = new TakeCapture(context, stream);
      await capture.start();
      if (cancelled) return;
      const taken = capture;
      const start = await player.startTake(() => {
        clearInterval(timer);
        cancelRef.current = null;
        void save(taken, stream, context, start);
      });
      onTakeStarted();
      setSeconds(start.at - context.currentTime > 0 ? -1 : 0);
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

  const save = async (capture: TakeCapture, stream: MediaStream | null, context: AudioContext, start: TakeStart) => {
    setPhase("saving");
    try {
      const { audio, type } = await capture.stop();
      closeMic(stream);
      const samples = (await context.decodeAudioData(audio.slice(0))).getChannelData(0);
      const marker = findMarker(samples, context.sampleRate);
      if (marker === null) throw new TakeError("This take could not be lined up with the beat, so it was not kept. Please record it again.");
      const startSeconds = marker + (start.at - capture.markerAt);
      const length = Math.min(MAX_SECONDS, samples.length / context.sampleRate - startSeconds);
      if (length < SHORTEST_SECONDS) {
        setMessage({ text: "Stopped before the first beat, so nothing was kept." });
        return;
      }
      const peak = loudest(samples.subarray(Math.round(startSeconds * context.sampleRate)));
      const { mode: takeMode, position, speed, bpm, feel } = start;
      try {
        setTakes(await addTake({ id: crypto.randomUUID(), owner, createdAt: Date.now(), audio, type, startSeconds, seconds: length, peak, mode: takeMode, position, speed, bpm, feel }));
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
        // Without automatic gain a bass can be quiet: bring it up beside the track.
        gain: Math.min(6, Math.max(1, 0.7 / Math.max(take.peak, 0.01))),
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

  const download = async (take: Take) => {
    const context = new OfflineAudioContext(1, 1, 48_000);
    const samples = (await context.decodeAudioData(take.audio.slice(0))).getChannelData(0);
    const url = URL.createObjectURL(new Blob([takeWav(samples, 48_000, take.startSeconds, take.seconds)], { type: "audio/wav" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} - my take.wav`;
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
    saveInput(id);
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
      stream = await open(context);
      const used = stream.getAudioTracks()[0]?.getSettings().deviceId ?? input;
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
      const { audio } = await capture.stop();
      const samples = (await context.decodeAudioData(audio)).getChannelData(0);
      const marker = findMarker(samples, context.sampleRate);
      const shift = (marker ?? 0) - capture.markerAt;
      const result = marker === null ? null : measureOffset(samples, context.sampleRate, notes.map((at) => at + shift));
      if (!result?.ok) {
        setMessage({ text: result?.reason === "uneven" ? "Those notes were not close enough to the clicks to measure. Please try again." : "We could not hear four clear notes. Check your input and try again.", problem: true });
      } else if (Math.abs(result.offsetSeconds) * 1000 > OFFSET_LIMIT_MS) {
        setMessage({ text: "The delay is too long to correct. Wireless headphones and speakers cause this: use a wire and try again.", problem: true });
      } else {
        const ms = toOffsetMs(result.offsetSeconds);
        setOffsetMs(ms);
        saveOffsetMs(used, ms);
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
        <p className="min-w-0 flex-1 basis-56 text-sm text-[var(--color-text-muted)]" role="status">{status ?? "Turn your amp on and put your phone or laptop near it. Wear wired headphones so the track stays out of your recording."}</p>
      </div>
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
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void download(take)}>Save a copy</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void remove(take)} onBlur={() => setConfirming(null)}>{confirming === take.id ? "Delete for good?" : "Delete"}</Button>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[var(--color-text-dim)]">Kept in this browser, never uploaded. Your last {TAKES_KEPT} takes of this drop stay here. Save a copy of any you want to keep or share.</p>
        </>
      ) : null}

      <details className="mt-3">
        <summary className="cursor-pointer py-3 text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]">Recording settings</summary>
        <fieldset disabled={busy} className="mt-2 min-w-0 space-y-4">
          <label className="block text-sm">
            <span className="text-[var(--color-text-muted)]">Input</span>
            {inputs.length > 0 ? (
              <select value={input} onChange={(event) => changeInput(event.target.value)} className="mt-1 block min-h-11 w-full max-w-md rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3">
                {inputs.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            ) : <span className="mt-1 block">You can choose after your first recording or calibration.</span>}
          </label>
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
