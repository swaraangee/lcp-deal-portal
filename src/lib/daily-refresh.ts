/** Hands-free daily run (8:00 AM EST): Email Dealflow sync, then every active website source in chained steps. Server-only. */
import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "./db";
import { authMode, SESSION_COOKIE, sessionEmail } from "./auth";
import { isCronAuth } from "./cron-refresh";
import { scanInbox } from "./email-scan";
import { withDbRetry } from "./db-retry";
import { missedRun, type MissedRun } from "./schedule";
import { runStep, startRefresh, type RefreshSnapshot } from "./refresh";

export const DAILY_SCHEDULE_LABEL = "Daily at 8:00 AM EST";
const LAST_KEY = "lastAutoRun";
/** Start time of the last run the schedule itself triggered (LAST_KEY also holds manual runs) */
const LAST_SCHEDULED_KEY = "lastScheduledRun";
const runKey = (logId: string) => `dailyRun:${logId}`;
const MAX_EMAIL_HOPS = 3;
const MAX_WEB_HOPS = 40;

export interface DailyRunSummary {
  logId: string | null;
  trigger: "cron" | "manual";
  status: string; // running | success | partial | failed
  startedAt: string;
  finishedAt: string | null;
  emailsProcessed: number;
  emailsImported: number;
  emailDeals: number;
  emailError: string | null;
  sourcesScanned: number;
  newDeals: number;
  duplicates: number;
  errors: number;
}

async function readJson<T>(key: string): Promise<T | null> {
  const row = await prisma.appMeta.findUnique({ where: { key } });
  try {
    return row ? (JSON.parse(row.value) as T) : null;
  } catch {
    return null;
  }
}
async function save(s: DailyRunSummary) {
  const value = JSON.stringify(s);
  const keys = [LAST_KEY, ...(s.logId ? [runKey(s.logId)] : [])];
  await Promise.all(keys.map((key) => prisma.appMeta.upsert({ where: { key }, create: { key, value }, update: { value } })));
}

export const getLastAutoRun = () => readJson<DailyRunSummary>(LAST_KEY);

/** Set when the latest 8 AM run never started. Null when it did, or when that can't be checked right now. */
export async function getMissedRun(): Promise<MissedRun | null> {
  try {
    const row = await prisma.appMeta.findUnique({ where: { key: LAST_SCHEDULED_KEY } });
    return missedRun(row?.value ?? null);
  } catch {
    return null;
  }
}

/** Email summaries of daily runs, keyed by RefreshLog id (for the Refresh Logs page). */
export async function dailyRunsFor(logIds: string[]): Promise<Map<string, DailyRunSummary>> {
  const rows = await prisma.appMeta.findMany({ where: { key: { in: logIds.map(runKey) } } });
  const out = new Map<string, DailyRunSummary>();
  for (const r of rows) {
    try {
      out.set(r.key.slice(runKey("").length), JSON.parse(r.value));
    } catch {
      /* ignore */
    }
  }
  return out;
}

function fromSnapshot(s: DailyRunSummary, snap: RefreshSnapshot): DailyRunSummary {
  const done = snap.status !== "running";
  return {
    ...s,
    status: done ? (snap.status === "success" && s.emailError ? "partial" : snap.status) : "running",
    finishedAt: done ? snap.finishedAt ?? new Date().toISOString() : null,
    sourcesScanned: snap.sourcesAttempted,
    newDeals: snap.newDeals,
    duplicates: snap.duplicates,
    errors: snap.details.filter((d) => !d.ok).length + (s.emailError ? 1 : 0),
  };
}

const sessionOk = async () => authMode() === "open-dev" || Boolean(await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value));

/**
 * GET (Vercel Cron, `Authorization: Bearer $CRON_SECRET`) or POST (cron token or a signed-in teammate).
 * phase=email → one inbox batch (backlog chains up to MAX_EMAIL_HOPS), then phase=web → one refresh step per
 * invocation, re-invoking itself after responding until every source is done. A manual run without CRON_SECRET
 * returns the refresh log id; the UI drives /api/refresh/step from there.
 */
