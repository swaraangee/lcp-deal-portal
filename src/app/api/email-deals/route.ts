import { NextResponse } from "next/server";
import { loadEmailDealflow } from "@/lib/email-deals";

export const dynamic = "force-dynamic";

/** Email Dealflow list + scan status (same payload the page renders with). */
export async function GET() {
  return NextResponse.json(await loadEmailDealflow());
}
