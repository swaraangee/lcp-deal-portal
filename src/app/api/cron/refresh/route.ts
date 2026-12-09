import { after, NextResponse } from "next/server";
import { runStep, startRefresh } from "@/lib/refresh";
import { safeEqual } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_HOPS = 30;

/**
 * Vercel Cron entry point (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`.
 * Runs one step, then — if sources remain — re-invokes itself after responding, so a full refresh
 * completes across several short invocations without ever exceeding the function time limit.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  if (!safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const hop = Number(url.searchParams.get("hop") ?? 0);
  // a new scan first runs the 30-day Website Deals retention cleanup (see startRefresh)
  const { logId, purged } = await startRefresh(hop === 0 ? "cron" : "cron-continue");
  const snap = await runStep(logId);

  if (snap?.status === "running" && hop < MAX_HOPS) {
    const next = new URL(url);
    next.searchParams.set("hop", String(hop + 1));
    after(async () => {
      await fetch(next, { headers: { authorization: `Bearer ${secret}` } }).catch(() => undefined);
    });
  }
  return NextResponse.json({ hop, purged, ...snap, details: undefined });
}
