import { runCronRefresh } from "@/lib/cron-refresh";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Legacy alias of GET /api/refresh with a cron bearer token. */
export const GET = runCronRefresh;
