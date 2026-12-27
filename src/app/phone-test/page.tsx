import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContentAudioPlayer } from "@/components/content/content-audio-player";
import { MyPracticeView } from "@/components/practice/my-practice-view";
import { myPractice, sittings, type PracticeRow, type Song } from "@/lib/practice/my-practice";
import { practiseNext } from "@/lib/practice/practise-next";

export const metadata: Metadata = { title: "Phone test", robots: { index: false } };
export const dynamic = "force-dynamic";

const FREE_SAMPLE = "e59dcd9e-ba21-4fd1-8a9e-24a52663465f";
const DAY = 86_400_000;

/** Made-up sessions for the example page. */
function example() {
  const now = Date.now();
  const song = (id: string, title: string, type: string, difficulty: string, bpm: number | null): [string, Song] => [id, { id, title, type, difficulty, bpm, publishedAt: new Date(now - 20 * DAY).toISOString(), isFreePreview: id === FREE_SAMPLE }];
  const songs = new Map([song(FREE_SAMPLE, "LICKS | SHARAY REED", "fill", "advanced", 120), song("j", "Jehovah You Are The Most High", "groove", "intermediate", 140), song("c", "How to play the CIRCLE OF FOURTHS", "challenge", "beginner", 112)]);
  const rows = ([[FREE_SAMPLE, 3, 0.7, 200, "track", null], [FREE_SAMPLE, 2, 0.8, 260, "both", null], [FREE_SAMPLE, 1, 0.9, 300, "both", 2], ["c", 8, 1, 400, "both", 3], ["j", 9, 0.75, 620, "track", 1], ["j", 1.05, 0.85, 340, "track", null], ["c", 2.1, null, 240, "click", 3]] as const)
    .map(([content_id, ago, max_speed, active_seconds, mode, feel], i): PracticeRow => ({ id: String(i), content_id, started_at: new Date(now - ago * DAY).toISOString(), ended_at: new Date(now - ago * DAY + active_seconds * 1000).toISOString(), active_seconds, max_speed, modes_used: [mode], feel }))
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
  const timeZone = "Africa/Lagos";
  return { timeZone, practice: myPractice(rows, songs, timeZone, now), next: practiseNext(sittings(rows), songs, now), linkable: [] };
}

/** Preview branch only: the real player and recorder with the free sample, and My practice with example data, without signing in. */
export default function PhoneTestPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-black">1. Listen, practise, record</h1>
      <ol className="my-5 list-decimal space-y-2 pl-5 text-sm text-[var(--color-text-muted)]">
        <li>Play the track. Slow it down and learn it.</li>
        <li>Press Record. The track stops and you hear only the click, at your tempo. Play along, then press Stop.</li>
        <li>Press Play on your take: you and the click together.</li>
      </ol>
      <ContentAudioPlayer contentId={FREE_SAMPLE} title="LICKS | SHARAY REED" sample memberId="phone-test" startAt={{ speed: 1, mode: "track" }} />
      <h2 className="mb-2 mt-14 font-[family-name:var(--font-display)] text-3xl font-black">2. Practice tracking</h2>
      <p className="mb-8 text-sm text-[var(--color-text-muted)]">What a member sees on My practice after a few days. These sessions are made up, and the buttons need a signed-in account.</p>
      <MyPracticeView {...example()} />
    </main>
  );
}
