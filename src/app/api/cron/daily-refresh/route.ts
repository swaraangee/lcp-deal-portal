import { handleDailyRefresh } from "@/lib/daily-refresh";

export const dynamic = "force-dynamic";
// the email phase needs the inbox scan's ~240 s budget; each web step stays inside ~40 s
export const maxDuration = 300;

/** Vercel Cron, daily 13:00 UTC = 8:00 AM EST (see vercel.json). */
export const GET = handleDailyRefresh;
/** "Run Daily Refresh Now" (signed-in teammate) or a manual call with the cron token. */
export const POST = handleDailyRefresh;
