import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authMode, safeEqual, SESSION_COOKIE, sessionEmail } from "@/lib/auth";
import { scanInbox } from "@/lib/email-scan";
import { emailGate } from "@/lib/email-access-server";
import { EMAIL_NOT_CONFIGURED } from "@/lib/email-access";

export const dynamic = "force-dynamic";
// Each invocation handles up to 100 emails inside a ~240 s budget (EMAIL_SCAN_BUDGET_MS); 300 s is the hard ceiling.
export const maxDuration = 300;

/** Chained batches per cron run (100 emails each). */
const MAX_HOPS = 5;

/** Status plus the summary fields the Scan Full Inbox runner reads. */
const scanResult = (s: Awaited<ReturnType<typeof scanInbox>>) => ({
  ...s,
  processedCount: s.processed,
  dealsAdded: s.newDeals,
  duplicatesSkipped: (s.duplicates ?? 0) + (s.skipped ?? 0),
  hasMore: Boolean(s.hasMore),
  cursor: s.lastUid,
  estimatedTotal: s.totalInMailbox,
});

const cronOk = (req: Request) => {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`);
};
const sessionOk = async () => authMode() === "open-dev" || Boolean(await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value));

/**
 * Vercel Cron (daily, see vercel.json) — `Authorization: Bearer $CRON_SECRET`. New mail first, then backlog;
 * while backlog remains it re-invokes itself after responding (like /api/cron/refresh).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronOk(req)) return NextResponse.json({ error: secret ? "Unauthorized" : "CRON_SECRET not configured" }, { status: secret ? 401 : 503 });
  const url = new URL(req.url);
  const hop = Number(url.searchParams.get("hop") ?? 0);
  const status = await scanInbox("cron");
  if (status.ok && status.hasMore && status.processed > 0 && hop < MAX_HOPS - 1) {
    const next = new URL(url);
    next.searchParams.set("hop", String(hop + 1));
    after(async () => {
      await fetch(next, { headers: { authorization: `Bearer ${secret}` } }).catch(() => undefined);
    });
  }
  return NextResponse.json({ hop, ...scanResult(status) });
}

/**
 * "Scan Inbox Now" (signed-in team member with the inbox unlocked) — one time-boxed batch; click again while
 * `remaining` > 0.
 */
export async function POST(req: Request) {
  if (!cronOk(req)) {
    if (!(await sessionOk())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    const gate = await emailGate();
    if (gate === "not-configured") return NextResponse.json({ error: EMAIL_NOT_CONFIGURED }, { status: 503 });
    if (gate === "locked") return NextResponse.json({ error: "Email Dealflow is locked — enter the inbox passcode." }, { status: 401 });
  }
  const status = await scanInbox("manual");
  return NextResponse.json(scanResult(status), { status: status.ok ? 200 : status.error?.startsWith("A scan is already") ? 409 : 502 });
}
