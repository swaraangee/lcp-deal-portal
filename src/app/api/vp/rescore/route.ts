import { NextResponse } from "next/server";
import { rescoreAll } from "@/lib/vp/data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Re-applies the playbook to every deal's Mandate Fit + Gate Reason. Status, notes and prices are not touched. */
export async function POST() {
  return NextResponse.json(await rescoreAll());
}
