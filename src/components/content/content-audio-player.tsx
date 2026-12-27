"use client";

import { useEffect, useRef, useState } from "react";
import { WhatsAppCommunityCard } from "@/components/community/whatsapp-community-card";
import { TakePanel } from "@/components/content/take-panel";
import { TempoControl } from "@/components/content/tempo-control";
import { CheckInCard } from "@/components/practice/check-in-card";
import { Button } from "@/components/ui/button";
import { trackAnalyticsEvent } from "@/lib/analytics/client-events";
import { AudioLinkError, DropAudioSession, LINK_TIMEOUT_MS, type AudioLink, type DropAudioState } from "@/lib/audio/drop-audio-session";
import { downloadWithProgress } from "@/lib/audio/download";
import type { PracticeTrack } from "@/lib/content/queries";
import { loadBeatMap, type BeatMap } from "@/lib/metronome/beat-schedule";
import { PracticeEngine } from "@/lib/metronome/practice-engine";
import { ClickTrack } from "@/lib/metronome/click-track";
import { PracticePlayer, type MetronomeState, type PracticeMode } from "@/lib/metronome/practice-player";
import { bpmForSpeed, clamp, CLICK_DEFAULT_BPM, CLICK_MAX_BPM, CLICK_MIN_BPM, isSteady, speedForBpm, trackBpmRange, type Feel } from "@/lib/metronome/tempo";
import { PracticeLog, Settled, type PracticeSnapshot, type TempoMethod } from "@/lib/practice/practice-log";
import { sendPractice } from "@/lib/practice/send-practice";
import { reportPlaybackError } from "@/lib/playback/report-playback-error";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5] as const;
const MODES: { value: PracticeMode; label: string }[] = [
  { value: "track", label: "Track only" },
  { value: "both", label: "Track + click" },
  { value: "click", label: "Click only" },
];
const FEELS: { value: Feel; label: string }[] = [
  { value: 0.5, label: "Half" },
  { value: 1, label: "Every beat" },
  { value: 2, label: "Double" },
];
const LABEL = "font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]";

