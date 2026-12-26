"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CORRECTION_MAX_BPM, CORRECTION_MIN_BPM, type MetronomeStatus } from "@/lib/metronome/metronome-record";

function describe(status: MetronomeStatus): string {
  if (status.pending) return status.requestedBpm ? `Changing to ${status.requestedBpm} BPM. The current clicks stay until it is ready.` : "Going back to the automatic tempo.";
  const failed = status.requestFailed ? ` The clicks did not line up with the audio at ${status.requestedBpm} BPM, so nothing was changed.` : "";
  if (status.state === "waiting") return "The beats are being found. Players can already use Click only.";
  if (status.state === "none") return `No reliable beat was found, so players see Track only and Click only.${failed} If you know the tempo, enter it below.`;
  return `The metronome is on at ${status.bpm} BPM.${failed}`;
}

export function AdminMetronomePanel({ contentId, initial }: { contentId: string; initial: MetronomeStatus }) {
  const [status, setStatus] = useState(initial);
  const [value, setValue] = useState(initial.bpm ? String(initial.bpm) : "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  const save = async (bpm: number | null) => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/content/${contentId}/metronome`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bpm }) });
      const json = (await res.json().catch(() => ({}))) as { error?: string; status?: MetronomeStatus; started?: boolean };
      if (!res.ok || !json.status) throw new Error(json.error ?? "Could not save the tempo.");
      setStatus(json.status);
      setMessage({ text: json.started ? "Saved. It should be ready in about 3 minutes." : "Saved. It will be ready after the next scheduled run, within a few hours.", bad: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save the tempo.", bad: true });
    } finally {
      setSaving(false);
    }
  };

  const scale = (factor: number) => setValue(String(Math.round(Number(value) * factor * 10) / 10));

  return (
    <section className="basscally-depth-card mt-6 rounded-[var(--radius-xl)] border border-[var(--color-border)] p-6" aria-label="Metronome">
      <p className="font-[family-name:var(--font-mono)] text-[11px] uppercase tracking-wider text-[var(--color-text-dim)]">Metronome</p>
      <h2 className="mt-2 font-[family-name:var(--font-display)] text-2xl font-bold">Tempo</h2>
      <p className="mt-3 text-sm text-[var(--color-text-muted)]">{describe(status)}</p>
      {status.state !== "waiting" ? (
        <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void save(Number(value)); }}>
          <div className="w-40"><Input label="Correct tempo (BPM)" type="number" min={CORRECTION_MIN_BPM} max={CORRECTION_MAX_BPM} step={0.1} required value={value} onChange={(event) => setValue(event.target.value)} /></div>
          <Button type="button" variant="secondary" size="sm" disabled={!value} onClick={() => scale(0.5)}>Half</Button>
          <Button type="button" variant="secondary" size="sm" disabled={!value} onClick={() => scale(2)}>Double</Button>
          <Button type="submit" size="sm" disabled={saving || !value}>{saving ? "Saving…" : "Correct tempo"}</Button>
          {status.requestedBpm ? <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void save(null)}>Use automatic tempo</Button> : null}
        </form>
      ) : null}
      {message ? <p className={`mt-3 text-sm ${message.bad ? "text-[var(--color-danger)]" : "text-[var(--color-success)]"}`} role={message.bad ? "alert" : "status"}>{message.text}</p> : null}
    </section>
  );
}
