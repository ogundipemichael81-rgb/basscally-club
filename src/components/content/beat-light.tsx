"use client";

import { useEffect, useRef } from "react";

const FLASH_SECONDS = 0.12;

/** What is coming out of the speaker or headphones at this moment, so the light matches the ear. */
function heardAt(context: AudioContext): number {
  const stamp = context.getOutputTimestamp?.();
  if (stamp?.contextTime && stamp.performanceTime) {
    const heard = stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
    // Some browsers report nonsense here.
    if (heard <= context.currentTime + 0.05 && heard > context.currentTime - 0.6) return heard;
  }
  return context.currentTime - (context.outputLatency || context.baseLatency || 0);
}

type Props = { context: AudioContext; beats: readonly number[]; large: boolean };

/** Flashes on each beat. `beats` are times on the audio clock, in order. */
export function BeatLight({ context, beats, large }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    let next = 0;
    const draw = () => {
      const now = heardAt(context);
      while (next < beats.length && beats[next] <= now) next += 1;
      const since = next > 0 ? now - beats[next - 1] : Infinity;
      if (ref.current) ref.current.style.opacity = since < FLASH_SECONDS ? "1" : "0.15";
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [context, beats]);
  // It is all there is to follow now, so it must be on screen.
  useEffect(() => {
    if (large) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [large]);
  return <div ref={ref} aria-hidden data-beat-light className={`rounded-[var(--radius-md)] bg-[var(--color-brand)] ${large ? "h-24 w-full" : "h-3 w-full"}`} style={{ opacity: 0.15 }} />;
}
