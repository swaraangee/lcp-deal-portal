import { NextResponse } from "next/server";
import { cleanAndRescore } from "@/lib/rescore";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Re-score & Clean DB": delete junk / buyer-mandate / non-US website deals, then re-classify and re-score the rest. */
export async function POST() {
  return NextResponse.json(await cleanAndRescore());
}
