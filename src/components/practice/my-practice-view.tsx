import Link from "next/link";
import type { ReactNode } from "react";
import { PractiseNextCard } from "@/components/practice/practise-next-card";
import type { MyPractice } from "@/lib/practice/my-practice";
import type { PractiseNext } from "@/lib/practice/practise-next";
import { routes } from "@/lib/routes";
import { contentTypeLabel } from "@/lib/style/content-labels";

type Props = { practice: MyPractice; next: PractiseNext | null; linkable: string[]; timeZone: string };
type SongProgress = MyPractice["songs"][number];

const CARD = "rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5";
const LABEL = "font-[family-name:var(--font-mono)] text-[10px] uppercase tracking-wider text-[var(--color-text-dim)]";
const MODES = { track: "Track", both: "Track + click", click: "Click only" } as const;
const FEELS = ["", "Tough", "Getting there", "Nailed it"];

const minutes = (seconds: number) => (seconds < 60 ? "under 1 min" : `${Math.round(seconds / 60)} min`);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const times = (speed: number) => `${Math.round(speed * 100) / 100}×`;
const percent = (speed: number) => `${Math.round(speed * 100)}%`;

export function MyPracticeView({ practice, next, linkable, timeZone }: Props) {
  const { streak, thisWeek, lastWeek, songs, focus, recent } = practice;
  const isNew = recent.length === 0;
  const links = new Set(linkable);
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header>
        <p className="font-[family-name:var(--font-mono)] text-[11px] uppercase tracking-[0.08em] text-[var(--color-brand)]">My practice</p>
        <h1 className="mt-2 font-[family-name:var(--font-display)] text-[clamp(2rem,5vw,3rem)] font-black leading-[0.95] tracking-[-0.03em]">{isNew ? "Your first session starts here." : "How your practice is going."}</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-text-muted)]">{isNew ? "Press Play on any drop and your practice is saved for you. Your speeds, songs and streak will appear on this page." : "Saved for you each time you play a drop."}</p>
      </header>

      {next ? <PractiseNextCard next={next} /> : null}

      {isNew ? null : (
        <>
          <section aria-label="Overview" className="grid gap-4 sm:grid-cols-2">
            <div className={CARD}>
              <h2 className={LABEL}>Streak</h2>
              <p className="mt-2 font-[family-name:var(--font-display)] text-3xl font-black">{streak > 0 ? plural(streak, "day") : "Start one today"}</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">{streak > 0 ? "In a row, with at least 2 minutes of playing each day." : "Two minutes of playing makes a day."}</p>
            </div>
            <div className={CARD}>
              <h2 className={LABEL}>This week</h2>
              <p className="mt-2 font-[family-name:var(--font-display)] text-3xl font-black">{thisWeek.sessions > 0 ? minutes(thisWeek.seconds) : "Not started yet"}</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                {thisWeek.sessions > 0 ? `${plural(thisWeek.sessions, "session")}. ` : ""}
                {lastWeek.sessions > 0 ? `Last week: ${minutes(lastWeek.seconds)}, ${plural(lastWeek.sessions, "session")}.` : "Next week you can compare."}
              </p>
            </div>
          </section>

          <section aria-labelledby="songs">
            <Heading id="songs">Songs</Heading>
            <ul className="mt-4 grid gap-4 md:grid-cols-2">{songs.map((item) => <SongCard key={item.song.id} item={item} linked={links.has(item.song.id)} />)}</ul>
          </section>

          {focus.length > 0 ? (
            <section aria-labelledby="focus">
              <Heading id="focus">What you practised</Heading>
              <p className="mt-1 text-sm text-[var(--color-text-muted)]">Playing time in the last 30 days.</p>
              <ul className={`${CARD} mt-4 space-y-4`}>
                {focus.map((item) => (
                  <li key={item.type}>
                    <div className="flex justify-between gap-4 text-sm"><span className="font-semibold">{contentTypeLabel(item.type)}</span><span className="text-[var(--color-text-muted)]">{minutes(item.seconds)} · {percent(item.share)}</span></div>
                    <div className="mt-2 h-2 rounded-[4px] bg-[var(--color-surface-raised)]" aria-hidden><div className="h-full min-w-1 rounded-[4px] bg-[var(--color-brand)]" style={{ width: percent(item.share) }} /></div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="recent">
            <Heading id="recent">Recent sessions</Heading>
            <ul className={`${CARD} mt-4 divide-y divide-[var(--color-border)] !py-1`}>
              {recent.map((item) => (
                <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <span className="min-w-0 flex-1 basis-48 break-words font-semibold">{item.song.title}</span>
                  <span className="text-[var(--color-text-muted)]">
                    {[
                      new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(item.startedAt),
                      minutes(item.seconds),
                      item.speed === null ? null : percent(item.speed),
                      item.modes.map((mode) => MODES[mode]).join(", "),
                      item.feel ? FEELS[item.feel] : null,
                    ].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-[var(--color-text-dim)]">Repeats of a song at the same speed, close together, count as one session.</p>
          </section>
        </>
      )}
    </div>
  );
}

function Heading({ id, children }: { id: string; children: ReactNode }) {
  return <h2 id={id} className="font-[family-name:var(--font-display)] text-2xl font-black tracking-[-0.02em]">{children}</h2>;
}

function SongCard({ item, linked }: { item: SongProgress; linked: boolean }) {
  const { song, best, bestBpm, speeds, sessions, seconds } = item;
  const mode = song.bpm ? "both" : "track";
  return (
    <li className={`${CARD} min-w-0`}>
      <h3 className="break-words font-[family-name:var(--font-display)] text-lg font-bold leading-tight">
        {linked ? <Link href={best === null ? routes.member.content(song.id) : routes.member.contentAt(song.id, Math.min(best, 1), mode)} className="hover:text-[var(--color-brand)]">{song.title}</Link> : song.title}
      </h3>
      <p className="mt-1 text-sm text-[var(--color-text-muted)]">{plural(sessions, "session")} · {minutes(seconds)}</p>
      {best === null ? (
        <p className="mt-4 text-sm text-[var(--color-text-muted)]">Practised with the click only so far.</p>
      ) : (
        <div className="mt-4 flex items-end justify-between gap-4">
          <div>
            <p className={LABEL}>Best speed</p>
            <p className="mt-1 text-xl font-bold">{percent(best)}{bestBpm ? <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">{bestBpm} BPM</span> : null}</p>
            {speeds.length > 1 ? <p className="mt-1 text-sm text-[var(--color-text-muted)]">{best > speeds[0] ? `${times(speeds[0])} → ${times(best)} over ` : "Best of "}{plural(speeds.length, "session")}</p> : null}
          </div>
          {speeds.length > 1 ? <SpeedLine speeds={speeds.slice(-12)} /> : null}
        </div>
      )}
    </li>
  );
}

const WIDTH = 120;
const HEIGHT = 44;
const EDGE = 6;

/** Speed by session. The words beside it say the same, so this is decoration for screen readers. */
function SpeedLine({ speeds }: { speeds: number[] }) {
  const low = Math.min(...speeds);
  // A tiny change should not look like a big one.
  const range = Math.max(0.2, Math.max(...speeds) - low);
  const points = speeds.map((speed, i) => ({ speed, x: EDGE + (i * (WIDTH - EDGE * 2)) / (speeds.length - 1), y: HEIGHT - EDGE - ((speed - low) / range) * (HEIGHT - EDGE * 2) }));
  const last = points.at(-1)!;
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} className="shrink-0" aria-hidden>
      <polyline points={points.map((point) => `${point.x},${point.y}`).join(" ")} fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last.x} cy={last.y} r="4" fill="var(--color-brand)" stroke="var(--color-surface)" strokeWidth="2" />
      {points.map((point, i) => <circle key={i} cx={point.x} cy={point.y} r="8" fill="transparent"><title>{`Session ${i + 1}: ${percent(point.speed)}`}</title></circle>)}
    </svg>
  );
}
