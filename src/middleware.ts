import { NextResponse, type NextRequest } from "next/server";
import { authMode, SESSION_COOKIE, sessionEmail } from "@/lib/auth";
import { EMAIL_COOKIE, EMAIL_NOT_CONFIGURED, emailPassword, hasEmailAccess, isProtectedEmailApi } from "@/lib/email-access";

/** Paths reachable without a session. /api/cron and /api/email-scan validate CRON_SECRET (or the session) themselves. */
const PUBLIC = [/^\/login\/?$/, /^\/api\/auth\//, /^\/api\/cron\//, /^\/api\/email-scan\/?$/];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((rx) => rx.test(pathname))) return NextResponse.next();
  // /api/refresh: the route itself verifies the cron bearer token when one is sent
  if (pathname === "/api/refresh" && req.headers.get("authorization")?.startsWith("Bearer ")) return NextResponse.next();

  const mode = authMode();
  const isApi = pathname.startsWith("/api/");
  if (mode === "open-dev") return (await emailGate(req, null)) ?? NextResponse.next();

  if (mode === "misconfigured") {
    if (isApi) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });
    return NextResponse.redirect(new URL("/login?error=config", req.url));
  }

  const email = await sessionEmail(req.cookies.get(SESSION_COOKIE)?.value);
  if (email) return (await emailGate(req, email)) ?? NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const login = new URL("/login", req.url);
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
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
