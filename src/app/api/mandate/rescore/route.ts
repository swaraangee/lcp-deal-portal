import { NextResponse } from "next/server";
import { rescoreAll } from "@/lib/rescore";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Re-Score Existing Deals": re-classify + re-score the whole pipeline against the active mandate. */
export async function POST() {
  const { samples: _s, ...r } = await rescoreAll();
  void _s;
  return NextResponse.json(r);
}
