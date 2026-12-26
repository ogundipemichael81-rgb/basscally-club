import { ContentAudioPlayer } from "@/components/content/content-audio-player";
import { SectionLabel } from "@/components/marketing/section-label";
import { getPublishedFreePreview } from "@/lib/content/queries";

/** The drop marked "free sample" in admin, playable without an account. Hidden when none is set. */
export async function FreeSampleSection() {
  const sample = await getPublishedFreePreview().catch(() => null);
  if (!sample) return null;

  return (
    <section id="free-sample" className="border-b border-[var(--color-border)] py-12 lg:py-16">
      <div className="basscally-container">
        <SectionLabel>Free sample</SectionLabel>
        <h2 className="font-[family-name:var(--font-display)] text-[clamp(1.75rem,4vw,2.25rem)] font-bold tracking-tight">
          Play a drop now
        </h2>
        <p className="mt-2 max-w-2xl text-[var(--color-text-muted)]">
          No account needed. Press Play and learn the line at your own speed.
        </p>
        <ContentAudioPlayer contentId={sample.id} title={sample.title} sample loadWhenVisible className="mt-8 max-w-3xl" />
      </div>
    </section>
  );
}
