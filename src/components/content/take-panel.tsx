"use client";

import { useEffect, useRef, useState } from "react";
import { BeatLight } from "@/components/content/beat-light";
import { Button } from "@/components/ui/button";
import { ClickTrack } from "@/lib/metronome/click-track";
import { mixClick, resumeContext } from "@/lib/metronome/click-sound";
import { TakeError, type PracticeMode, type PracticePlayer, type TakeStart } from "@/lib/metronome/practice-player";
import { closeMic, listInputs, micProblem, openMic, savedInput, savedInputName, savedOffsetMs, saveInput, saveOffsetMs, type AudioInput } from "@/lib/recording/mic";
import { findMarker, measureOffset, OFFSET_LIMIT_MS, OFFSET_STEP_MS, takeWav, toOffsetMs } from "@/lib/recording/take-align";
import { likelyDelay, TakeCapture } from "@/lib/recording/take-capture";
import { addTake, deleteTake, listTakes, TAKES_KEPT, type Take } from "@/lib/recording/take-store";

const MAX_SECONDS = 180;
const SHORTEST_SECONDS = 0.5;
const TOO_QUIET = 0.01;
const LISTEN_MS = 80;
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
  /** The beat to follow by eye while recording. `silent` once the sound had to be turned off. */
  const [light, setLight] = useState<{ context: AudioContext; beats: number[]; silent: boolean } | null>(null);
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
    let ear: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    // The click is only a guide: if the microphone can hear it, the beat is shown instead.
    const goSilent = () => {
      clearInterval(ear);
      player.silenceTake();
      setLight((shown) => shown && { ...shown, silent: true });
    };
    // Headphones pulled out mid-take: the sound would move to the speaker.
    let plugged = "";
    const devices = async () => (await navigator.mediaDevices.enumerateDevices()).map((device) => device.kind + device.label).sort().join();
    const replugged = () => void devices().then((now) => { if (now !== plugged) goSilent(); });
    const quiet = () => {
      clearInterval(timer);
      clearInterval(ear);
      navigator.mediaDevices.removeEventListener?.("devicechange", replugged);
      setLight(null);
    };
    const release = () => {
      quiet();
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
      ({ stream } = await open(context));
      await player.loadForTake(mode);
      if (cancelled) { closeMic(stream); return; }
      await resumeContext(context);
      capture = new TakeCapture(context, stream);
      plugged = await devices();
      await capture.start();
      if (cancelled) return;
      const taken = capture;
      const start = await player.startTake(() => {
        quiet();
        cancelRef.current = null;
        void save(taken, stream, context, start);
      });
      onTakeStarted();
      setLight({ context, beats: [...start.countAt, ...player.clicksDuring(start, MAX_SECONDS).map((at) => start.at + at)], silent: false });
      ear = setInterval(() => {
        if (context.currentTime >= start.at) clearInterval(ear);
        else if (taken.hearsClicks(start.countAt)) goSilent();
      }, LISTEN_MS);
      navigator.mediaDevices.addEventListener?.("devicechange", replugged);
      setSeconds(-1);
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
      wav = takeWav(samples, 48_000, take.startSeconds, take.seconds);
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
      {light && (light.silent || seconds < 0) ? (
        <div className="mt-3">
          <BeatLight context={light.context} beats={light.beats} large={light.silent} />
          {light.silent ? <p className="mt-2 text-sm" role="status">Your mic can hear the click, so the sound is off to keep it out of your take. Follow the light.</p> : null}
        </div>
      ) : null}
      <p className="mt-2 text-sm text-[var(--color-text-muted)]" role="status">{status ?? "Turn your amp on and put your phone or laptop near it. Wear wired headphones so the track stays out of your recording."}</p>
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
