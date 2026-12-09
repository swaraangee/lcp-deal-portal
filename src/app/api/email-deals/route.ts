import { NextResponse } from "next/server";
import { loadEmailDealflow, loadMoreNonDeals } from "@/lib/email-deals";

export const dynamic = "force-dynamic";

/**
 * Email Dealflow list + scan status (same payload the page renders with).
 * `?before=<ISO date>` instead returns the next page of non-deal emails: `{ items }`.
 */
export async function GET(req: Request) {
  const before = new URL(req.url).searchParams.get("before");
  if (before) {
    const d = new Date(before);
    if (Number.isNaN(+d)) return NextResponse.json({ error: "before must be an ISO date" }, { status: 400 });
    return NextResponse.json({ items: await loadMoreNonDeals(d) });
  }
  return NextResponse.json(await loadEmailDealflow());
}
