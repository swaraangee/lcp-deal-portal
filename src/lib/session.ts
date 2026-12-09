/** Server-side helpers for the signed-in team member (route handlers + server components). */
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionEmail } from "./auth";

/** Email of the signed-in user (from the signed session cookie) — used as the author of activity-log entries. */
export async function currentUser(): Promise<string> {
  const email = await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
  return email ?? (process.env.NODE_ENV === "production" ? "Team member" : "Local dev");
}
