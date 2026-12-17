import { NextResponse } from "next/server";
import { ACCESS_RESTRICTED_MESSAGE, canAccess, normalizeEmail, PORTAL_HOME, portalScope, safeEqual, SESSION_COOKIE, SESSION_MAX_AGE, sessionToken, teamPassword, vpOnlySessionToken, vpPassword, vpPasswordIsSeparate, type Portal } from "@/lib/auth";

const slow = () => new Promise((r) => setTimeout(r, 800)); // slow down guessing

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string; portal?: string };
  const portal: Portal = body.portal === "VP" ? "VP" : "LCP";
  const email = normalizeEmail(body.email);
  if (!email) return NextResponse.json({ error: portal === "VP" ? "Enter your work email." : "Enter your Legacy Capital Partners email." }, { status: 400 });
  if (!teamPassword()) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });

  const scope = portalScope(email);
  if (!scope) {
    await slow();
    return NextResponse.json({ error: portal === "VP" ? "Access restricted to authorized Value Partners team members." : ACCESS_RESTRICTED_MESSAGE }, { status: 403 });
  }
  // /login/vp checks VP_TEAM_PASSWORD when it is set (else the shared team password); /login/lcp the team password
  const expected = portal === "VP" ? vpPassword() : teamPassword();
  if (!safeEqual(String(body.password ?? ""), expected)) {
    await slow();
    return NextResponse.json({ error: portal === "VP" && vpPasswordIsSeparate() ? "Incorrect Value Partners password." : "Incorrect team password." }, { status: 401 });
  }
  if (!canAccess(scope, portal)) {
    return NextResponse.json({ error: portal === "VP" ? "This account has access to the LCP portal only — sign in at /login/lcp." : "This account has access to the Value Partners portal only — sign in at /login/vp." }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true, email, scope, home: PORTAL_HOME[portal] });
  const secure = process.env.NODE_ENV === "production";
  // A separate VP password yields a VP-only session: it can never open LCP routes.
  const token = portal === "VP" && vpPasswordIsSeparate() ? await vpOnlySessionToken(email) : await sessionToken(email);
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE });
  res.cookies.delete("lcp_user"); // legacy display-name cookie from the shared-password gate
  return res;
}
