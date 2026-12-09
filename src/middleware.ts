import { NextResponse, type NextRequest } from "next/server";
import { authMode, SESSION_COOKIE, sessionEmail } from "@/lib/auth";

/** Paths reachable without a session. /api/cron and /api/email-scan validate CRON_SECRET (or the session) themselves. */
const PUBLIC = [/^\/login\/?$/, /^\/api\/auth\//, /^\/api\/cron\//, /^\/api\/email-scan\/?$/];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((rx) => rx.test(pathname))) return NextResponse.next();

  const mode = authMode();
  if (mode === "open-dev") return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  if (mode === "misconfigured") {
    if (isApi) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });
    return NextResponse.redirect(new URL("/login?error=config", req.url));
  }

  if (await sessionEmail(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const login = new URL("/login", req.url);
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  // everything except Next internals and static icons
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)"],
};
