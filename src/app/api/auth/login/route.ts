import { NextResponse } from "next/server";
import { ACCESS_RESTRICTED_MESSAGE, isAllowedEmail, normalizeEmail, safeEqual, SESSION_COOKIE, SESSION_MAX_AGE, sessionToken, teamPassword } from "@/lib/auth";

const slow = () => new Promise((r) => setTimeout(r, 800)); // slow down guessing

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  const email = normalizeEmail(body.email);
  if (!email) return NextResponse.json({ error: "Enter your Legacy Capital Partners email." }, { status: 400 });
  if (!teamPassword()) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });

  if (!isAllowedEmail(email)) {
    await slow();
    return NextResponse.json({ error: ACCESS_RESTRICTED_MESSAGE }, { status: 403 });
  }
  if (!safeEqual(String(body.password ?? ""), teamPassword())) {
    await slow();
    return NextResponse.json({ error: "Incorrect team password." }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true, email });
  const secure = process.env.NODE_ENV === "production";
  res.cookies.set(SESSION_COOKIE, await sessionToken(email), { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE });
  res.cookies.delete("lcp_user"); // legacy display-name cookie from the shared-password gate
  return res;
}
