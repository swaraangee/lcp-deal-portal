import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { runStep, snapshot, startRefresh } from "@/lib/refresh";
import { isCronAuth, runCronRefresh } from "@/lib/cron-refresh";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // Vercel Hobby ceiling; each step stays well inside it

/** Start (or resume) a refresh and run its first step. The client then calls /api/refresh/step until done. */
export async function POST(req: Request) {
  const trigger = isCronAuth(req) ? "cron" : "manual";
  const { logId, resumed } = await startRefresh(trigger);
  const snap = await runStep(logId);
  return NextResponse.json({ ...snap, resumed, trigger }, { status: 202 });
}

/** GET with `Authorization: Bearer $CRON_SECRET` = the daily cron refresh (legacy — the scheduled run is /api/cron/daily-refresh); otherwise the progress snapshot. */
export async function GET(req: Request) {
  if (req.headers.get("authorization")) return runCronRefresh(req);
  const id = new URL(req.url).searchParams.get("id");
  const log = id ? { id } : await prisma.refreshLog.findFirst({ orderBy: { startedAt: "desc" }, select: { id: true } });
  const snap = log ? await snapshot(log.id) : null;
  return snap ? NextResponse.json(snap) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
