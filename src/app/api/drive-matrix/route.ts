import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { driveMatrix, geocode } from "@/lib/geo";

export const maxDuration = 60;

/** POST { origin: "Newark Liberty Airport" } → drive time from that origin to every located deal. */
export async function POST(req: Request) {
  const { origin } = (await req.json().catch(() => ({}))) as { origin?: string };
  const query = (origin ?? "").trim().slice(0, 200);
  if (query.length < 3) return NextResponse.json({ error: "Enter a city, address or airport" }, { status: 400 });
  const point = await geocode(query);
  if (!point) return NextResponse.json({ error: `Couldn't locate "${query}". Try "City, ST" or a full address.` }, { status: 422 });
  const deals = await prisma.deal.findMany({ where: { lat: { not: null }, lng: { not: null } }, select: { id: true, lat: true, lng: true } });
  const { method, drives } = await driveMatrix(point, deals.map((d) => ({ id: d.id, lat: d.lat!, lng: d.lng! })));
  return NextResponse.json({ origin: { query, lat: point.lat, lng: point.lng }, method, drives, computedAt: new Date().toISOString() });
}
