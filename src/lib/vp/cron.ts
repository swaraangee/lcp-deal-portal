/**
 * Hooks VP into the shared 8:00 AM EST cron (/api/cron/daily-refresh, vercel.json "0 13 * * *").
 * The LCP handler runs exactly as before; after it answers, a separate invocation (?portal=vp) runs the VP refresh with
 * its own time budget and logs, so neither portal can slow or fail the other. Server-only.
 */
import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authMode, canAccess, portalScope, SESSION_COOKIE, sessionEmail } from "@/lib/auth";
import { isCronAuth } from "@/lib/cron-refresh";
import { runVpRefresh } from "./refresh";

const vercelHeader = (req: Request) => !process.env.CRON_SECRET && Boolean(process.env.VERCEL) && req.headers.get("x-vercel-cron") != null;

/** After the LCP handler responds to the first hop of a daily run, fire the VP run as its own invocation. */
export function chainVp(req: Request, lcpResponse: Response): void {
  const url = new URL(req.url);
  if (url.searchParams.get("phase") === "web" || Number(url.searchParams.get("hop") ?? 0) > 0 || lcpResponse.status >= 400) return;
  const headers: Record<string, string> = {};
  if (process.env.CRON_SECRET) headers.authorization = `Bearer ${process.env.CRON_SECRET}`;
  else if (vercelHeader(req)) headers["x-vercel-cron"] = "1";
  else if (req.headers.get("cookie")) headers.cookie = req.headers.get("cookie")!; // manual "Run Daily Refresh Now"
  else return;
  const cron = isCronAuth(req) || vercelHeader(req);
  const next = new URL("/api/cron/daily-refresh", url);
  next.search = new URLSearchParams({ portal: "vp", t: cron ? "cron" : "manual" }).toString();
  after(async () => {
    await fetch(next, { method: "POST", headers }).catch(() => undefined);
  });
}

/** ?portal=vp — cron token / Vercel cron header, or a signed-in teammate with VP access. */
export async function handleVpCron(req: Request): Promise<Response> {
  const cron = isCronAuth(req) || vercelHeader(req);
  if (!cron && authMode() !== "open-dev") {
    const email = await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
    if (!email || !canAccess(portalScope(email), "VP")) return NextResponse.json({ error: "Unauthorized — cron token or VP sign-in required" }, { status: 401 });
  }
  const trigger = new URL(req.url).searchParams.get("t") === "manual" || !cron ? "manual" : "cron";
  return NextResponse.json(await runVpRefresh(trigger, { budgetMs: 270_000 }));
}
