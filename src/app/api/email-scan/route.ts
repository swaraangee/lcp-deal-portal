import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authMode, safeEqual, SESSION_COOKIE, sessionEmail } from "@/lib/auth";
import { scanInbox } from "@/lib/email-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cronOk = (req: Request) => {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`);
};
const sessionOk = async () => authMode() === "open-dev" || Boolean(await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value));

/** Vercel Cron (daily, see vercel.json) — `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET not configured" }, { status: process.env.CRON_SECRET ? 401 : 503 });
  return NextResponse.json(await scanInbox("cron"));
}

/** "Scan Inbox Now" button (signed-in team member) — also accepts the cron secret. */
export async function POST(req: Request) {
  if (!cronOk(req) && !(await sessionOk())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const status = await scanInbox("manual");
  return NextResponse.json(status, { status: status.ok ? 200 : status.error?.startsWith("A scan is already") ? 409 : 502 });
}
