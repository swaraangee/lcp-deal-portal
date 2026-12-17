import { handleDailyRefresh } from "@/lib/daily-refresh";
import { chainVp, handleVpCron } from "@/lib/vp/cron";

export const dynamic = "force-dynamic";
// the email phase needs the inbox scan's ~240 s budget; each web step stays inside ~40 s
export const maxDuration = 300;

/**
 * Vercel Cron, daily 13:00 UTC = 8:00 AM EST (see vercel.json) — refreshes BOTH portals.
 * LCP runs exactly as before (email phase → chained web steps); its first hop then fires ?portal=vp, a separate
 * invocation that refreshes Value Partners (inbox + VpSource websites) and writes VpRefreshLog.
 */
async function both(req: Request): Promise<Response> {
  if (new URL(req.url).searchParams.get("portal") === "vp") return handleVpCron(req);
  const res = await handleDailyRefresh(req);
  chainVp(req, res);
  return res;
}

export const GET = both;
/** "Run Daily Refresh Now" (signed-in teammate) or a manual call with the cron token. */
export const POST = both;
