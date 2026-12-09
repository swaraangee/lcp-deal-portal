/** Email Dealflow gate helpers for server components and route handlers (reads the request cookies). */
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionEmail } from "./auth";
import { EMAIL_COOKIE, emailPassword, hasEmailAccess } from "./email-access";

export type EmailGate = "unlocked" | "locked" | "not-configured";

export async function emailGate(): Promise<EmailGate> {
  if (!emailPassword()) return "not-configured";
  const jar = await cookies();
  const team = await sessionEmail(jar.get(SESSION_COOKIE)?.value);
  return (await hasEmailAccess(jar.get(EMAIL_COOKIE)?.value, team)) ? "unlocked" : "locked";
}
