import { getPracticeMetrics } from "@/lib/admin/metrics/practice";
import type { Measure, PracticeMetrics } from "@/lib/practice/practice-metrics";

const NONE = "Not enough data yet";
const CELL = "py-2 pr-4 align-top";
const percent = (measure: Measure) => (measure.value === null ? NONE : `${Math.round(measure.value * 100)}%`);
const speed = (value: number | null) => (value === null ? "–" : `${value.toFixed(2)}×`);
const number = (value: number | null) => (value === null ? NONE : value.toFixed(1));

function progress({ progression: { change, first, latest } }: PracticeMetrics): string {
  if (change.value === null) return NONE;
  const points = Math.round(change.value * 100);
  return `${points > 0 ? "+" : ""}${points}% of full speed (${speed(first)} to ${speed(latest)})`;
}

const ROWS: { label: string; value: (metrics: PracticeMetrics) => string; basis?: (metrics: PracticeMetrics) => string }[] = [
  { label: "Practice minutes per active member per week", value: (m) => number(m.minutesPerMemberWeek), basis: (m) => `${m.activeMembers} active members` },
  { label: "Sessions per active member per week", value: (m) => number(m.sessionsPerMemberWeek), basis: (m) => `${m.sessions} sessions` },
  { label: "Sessions using the metronome", value: (m) => percent(m.metronomeSessions) },
  { label: "Practice time with the metronome on", value: (m) => percent(m.metronomeTime) },
  { label: "Sessions started below full speed", value: (m) => percent(m.slowStarts) },
  { label: "Signed in but never practised", value: (m) => percent(m.neverPlayed), basis: (m) => `of ${m.neverPlayed.of} members` },
];

function BackAgain({ week, measure }: { week: number; measure: Measure }) {
  return (
    <p className="text-sm">
      <strong>{percent(measure)}</strong> of members who practised in their first week practised again in week {week}
      <span className="text-[var(--color-text-dim)]"> ({measure.of} members so far)</span>
    </p>
  );
}

const card = "basscally-depth-card mt-6 rounded-[var(--radius-xl)] border border-[var(--color-border)] p-6";
const heading = <h2 id="practice-metrics" className="font-[family-name:var(--font-display)] text-xl font-bold">Practice</h2>;

export async function AdminPracticeMetrics() {
  const result = await getPracticeMetrics().catch(() => null);
  if (!result) {
    return <section className={card} aria-labelledby="practice-metrics">{heading}<p className="mt-3 text-sm text-[var(--color-warning)]">Practice numbers could not be loaded.</p></section>;
  }
  return <PracticeMetricsView {...result} />;
}

export function PracticeMetricsView({ periods, titles }: { periods: PracticeMetrics[]; titles: Map<string, string> }) {
  const longest = periods[periods.length - 1];
  const head = "pb-2 pr-4 text-left font-normal text-[var(--color-text-dim)]";
  return (
    <section className={card} aria-labelledby="practice-metrics">
      {heading}
      <p className="mt-2 text-sm text-[var(--color-text-muted)]">Signed-in members only, without the team&apos;s own accounts.</p>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {periods.map((metrics) => (
          <div key={metrics.days} className="rounded-[var(--radius-lg)] border border-[var(--color-border)] p-4">
            <p className="text-sm text-[var(--color-text-dim)]">Tempo progress, last {metrics.days} days</p>
            <p className="mt-1 text-lg font-bold">{progress(metrics)}</p>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">First to latest session, where a member practised the same song 3 or more times ({metrics.progression.change.of} so far).</p>
          </div>
        ))}
      </div>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className={head}>Habit</th>{periods.map((metrics) => <th key={metrics.days} className={head}>{metrics.days} days</th>)}</tr></thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {ROWS.map((row) => (
              <tr key={row.label}>
                <th scope="row" className={`${CELL} text-left font-normal`}>{row.label}</th>
                {periods.map((metrics) => (
                  <td key={metrics.days} className={CELL}><strong>{row.value(metrics)}</strong>{row.basis ? <span className="block text-xs text-[var(--color-text-dim)]">{row.basis(metrics)}</span> : null}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-6 font-bold">Coming back</h3>
      <div className="mt-2 space-y-1"><BackAgain week={2} measure={longest.week2} /><BackAgain week={4} measure={longest.week4} /></div>

      {periods.map((metrics) => (
        <details key={metrics.days} className="mt-6" open={metrics === longest}>
          <summary className="cursor-pointer font-bold">Songs and browsers, last {metrics.days} days</summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead><tr>{["Song", "Minutes", "Metronome used", "Average speed", "Completed", "Downloads"].map((label) => <th key={label} className={head}>{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {metrics.songs.length === 0 ? <tr><td colSpan={6} className={CELL}>No practice recorded.</td></tr> : metrics.songs.map((song) => (
                  <tr key={song.contentId}>
                    <th scope="row" className={`${CELL} text-left font-semibold`}>{titles.get(song.contentId) ?? "Removed drop"}</th>
                    <td className={CELL}>{Math.round(song.minutes)}</td>
                    <td className={CELL}>{song.metronomeOn.value === null ? "–" : percent(song.metronomeOn)}</td>
                    <td className={CELL}>{speed(song.averageSpeed.value)}</td>
                    <td className={CELL}>{song.completed.value === null ? "–" : percent(song.completed)}</td>
                    <td className={CELL}>{song.downloads}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr>{["Browser", "Sessions", "Failures", "Failures per 100 sessions", "Failed with no practice"].map((label) => <th key={label} className={head}>{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {metrics.browsers.length === 0 ? <tr><td colSpan={5} className={CELL}>No practice recorded.</td></tr> : metrics.browsers.map((row) => (
                  <tr key={row.browser}><th scope="row" className={`${CELL} text-left font-semibold`}>{row.browser}</th><td className={CELL}>{row.sessions}</td><td className={CELL}>{row.failures}</td><td className={CELL}>{row.per100 === null ? "–" : row.per100.toFixed(1)}</td><td className={CELL}>{row.noPractice}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}
