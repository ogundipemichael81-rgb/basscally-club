import Link from "next/link";
import type { PractiseNext } from "@/lib/practice/practise-next";
import { routes } from "@/lib/routes";

export function PractiseNextCard({ next }: { next: PractiseNext }) {
  return (
    <section aria-labelledby="practise-next" className="basscally-depth-card flex flex-wrap items-center justify-between gap-5 rounded-[var(--radius-xl)] border border-[rgba(255,69,0,0.28)] bg-[var(--color-surface)] p-5 sm:p-6">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-[family-name:var(--font-mono)] text-[11px] uppercase tracking-[0.08em] text-[var(--color-brand)]">Practise next</p>
        <h2 id="practise-next" className="mt-2 break-words font-[family-name:var(--font-display)] text-2xl font-black leading-tight tracking-[-0.02em]">{next.title}</h2>
        <p className="mt-2 text-sm text-[var(--color-text-muted)]">{next.reason}</p>
      </div>
      <Link href={routes.member.contentAt(next.songId, next.speed, next.mode)} className="inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-lg)] bg-[var(--color-brand)] px-6 text-sm font-semibold text-white hover:bg-[var(--color-brand-hover)] sm:w-auto">
        Open the player
      </Link>
    </section>
  );
}
