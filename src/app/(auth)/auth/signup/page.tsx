import { redirect } from "next/navigation";
import { routes } from "@/lib/routes";

/** Accounts are created on the join page; kept so old links still work. */
export default function SignupPage() {
  redirect(routes.join);
}
