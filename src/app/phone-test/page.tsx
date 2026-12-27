import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContentAudioPlayer } from "@/components/content/content-audio-player";

export const metadata: Metadata = { title: "Phone test", robots: { index: false } };
export const dynamic = "force-dynamic";

const FREE_SAMPLE = "e59dcd9e-ba21-4fd1-8a9e-24a52663465f";

/** Preview branch only: the real player and recorder with the free sample, without signing in. */
export default function PhoneTestPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-black">Phone test</h1>
      <ol className="my-5 list-decimal space-y-2 pl-5 text-sm text-[var(--color-text-muted)]">
        <li>Plug in wired headphones and put your phone near your amp.</li>
        <li>Open Recording settings and press Calibrate. Wait for four clicks, then play one short note on each of the next four.</li>
        <li>Press Record, play for a few bars, then press Stop.</li>
        <li>Press &quot;Me + track and click&quot;. Your notes should sit on the click as you played them.</li>
      </ol>
      <ContentAudioPlayer contentId={FREE_SAMPLE} title="LICKS | SHARAY REED" sample memberId="phone-test" startAt={{ speed: 1, mode: "both" }} />
    </main>
  );
}
