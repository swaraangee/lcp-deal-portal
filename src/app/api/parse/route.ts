import { NextResponse } from "next/server";
import { loadMandate } from "@/lib/mandate";
import { prisma } from "@/lib/db";
import { parseListingText } from "@/lib/parse";
import { evaluateFit } from "@/lib/fit-check";
import { findDuplicate } from "@/lib/deals";
import { computeDrive } from "@/lib/geo";
import { domainOf, platformName } from "@/lib/sources";

export async function POST(req: Request) {
  const { text, sourceId } = (await req.json()) as { text?: string; sourceId?: string };
  if (!text || text.trim().length < 20) return NextResponse.json({ error: "Paste the listing text or teaser email (at least a few lines)." }, { status: 400 });
  await loadMandate();
  const sources = await prisma.source.findMany({ select: { id: true, name: true, url: true } });
  const parsed = parseListingText(text, { knownFirms: sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) })) });
  const src = sources.find((s) => s.id === sourceId);
  if (src && !parsed.brokerFirm && !/axial|dealstream|kumo|raincatcher|interexo|paragon|privsource|bizbuysell|bizquest/i.test(src.name)) {
    parsed.brokerFirm = platformName(src.name);
  }
  const hasLoc = parsed.city || parsed.zip || parsed.address || parsed.locationText;
  const drive = hasLoc ? await computeDrive(parsed) : null;
  const score = evaluateFit({ ...parsed, description: text, driveMinutes: drive?.driveMinutes, driveMiles: drive?.driveMiles });
  const dup = await findDuplicate({ ...parsed, title: parsed.title ?? undefined });
  return NextResponse.json({ parsed, score, drive, duplicate: dup ? { id: dup.id, title: dup.title } : null });
}