type Props = {
  contentId: string;
  title: string;
  practiceSequence?: PracticeTrack[];
  className?: string;
  /** Fetch the audio only once the player is near the screen, for pages where most people scroll past. */
  loadWhenVisible?: boolean;
  /** The free sample: counted anonymously, never in a member's practice log. */
  sample?: boolean;
  /** Whose takes to show. Without it there is no recording. */
  memberId?: string;
  /** Where "Practise next" opened the player. */
  startAt?: { speed: number; mode: PracticeMode };
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

async function fetchAudioLink(contentId: string): Promise<AudioLink> {
  const res = await fetch(routes.api.contentPreview(contentId), { cache: "no-store", signal: AbortSignal.timeout(LINK_TIMEOUT_MS) });
  const json = (await res.json().catch(() => ({}))) as { error?: string; url?: string; expiresIn?: number };
  if (!res.ok || !json.url) throw new AudioLinkError(json.error || "Could not load audio.", res.status);
  return { url: json.url, expiresInSeconds: json.expiresIn ?? 3600 };
}

/** The whole file, for the metronome. Tries the link the player already has, then a new one. */
async function fetchTrack(contentId: string, url: string | null, onProgress: (percent: number) => void): Promise<ArrayBuffer> {
  if (url) {
    try {
      return await downloadWithProgress(url, onProgress);
    } catch {
      // The link may have expired: carry on with a new one.
    }
  }
  return downloadWithProgress((await fetchAudioLink(contentId)).url, onProgress);
}

export function ContentAudioPlayer({ contentId, title, practiceSequence = [], className, loadWhenVisible = false, sample = false, memberId, startAt }: Props) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const playerRef = useRef<PracticePlayer | null>(null);
  const logRef = useRef<PracticeLog | null>(null);
  const settledRef = useRef<Settled | null>(null);
  const [state, setState] = useState<DropAudioState>("idle");
  const [error, setError] = useState<string | undefined>();
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(startAt?.speed ?? 1);
  const [practiceComplete, setPracticeComplete] = useState(false);
  const [beatMap, setBeatMap] = useState<BeatMap | null>(null);
  const [metronome, setMetronome] = useState<MetronomeState>("off");
  const [clickOnly, setClickOnly] = useState(false);
  const [clickBpm, setClickBpm] = useState<number>(CLICK_DEFAULT_BPM);
  const [feel, setFeel] = useState<Feel>(1);
  const [countIn, setCountIn] = useState(false);
  const [metronomeProgress, setMetronomeProgress] = useState(0);
  const [metronomeError, setMetronomeError] = useState<string | undefined>();
  const [locked, setLocked] = useState(false);
  const [checkIn, setCheckIn] = useState<PracticeSnapshot | null>(null);
  const startSpeed = startAt?.speed ?? 1;
  const startMode = startAt?.mode ?? "track";

  useEffect(() => {
    const settled = new Settled();
    const log = new PracticeLog(
      sample
        ? {}
        : { send: (snapshot) => sendPractice(contentId, snapshot), hidden: () => document.visibilityState === "hidden" },
    );
    settledRef.current = settled;
    logRef.current = log;
    // On phones, being hidden is often the last thing a page is told before it is closed.
    const saveLog = () => {
      if (document.visibilityState !== "hidden") return;
      settled.flush();
      log.flush();
    };
    const closeLog = () => {
      settled.flush();
      log.close();
    };
    document.addEventListener("visibilitychange", saveLog);
    window.addEventListener("pagehide", closeLog);
    const player = new PracticePlayer({
      createSession: (events) => {
        const session = new DropAudioSession({
          createAudio: () => new Audio(),
          fetchLink: () => fetchAudioLink(contentId),
          onState: events.onState,
          onReport: (report) => reportPlaybackError(contentId, report),
        });
        session.audio.onended = events.onEnded;
        return session;
      },
      createEngine: (beats, events, trackSeconds) => new PracticeEngine({ beats, trackSeconds, ...events }),
      createClickTrack: (events) => new ClickTrack(events),
      fetchTrack: (url) => fetchTrack(contentId, url, setMetronomeProgress),
      onState: (nextState, message) => {
        log.setPlaying(nextState === "playing");
        if (!sample && nextState === "paused") setCheckIn(log.checkIn());
        if (nextState === "playing") setCheckIn(null);
        setState(nextState);
        setError(message);
      },
      onMetronome: (nextState, message) => {
        log.setMetronomeOn(nextState === "on");
        setMetronome(nextState);
        setMetronomeError(message);
      },
      onTime: setCurrentTime,
      onEnded: () => {
        log.ended();
        if (!sample) setCheckIn(log.checkIn());
        if (sample) trackAnalyticsEvent("sample_finished", { contentId });
        setPracticeComplete(true);
        trackAnalyticsEvent("practice_completed", { contentId });
      },
      onReport: (report) => reportPlaybackError(contentId, report),
    });
    const { session } = player;
    const { audio } = session;
    audio.ontimeupdate = () => setCurrentTime(player.position);
    audio.onloadedmetadata = () => setDuration(audio.duration);
    playerRef.current = player;
    player.setSpeed(startSpeed);
    log.setSpeed(startSpeed);
    let observer: IntersectionObserver | undefined;
    if (loadWhenVisible && sectionRef.current) {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        void session.prepare();
      }, { rootMargin: "200px" });
      observer.observe(sectionRef.current);
    } else {
      void session.prepare();
    }
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", saveLog);
      window.removeEventListener("pagehide", closeLog);
      settled.flush();
      log.close();
      player.dispose();
      playerRef.current = null;
    };
  }, [contentId, loadWhenVisible, sample, startSpeed]);

  // Beat maps come from the automatic builder (storage), else ship with the app; a drop
  // without a verified map still has Click only.
  useEffect(() => {
    let cancelled = false;
    loadBeatMap(contentId, process.env.NEXT_PUBLIC_SUPABASE_URL, (url) => fetch(url))
      .then((map) => {
        if (cancelled) return;
        setBeatMap(map);
        const player = playerRef.current;
        // Without a map there are no clicks, but the track can still be recorded against.
        player?.setBeats(map?.beats ?? [], map?.durationSeconds);
        if (!player || (startMode === "both" && !map) || startMode === "track") return;
        if (startMode === "click") {
          const bpm = clamp(map ? bpmForSpeed(map.medianBpm, startSpeed) : CLICK_DEFAULT_BPM, CLICK_MIN_BPM, CLICK_MAX_BPM);
          player.setClickBpm(bpm);
          setClickBpm(bpm);
          setClickOnly(true);
          logRef.current?.setClickOnly(true);
        }
        player.setMode(startMode);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [contentId, loadWhenVisible, sample, startSpeed, startMode]);

  // No awaits before player.play(): browsers may only allow sound started directly by the tap.
  const handlePlayPause = () => {
    const player = playerRef.current;
    if (!player) return;
    if (state === "playing") {
      player.pause();
      trackAnalyticsEvent("practice_paused", { contentId });
      return;
    }
    if (practiceComplete) {
      // Playing an ended track starts it from the beginning.
      if (player.session.audio.ended) setCurrentTime(0);
      setPracticeComplete(false);
    }
    trackAnalyticsEvent(state === "paused" ? "practice_resumed" : "practice_started", { contentId, speed });
    if (sample && state !== "paused") trackAnalyticsEvent("sample_started", { contentId });
    if (countIn && metronome === "on" && !clickOnly) logRef.current?.countedIn();
    player.play();
  };

  const mode: PracticeMode = clickOnly ? "click" : metronome === "off" ? "track" : "both";
  /** The track's own tempo as counted: doubled or halved when that is how the player feels it. */
  const trackBpm = beatMap ? beatMap.medianBpm * feel : null;

  const handleSeek = (value: number) => {
    if (duration <= 0) return;
    playerRef.current?.seek(value);
    logRef.current?.seeked();
    settledRef.current?.run("seek", () => trackAnalyticsEvent("practice_seeked", { contentId, seconds: Math.round(value) }));
  };

  const skip = (seconds: number) => {
    const player = playerRef.current;
    if (player) handleSeek(Math.max(0, Math.min(duration, player.position + seconds)));
  };

  const changeSpeed = (nextSpeed: number, method: TempoMethod) => {
    playerRef.current?.setSpeed(nextSpeed);
    setSpeed(nextSpeed);
    logRef.current?.setSpeed(nextSpeed);
    logRef.current?.tempoChanged(method);
    settledRef.current?.run("speed", () => trackAnalyticsEvent("practice_speed_changed", { contentId, speed: Math.round(nextSpeed * 100) / 100, method }));
  };

  const setClickTempo = (bpm: number) => {
    playerRef.current?.setClickBpm(bpm);
    setClickBpm(bpm);
  };

  const changeClickBpm = (bpm: number, method: TempoMethod) => {
    setClickTempo(bpm);
    logRef.current?.tempoChanged(method);
    settledRef.current?.run("click", () => trackAnalyticsEvent("practice_click_bpm_changed", { contentId, bpm, method }));
  };

  const changeMode = (next: PracticeMode) => {
    if (next === mode) return;
    // Click only carries on at the tempo the player was practising.
    if (next === "click" && trackBpm) setClickTempo(clamp(bpmForSpeed(trackBpm, speed), CLICK_MIN_BPM, CLICK_MAX_BPM));
    setClickOnly(next === "click");
    setMetronomeError(undefined);
    trackAnalyticsEvent("practice_mode_changed", { contentId, mode: next });
    logRef.current?.setClickOnly(next === "click");
    playerRef.current?.setMode(next);
  };

  const changeFeel = (next: Feel) => {
    playerRef.current?.setFeel(next);
    setFeel(next);
    trackAnalyticsEvent("practice_feel_changed", { contentId, clicksPerBeat: next });
  };

  const changeCountIn = (on: boolean) => {
    playerRef.current?.setCountIn(on);
    setCountIn(on);
    trackAnalyticsEvent("practice_count_in_changed", { contentId, on: on ? "yes" : "no" });
  };

  const currentIndex = practiceSequence.findIndex((track) => track.id === contentId);
  const previous = currentIndex > 0 ? practiceSequence[currentIndex - 1] : undefined;
  const next = currentIndex >= 0 ? practiceSequence[currentIndex + 1] : undefined;
  const goToTrack = (track: PracticeTrack, event: "next_track_clicked" | "previous_track_clicked") => {
    trackAnalyticsEvent(event, { contentId, destinationId: track.id });
    window.location.assign(routes.member.content(track.id));
  };
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <section ref={sectionRef} className={cn("content-audio-player basscally-depth-card rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 sm:p-6", className)} aria-label="Practice audio player">
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" variant="primary" size="sm" className="min-w-[7rem]" disabled={state === "loading" && !error} onClick={handlePlayPause} aria-pressed={state === "playing"} aria-label={state === "playing" ? "Pause" : state === "loading" && error ? "Try again" : "Play"}>
          {state === "loading" ? (error ? "Try again" : "Loading…") : state === "playing" ? "Pause" : "Play"}
        </Button>
        <div className="min-w-0 flex-1"><p className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]">Now practising</p><p className="truncate font-[family-name:var(--font-display)] text-base font-bold">{title}</p></div>
      </div>

      <fieldset disabled={locked} className="min-w-0">
      <div className="mt-5"><label className="sr-only" htmlFor={`scrub-${contentId}`}>Seek audio position</label><input id={`scrub-${contentId}`} type="range" min={0} max={duration || 0} step={0.1} value={Math.min(currentTime, duration || 0)} disabled={duration <= 0 || clickOnly} onChange={(e) => handleSeek(Number(e.target.value))} className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[var(--color-surface-raised)] accent-[var(--color-brand)] disabled:opacity-40" style={{ background: `linear-gradient(to right, var(--color-brand) ${progress}%, var(--color-surface-raised) ${progress}%)` }} aria-label="Scrub bar" /><div className="mt-2 flex justify-between font-[family-name:var(--font-mono)] text-xs text-[var(--color-text-dim)]"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div></div>

      <div className="mt-5 flex flex-wrap gap-2" aria-label="Practice navigation"><Button type="button" variant="secondary" size="sm" disabled={duration <= 0 || clickOnly} onClick={() => skip(-10)}>Back 10s</Button><Button type="button" variant="secondary" size="sm" disabled={duration <= 0 || clickOnly} onClick={() => skip(10)}>Forward 10s</Button>{practiceSequence.length > 0 ? <><Button type="button" variant="ghost" size="sm" disabled={!previous} onClick={() => previous && goToTrack(previous, "previous_track_clicked")}>Previous</Button><Button type="button" variant="ghost" size="sm" disabled={!next} onClick={() => next && goToTrack(next, "next_track_clicked")}>Next</Button></> : null}</div>

      <fieldset className="mt-5">
        <legend className={LABEL}>Practise with</legend>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          {MODES.filter((option) => option.value !== "both" || beatMap).map((option) => (
            <Button key={option.value} type="button" variant={mode === option.value ? "primary" : "secondary"} size="sm" className="px-1 sm:px-4" onClick={() => changeMode(option.value)} aria-pressed={mode === option.value}>{option.label}</Button>
          ))}
        </div>
        {metronome === "loading" ? <p className="mt-2 text-sm text-[var(--color-text-muted)]" role="status">Getting the clicks ready{metronomeProgress > 0 ? ` ${metronomeProgress}%` : "…"}</p> : null}
      </fieldset>

      {mode === "click" ? (
        <TempoControl id={contentId} bpm={clickBpm} min={CLICK_MIN_BPM} max={CLICK_MAX_BPM} onChange={changeClickBpm} hint={`${CLICK_MIN_BPM} to ${CLICK_MAX_BPM} BPM. The track does not play in this mode.`} />
      ) : trackBpm && beatMap ? (
        <TempoControl id={contentId} bpm={bpmForSpeed(trackBpm, speed)} {...trackBpmRange(trackBpm)} onChange={(bpm, method) => changeSpeed(speedForBpm(trackBpm, bpm), method)} hint={`Full speed is ${isSteady(beatMap.beats) ? "" : "about "}${Math.round(trackBpm)} BPM. The track follows your tempo, in the same key.`} />
      ) : null}

      {mode !== "click" ? (
        <fieldset className="mt-5"><legend className={LABEL}>Speed — pitch preserved</legend><div className="mt-2 grid grid-cols-5 gap-2 sm:flex sm:flex-wrap">{SPEEDS.map((option) => <Button key={option} type="button" variant={speed === option ? "primary" : "secondary"} size="sm" className="px-1 sm:px-4" onClick={() => changeSpeed(option, "preset")} aria-pressed={speed === option}>{option}×</Button>)}</div></fieldset>
      ) : null}

      {mode === "both" ? (
        <fieldset className="mt-5">
          <legend className={LABEL}>Click on</legend>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {FEELS.map((option) => <Button key={option.value} type="button" variant={feel === option.value ? "primary" : "secondary"} size="sm" onClick={() => changeFeel(option.value)} aria-pressed={feel === option.value}>{option.label}</Button>)}
            <label className="ml-1 flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={countIn} onChange={(e) => changeCountIn(e.target.checked)} className="h-5 w-5 accent-[var(--color-brand)]" />4-beat count-in</label>
          </div>
        </fieldset>
      ) : null}
      </fieldset>
      {memberId ? <TakePanel contentId={contentId} memberId={memberId} title={title} disabled={state === "loading" || metronome === "loading"} getPlayer={() => playerRef.current} onLock={setLocked} onClickOnly={() => changeMode("click")} onTakeStarted={() => logRef.current?.takeStarted()} /> : null}
      {metronomeError ? <p className="mt-3 text-sm text-[var(--color-warning)]" role="status">{metronomeError}</p> : null}
      {error ? <p className="mt-3 text-sm text-[var(--color-danger)]" role="alert">{error}</p> : null}
      {checkIn && !locked ? <CheckInCard key={checkIn.id} contentId={contentId} snapshot={checkIn} onAnswered={() => logRef.current?.checkedIn()} onClose={() => { logRef.current?.checkedIn(); setCheckIn(null); }} /> : null}
      {practiceComplete ? (
        <WhatsAppCommunityCard placement="practice_complete" variant="practice" className="mt-6" />
      ) : null}
    </section>
  );
}
