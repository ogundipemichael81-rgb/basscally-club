"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { runSoundCheck, type SoundCheckRow } from "@/lib/metronome/sound-check";
import { describeBrowser } from "@/lib/playback/playback-report";

type Result = { rows: SoundCheckRow[]; device: string };

const show = (value: number, unit: string) => (Number.isFinite(value) ? `${value.toFixed(1)} ${unit}` : "not heard");

export function SoundCheck() {
  const [withTake, setWithTake] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | undefined>();

  const start = async () => {
    setResult(null);
    setError(undefined);
    setProgress(0);
    try {
      const rows = await runSoundCheck(setProgress, withTake);
      setResult({ rows, device: describeBrowser(navigator.userAgent) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The check could not run.");
    } finally {
      setProgress(null);
    }
  };

  const passed = result?.rows.every((row) => row.passed);

  return (
    <section className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-3xl font-bold">Sound check</h1>
      <p className="mt-3 text-[var(--color-text-muted)]">
        This tests the metronome on your device. Press Start and keep this page open for about 30 seconds. You will hear ticks, then a steady tone. When it finishes, send us a screenshot of the result.
      </p>
      <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={withTake} disabled={progress !== null} onChange={(event) => setWithTake(event.target.checked)} className="h-5 w-5 accent-[var(--color-brand)]" />Also record from the microphone during the check. Nothing is kept.</label>
      <Button type="button" className="mt-4" onClick={() => void start()} disabled={progress !== null}>
        {progress === null ? "Start" : `Checking ${progress}%`}
      </Button>
      {error ? <p className="mt-6 text-[var(--color-warning)]" role="alert">{error}</p> : null}
      {result ? (
        <div className="mt-8" role="status">
          <p className="text-xl font-semibold" style={{ color: passed ? "var(--color-success)" : "var(--color-warning)" }}>{passed ? "Passed" : "Not passed"}</p>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">{result.device}</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr>{["Speed", "Furthest click", "Largest skip", "Key change", "Result"].map((label) => <th key={label} className="py-2 pr-4 font-medium">{label}</th>)}</tr></thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.speed} className="border-t border-[var(--color-border)]">
                    <td className="py-2 pr-4">{row.speed}×</td>
                    <td className="py-2 pr-4">{show(row.worstClickMs, "ms")}</td>
                    <td className="py-2 pr-4">{show(row.worstGapMs, "ms")}</td>
                    <td className="py-2 pr-4">{show(row.pitchCents, "cents")}</td>
                    <td className="py-2">{row.passed ? "Passed" : "Not passed"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-[var(--color-text-dim)]">To pass: clicks and skips within 20 ms, key within 10 cents (a tenth of a semitone).</p>
        </div>
      ) : null}
    </section>
  );
}
