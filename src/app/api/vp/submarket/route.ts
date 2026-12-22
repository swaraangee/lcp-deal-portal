import { NextResponse } from "next/server";
import { searchAreas, submarketReport } from "@/lib/vp/submarket-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** VP-only (middleware): ?q=text or street address → matching areas; ?area=id → full submarket report. */
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const area = p.get("area");
  if (area) {
    const report = await submarketReport(area);
    return report ? NextResponse.json(report) : NextResponse.json({ error: "Unknown area. Search for a neighborhood, city, ZIP or county in NY, NJ or CT." }, { status: 404 });
  }
  return NextResponse.json(searchAreas(p.get("q") ?? ""));
}
