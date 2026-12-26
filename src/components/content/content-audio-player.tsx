"use client";

import { useEffect, useRef, useState } from "react";
import { WhatsAppCommunityCard } from "@/components/community/whatsapp-community-card";
import { Button } from "@/components/ui/button";
import { trackAnalyticsEvent } from "@/lib/analytics/client-events";
import { AudioLinkError, DropAudioSession, LINK_TIMEOUT_MS, type AudioLink, type DropAudioState } from "@/lib/audio/drop-audio-session";
import { downloadWithProgress } from "@/lib/audio/download";
import type { PracticeTrack } from "@/lib/content/queries";
import { loadBeatMap, type BeatMap } from "@/lib/metronome/beat-schedule";
import { PracticeEngine } from "@/lib/metronome/practice-engine";
import { PracticePlayer, type MetronomeState } from "@/lib/metronome/practice-player";
import { reportPlaybackError } from "@/lib/playback/report-playback-error";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5] as const;

type Props = {
  contentId: string;
  title: string;
  practiceSequence?: PracticeTrack[];
  className?: string;
  /** Fetch the audio only once the player is near the screen, for pages where most people scroll past. */
  loadWhenVisible?: boolean;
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

export function ContentAudioPlayer({ contentId, title, practiceSequence = [], className, loadWhenVisible = false }: Props) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const playerRef = useRef<PracticePlayer | null>(null);
  const [state, setState] = useState<DropAudioState>("idle");
  const [error, setError] = useState<string | undefined>();
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [practiceComplete, setPracticeComplete] = useState(false);
  const [beatMap, setBeatMap] = useState<BeatMap | null>(null);
  const [metronome, setMetronome] = useState<MetronomeState>("off");
  const [metronomeProgress, setMetronomeProgress] = useState(0);
  const [metronomeError, setMetronomeError] = useState<string | undefined>();

  useEffect(() => {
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
      fetchTrack: (url) => fetchTrack(contentId, url, setMetronomeProgress),
      onState: (nextState, message) => {
        setState(nextState);
        setError(message);
      },
      onMetronome: (nextState, message) => {
        setMetronome(nextState);
        setMetronomeError(message);
      },
      onTime: setCurrentTime,
      onEnded: () => {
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
      player.dispose();
      playerRef.current = null;
    };
  }, [contentId, loadWhenVisible]);

  // Beat maps come from the automatic builder (storage), else ship with the app; a drop
  // without a verified map simply has no metronome.
  useEffect(() => {
    let cancelled = false;
    loadBeatMap(contentId, process.env.NEXT_PUBLIC_SUPABASE_URL, (url) => fetch(url))
      .then((map) => {
        if (cancelled) return;
        setBeatMap(map);
        if (map) playerRef.current?.setBeats(map.beats, map.durationSeconds);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [contentId, loadWhenVisible]);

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
    player.play();
  };

  const handleSeek = (value: number) => {
    if (duration <= 0) return;
    playerRef.current?.seek(value);
    trackAnalyticsEvent("practice_seeked", { contentId, seconds: Math.round(value) });
  };

  const skip = (seconds: number) => {
    const player = playerRef.current;
    if (player) handleSeek(Math.max(0, Math.min(duration, player.position + seconds)));
  };

  const changeSpeed = (nextSpeed: (typeof SPEEDS)[number]) => {
    playerRef.current?.setSpeed(nextSpeed);
    setSpeed(nextSpeed);
    trackAnalyticsEvent("practice_speed_changed", { contentId, speed: nextSpeed });
    trackAnalyticsEvent(`practice_speed_${String(nextSpeed).replace(".", "")}`, { contentId });
  };

  const toggleMetronome = () => {
    const nextOn = metronome === "off";
    trackAnalyticsEvent(nextOn ? "metronome_on" : "metronome_off", { contentId });
    void playerRef.current?.setMetronome(nextOn);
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

      <div className="mt-5"><label className="sr-only" htmlFor={`scrub-${contentId}`}>Seek audio position</label><input id={`scrub-${contentId}`} type="range" min={0} max={duration || 0} step={0.1} value={Math.min(currentTime, duration || 0)} disabled={duration <= 0} onChange={(e) => handleSeek(Number(e.target.value))} className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[var(--color-surface-raised)] accent-[var(--color-brand)] disabled:opacity-40" style={{ background: `linear-gradient(to right, var(--color-brand) ${progress}%, var(--color-surface-raised) ${progress}%)` }} aria-label="Scrub bar" /><div className="mt-2 flex justify-between font-[family-name:var(--font-mono)] text-xs text-[var(--color-text-dim)]"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div></div>

      <div className="mt-5 flex flex-wrap gap-2" aria-label="Practice navigation"><Button type="button" variant="secondary" size="sm" disabled={duration <= 0} onClick={() => skip(-10)}>Back 10s</Button><Button type="button" variant="secondary" size="sm" disabled={duration <= 0} onClick={() => skip(10)}>Forward 10s</Button>{practiceSequence.length > 0 ? <><Button type="button" variant="ghost" size="sm" disabled={!previous} onClick={() => previous && goToTrack(previous, "previous_track_clicked")}>Previous</Button><Button type="button" variant="ghost" size="sm" disabled={!next} onClick={() => next && goToTrack(next, "next_track_clicked")}>Next</Button></> : null}</div>

      <fieldset className="mt-5"><legend className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]">Speed — pitch preserved</legend><div className="mt-2 flex flex-wrap gap-2">{SPEEDS.map((option) => <Button key={option} type="button" variant={speed === option ? "primary" : "secondary"} size="sm" onClick={() => changeSpeed(option)} aria-pressed={speed === option}>{option}×</Button>)}</div></fieldset>
      {beatMap ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button type="button" variant={metronome === "off" ? "secondary" : "primary"} size="sm" onClick={toggleMetronome} aria-pressed={metronome !== "off"}>
            {metronome === "on" ? "Metronome on" : metronome === "loading" ? `Metronome loading${metronomeProgress > 0 ? ` ${metronomeProgress}%` : "…"}` : "Metronome off"}
          </Button>
          <p className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]">{metronome === "loading" ? "Getting the clicks ready" : "Follows the track at every speed"}</p>
        </div>
      ) : null}
      {metronomeError ? <p className="mt-3 text-sm text-[var(--color-warning)]" role="status">{metronomeError}</p> : null}
      {error ? <p className="mt-3 text-sm text-[var(--color-danger)]" role="alert">{error}</p> : null}
      {practiceComplete ? (
        <WhatsAppCommunityCard placement="practice_complete" variant="practice" className="mt-6" />
      ) : null}
    </section>
  );
}
