"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { TempoMethod } from "@/lib/practice/practice-log";
import { addTap, clamp, tappedBpm } from "@/lib/metronome/tempo";

type Props = {
  id: string;
  bpm: number;
  min: number;
  max: number;
  hint: string;
  onChange: (bpm: number, method: TempoMethod) => void;
};

/** One tempo, set by slider, by single steps, by typing or by tapping along. */
export function TempoControl({ id, bpm, min, max, hint, onChange }: Props) {
  /** What is being typed, until it is finished; null when not typing. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Shown only while the tempo and range it is about are still current. */
  const [note, setNote] = useState<{ text: string; bpm: number; max: number } | null>(null);
  const tapsRef = useRef<number[]>([]);

  const set = (value: number, method: TempoMethod) => {
    const next = clamp(Math.round(value), min, max);
    setNote(next === Math.round(value) ? null : { text: `This can go from ${min} to ${max} BPM.`, bpm: next, max });
    if (next !== bpm) onChange(next, method);
  };

  const finishTyping = () => {
    const value = Number(draft);
    if (draft?.trim() && Number.isFinite(value)) set(value, "typed");
    setDraft(null);
  };

  const tap = (time: number) => {
    tapsRef.current = addTap(tapsRef.current, time);
    const tapped = tappedBpm(tapsRef.current);
    if (tapped) set(tapped, "tap");
    else setNote({ text: "Keep tapping in time.", bpm, max });
  };

  const fill = ((bpm - min) / (max - min)) * 100;

  return (
    <fieldset className="mt-5">
      <legend className="font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]">Tempo</legend>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={bpm <= min} onClick={() => set(bpm - 1, "step")} aria-label="Slower by 1 BPM">−</Button>
        <label className="flex items-center gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={draft ?? String(bpm)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 3))}
            onBlur={finishTyping}
            onKeyDown={(e) => {
              if (e.key === "Enter") finishTyping();
              if (e.key === "Escape") setDraft(null);
            }}
            aria-label="Tempo in BPM"
            className="min-h-11 w-16 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-transparent text-center text-xl font-bold tabular-nums"
          />
          <span className="text-sm text-[var(--color-text-muted)]">BPM</span>
        </label>
        <Button type="button" variant="secondary" size="sm" disabled={bpm >= max} onClick={() => set(bpm + 1, "step")} aria-label="Faster by 1 BPM">+</Button>
        <Button type="button" variant="secondary" size="sm" className="touch-manipulation" onClick={(e) => tap(e.timeStamp)} aria-label="Tap tempo">Tap</Button>
      </div>
      <input
        id={`tempo-${id}`}
        type="range"
        min={min}
        max={max}
        step={1}
        value={bpm}
        onChange={(e) => set(Number(e.target.value), "slider")}
        aria-label="Tempo slider"
        className="mt-3 h-2 w-full cursor-pointer appearance-none rounded-full accent-[var(--color-brand)]"
        style={{ background: `linear-gradient(to right, var(--color-brand) ${fill}%, var(--color-surface-raised) ${fill}%)` }}
      />
      <p className="mt-2 text-sm text-[var(--color-text-muted)]" role="status">{note && note.bpm === bpm && note.max === max ? note.text : hint}</p>
    </fieldset>
  );
}
