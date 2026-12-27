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
        <li>Choose Track only, Track + click or Click only, then press Record. You hear it as usual, a green light shows it is recording, and you play along. Press Stop.</li>
        <li>Press Me only: your bass. Press Me + track and click: everything together, in time.</li>
        <li>Do it once out of the phone speaker and once with wired headphones.</li>
      </ol>
      <ContentAudioPlayer contentId={FREE_SAMPLE} title="LICKS | SHARAY REED" sample memberId="phone-test" startAt={{ speed: 1, mode: "both" }} />
    </main>
  );
}
