import { NextResponse, type NextRequest } from "next/server";
import { authMode, canAccess, PORTAL_HOME, PORTAL_LOGIN, portalOfPath, SESSION_COOKIE, sessionInfo, sessionScope } from "@/lib/auth";
import { EMAIL_COOKIE, EMAIL_NOT_CONFIGURED, emailPassword, hasEmailAccess, isProtectedEmailApi } from "@/lib/email-access";

/** Paths reachable without a session. /api/cron and /api/email-scan validate CRON_SECRET (or the session) themselves. */
const PUBLIC = [/^\/login(\/(lcp|vp))?\/?$/, /^\/api\/auth\//, /^\/api\/cron\//, /^\/api\/email-scan\/?$/];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((rx) => rx.test(pathname))) return NextResponse.next();
  // /api/refresh: the route itself verifies the cron bearer token when one is sent
  if (pathname === "/api/refresh" && req.headers.get("authorization")?.startsWith("Bearer ")) return NextResponse.next();

  const mode = authMode();
  const isApi = pathname.startsWith("/api/");
  const portal = portalOfPath(pathname);
  if (mode === "open-dev") return (await emailGate(req, null)) ?? NextResponse.next();

  if (mode === "misconfigured") {
    if (isApi) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });
    return NextResponse.redirect(new URL(`${PORTAL_LOGIN[portal]}?error=config`, req.url));
  }

  const session = await sessionInfo(req.cookies.get(SESSION_COOKIE)?.value);
  const scope = sessionScope(session);
  if (session && scope) {
    const email = session.email;
    // Portal separation: an LCP-only session never reaches /vp/*; a VP-only scope or a VP_TEAM_PASSWORD
    // session never reaches LCP routes.
    if (!canAccess(scope, portal)) {
      if (isApi) return NextResponse.json({ error: `Your account does not have access to the ${portal === "VP" ? "Value Partners" : "LCP"} portal.` }, { status: 403 });
      return NextResponse.redirect(new URL(PORTAL_HOME[scope === "VP" ? "VP" : "LCP"], req.url));
    }
    return (await emailGate(req, session.vpOnly ? null : email)) ?? NextResponse.next();
  }

  if (isApi) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const login = new URL(portal === "VP" ? PORTAL_LOGIN.VP : "/login", req.url);
  if (pathname !== PORTAL_HOME[portal]) login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

/** Acquisitions inbox APIs also need the Email Dealflow passcode cookie (see lib/email-access). */
async function emailGate(req: NextRequest, teamEmail: string | null): Promise<NextResponse | null> {
  if (!isProtectedEmailApi(req.nextUrl.pathname)) return null;
  if (!emailPassword()) return NextResponse.json({ error: EMAIL_NOT_CONFIGURED }, { status: 503 });
  if (await hasEmailAccess(req.cookies.get(EMAIL_COOKIE)?.value, teamEmail)) return null;
  return NextResponse.json({ error: "Email Dealflow is locked — enter the inbox passcode." }, { status: 401 });
}

export const config = {
  // everything except Next internals and static icons
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)"],
};
