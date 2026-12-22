import { NextResponse } from "next/server";
import { searchAreas, submarketReport } from "@/lib/vp/submarket-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** VP-only (middleware): ?q=text or street address → matching areas; ?area=id (or addr:<miles>:<address>) → full submarket report. */
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const area = p.get("area");
  if (area) {
    const report = await submarketReport(area);
    return NextResponse.json(report, { status: "error" in report ? 404 : 200 });
  }
  return NextResponse.json(searchAreas(p.get("q") ?? ""));
}
