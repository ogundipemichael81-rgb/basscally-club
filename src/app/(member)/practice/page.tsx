import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MyPracticeView } from "@/components/practice/my-practice-view";
import { TimeZoneSync } from "@/components/practice/time-zone-sync";
import { getMyPractice } from "@/lib/practice/my-practice-data";
import { routes } from "@/lib/routes";
import { getMemberSession } from "@/lib/subscriptions/member-session";

export const metadata: Metadata = { title: "My practice", description: "Your practice streak, speeds and songs." };
export const dynamic = "force-dynamic";

export default async function MyPracticePage() {
  const session = await getMemberSession();
  if (!session) redirect(routes.auth.login);
  const data = await getMyPractice(session.userId);
  return (
    <>
      <TimeZoneSync used={data.timeZone} />
      <MyPracticeView {...data} />
    </>
  );
}
