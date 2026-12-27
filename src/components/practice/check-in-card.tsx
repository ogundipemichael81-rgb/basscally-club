"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { PracticeFeel, PracticeSnapshot } from "@/lib/practice/practice-log";
import { sendCheckIn } from "@/lib/practice/send-practice";

const FEELS: { value: PracticeFeel; label: string }[] = [
  { value: 1, label: "Tough" },
  { value: 2, label: "Getting there" },
  { value: 3, label: "Nailed it" },
];
const NOTE_LENGTH = 280;

type Props = { contentId: string; snapshot: PracticeSnapshot; onAnswered: () => void; onClose: () => void };

/** One tap saves the answer. The note is a second, optional step. */
export function CheckInCard({ contentId, snapshot, onAnswered, onClose }: Props) {
  const [feel, setFeel] = useState<PracticeFeel | null>(null);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  const save = async (value: PracticeFeel, text: string) => {
    setFeel(value);
    setStatus("saving");
    const saved = await sendCheckIn(contentId, snapshot, value, text);
    setStatus(saved ? "saved" : "failed");
    if (saved) onAnswered();
    return saved;
  };

  return (
    <section aria-label="Session check-in" className="mt-6 rounded-[var(--radius-lg)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-5">
      <div className="flex items-start justify-between gap-4">
        <h3 className="font-[family-name:var(--font-display)] text-lg font-bold">How did that feel?</h3>
        <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text)]">{status === "saved" ? "Close" : "Skip"}</button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 sm:flex">
        {FEELS.map((option) => <Button key={option.value} type="button" size="sm" className="px-1 sm:px-4" variant={feel === option.value ? "primary" : "secondary"} aria-pressed={feel === option.value} disabled={status === "saving"} onClick={() => void save(option.value, note)}>{option.label}</Button>)}
      </div>
      {feel ? (
        <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void save(feel, note).then((saved) => { if (saved) onClose(); }); }}>
          <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={NOTE_LENGTH} placeholder="Add a note (optional)" aria-label="Note" className="min-h-11 min-w-0 flex-1 basis-48 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-transparent px-3 text-sm" />
          <Button type="submit" size="sm" variant="secondary" disabled={!note.trim() || status === "saving"}>Save note</Button>
        </form>
      ) : null}
      <p className="mt-2 min-h-5 text-sm text-[var(--color-text-muted)]" role="status">{status === "saved" ? "Saved." : status === "failed" ? "That did not save. Tap your answer to try again." : ""}</p>
    </section>
  );
}
