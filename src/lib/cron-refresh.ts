import { after, NextResponse } from "next/server";
import { runStep, startRefresh } from "@/lib/refresh";
import { safeEqual } from "@/lib/auth";

const MAX_HOPS = 30;

export const isCronAuth = (req: Request) => {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`);
};

/**
 * Cron refresh (Vercel sends `Authorization: Bearer $CRON_SECRET`). Runs one step, then — if sources remain —
 * re-invokes the same URL after responding, so a full refresh completes across several short invocations.
 */
export async function runCronRefresh(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  if (!isCronAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const hop = Number(url.searchParams.get("hop") ?? 0);
  // trigger is logged on the RefreshLog row ("cron" for the scheduled run, "cron-continue" for its follow-up hops)
  const { logId, purged } = await startRefresh(hop === 0 ? "cron" : "cron-continue");
  const snap = await runStep(logId);
  if (snap?.status === "running" && hop < MAX_HOPS) {
    const next = new URL(url);
    next.searchParams.set("hop", String(hop + 1));
    after(async () => {
      await fetch(next, { headers: { authorization: `Bearer ${secret}` } }).catch(() => undefined);
    });
  }
  return NextResponse.json({ hop, purged, trigger: "cron", ...snap, details: undefined });
}