export async function handleDailyRefresh(req: Request): Promise<Response> {
  // With CRON_SECRET set, Vercel Cron sends the bearer token and only that is trusted. Without one, the
  // x-vercel-cron header is accepted on Vercel deployments (anyone can send it, so set CRON_SECRET in production).
  const vercelHeader = !process.env.CRON_SECRET && Boolean(process.env.VERCEL) && req.headers.get("x-vercel-cron") != null;
  const cron = isCronAuth(req) || vercelHeader;
  // manual UI trigger: any signed-in teammate
  if (!cron && !(await sessionOk())) return NextResponse.json({ error: "Unauthorized — cron token or sign-in required" }, { status: 401 });
  const url = new URL(req.url);
  const phase = url.searchParams.get("phase") === "web" ? "web" : "email";
  const hop = Number(url.searchParams.get("hop") ?? 0);
  const trigger: DailyRunSummary["trigger"] = url.searchParams.get("t") === "manual" || !cron ? "manual" : "cron";
  const secret = process.env.CRON_SECRET;
  const chain = (params: Record<string, string>) => {
    if (!secret && !vercelHeader) return false;
    const next = new URL(url);
    next.search = new URLSearchParams({ ...params, t: trigger }).toString();
    after(async () => {
      await fetch(next, { headers: secret ? { authorization: `Bearer ${secret}` } : { "x-vercel-cron": "1" } }).catch(() => undefined);
    });
    return true;
  };

  let summary: DailyRunSummary;
  if (phase === "email") {
    const prev = hop > 0 ? await withDbRetry(getLastAutoRun) : null;
    summary = prev?.status === "running" ? prev : {
      logId: null, trigger, status: "running", startedAt: new Date().toISOString(), finishedAt: null,
      emailsProcessed: 0, emailsImported: 0, emailDeals: 0, emailError: null, sourcesScanned: 0, newDeals: 0, duplicates: 0, errors: 0,
    };
    // first write of the day: the database may still be waking up
    await withDbRetry(() => save(summary));
    if (trigger === "cron" && hop === 0) {
      const value = summary.startedAt;
      await withDbRetry(() => prisma.appMeta.upsert({ where: { key: LAST_SCHEDULED_KEY }, create: { key: LAST_SCHEDULED_KEY, value }, update: { value } }));
    }
    try {
      const s = await scanInbox(trigger);
      summary.emailsProcessed += s.processed;
      summary.emailsImported += s.newMessages;
      summary.emailDeals += s.newDeals;
      summary.emailError = s.ok ? null : s.error ?? "Inbox scan failed";
      if (s.ok && s.hasMore && s.processed > 0 && hop < MAX_EMAIL_HOPS - 1 && chain({ phase: "email", hop: String(hop + 1) })) {
        await save(summary);
        return NextResponse.json({ phase, hop, ...summary });
      }
    } catch (e) {
      summary.emailError = (e as Error).message.slice(0, 300);
    }
    const { logId } = await startRefresh(trigger === "cron" ? "cron-daily" : "manual-daily");
    summary.logId = logId;
    await save(summary);
    chain({ phase: "web", hop: "0", id: logId });
    return NextResponse.json({ phase, hop, ...summary });
  }

  const logId = url.searchParams.get("id");
  if (!logId) return NextResponse.json({ error: "id required" }, { status: 400 });
  const snap = await runStep(logId);
  if (!snap) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const base = (await readJson<DailyRunSummary>(runKey(logId))) ?? (await getLastAutoRun());
  summary = fromSnapshot(base && base.logId === logId ? base : { ...(base as DailyRunSummary), logId }, snap);
  await save(summary);
  if (snap.status === "running" && hop < MAX_WEB_HOPS) chain({ phase: "web", hop: String(hop + 1), id: logId });
  return NextResponse.json({ phase, hop, ...summary });
}

/** Refresh steps driven by the browser (manual run without CRON_SECRET) still update the daily summary. */
export async function syncDailySummary(snap: RefreshSnapshot | null) {
  if (!snap) return;
  const s = await readJson<DailyRunSummary>(runKey(snap.id));
  if (s && s.status === "running") await save(fromSnapshot(s, snap));
}
