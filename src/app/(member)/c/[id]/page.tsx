import { notFound, redirect } from "next/navigation";
import { PastDueBanner } from "@/components/account/past-due-banner";
import { ContentDetailView } from "@/components/content/content-detail-view";
import { getAccountSubscriptionSummary } from "@/lib/account/subscription-summary";
import { getContentDetail, getPracticeSequence } from "@/lib/content/queries";
import { getMemberSession } from "@/lib/subscriptions/member-session";
import { routes } from "@/lib/routes";
import type { Metadata } from "next";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The speed and mode a "Practise next" link asks for. Anything unusual opens the player as normal. */
function parseStart(query: Record<string, string | string[] | undefined>) {
  const speed = Number(query.speed);
  const mode = (["track", "both", "click"] as const).find((value) => value === query.mode) ?? "track";
  return { speed: speed >= 0.5 && speed <= 1.5 ? speed : 1, mode };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const content = await getContentDetail(id);

  return {
    title: content?.title ?? "Practice drop",
    description: content?.description ?? "Play, download, and practice this Basscally Hub drop.",
  };
}

export default async function ContentDetailPage({ params, searchParams }: Props) {
  const { id } = await params;

  const session = await getMemberSession();
  const summary = await getAccountSubscriptionSummary();

  if (!session) {
    redirect(routes.paywall({ contentId: id, reason: "anonymous" }));
  }

  if (summary?.isPastDue && !summary.hasAccess) {
    redirect(routes.paywall({ contentId: id, reason: "past_due" }));
  }

  const [content, practiceSequence] = await Promise.all([
    getContentDetail(id),
    getPracticeSequence(id),
  ]);
  if (!content) {
    notFound();
  }

  if (!session.hasAccess && !content.isFreePreview) {
    redirect(routes.paywall({ contentId: id, reason: "lapsed" }));
  }

  return (
    <>
      {summary?.isPastDue ? <PastDueBanner summary={summary} className="mb-8" /> : null}
      <ContentDetailView content={content} practiceSequence={practiceSequence} accessMode={session.hasAccess ? "member" : "preview"} memberId={session.hasAccess ? session.userId : undefined} startAt={parseStart(await searchParams)} />
    </>
  );
}
