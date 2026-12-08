/** Server-side helpers for the signed-in team member (route handlers + server components). */
import { cookies } from "next/headers";
import { USER_COOKIE } from "./auth";

export async function currentUser(): Promise<string> {
  const raw = (await cookies()).get(USER_COOKIE)?.value;
  // Next.js encodes/decodes cookie values itself
  return raw || (process.env.NODE_ENV === "production" ? "Team member" : "Local dev");
}
