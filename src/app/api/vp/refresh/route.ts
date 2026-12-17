import { NextResponse } from "next/server";
import { runVpRefresh } from "@/lib/vp/refresh";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Run VP Refresh Now" (Fresh Dealflow / Refresh Logs). ?parts=email or ?parts=web to run one half. */
export async function POST(req: Request) {
  const p = new URL(req.url).searchParams.get("parts");
  const parts = p === "email" ? ["email" as const] : p === "web" ? ["web" as const] : undefined;
  return NextResponse.json(await runVpRefresh("manual", { budgetMs: 270_000, parts }));
}
