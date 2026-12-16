import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ScrapeContext } from "@/lib/scrapers";
import { findListingsPath } from "@/lib/listings-path";
import { toDirectoryRow } from "@/lib/source-directory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Fix / Auto-Find Listings Path": finds the live listings page for a root-only URL and saves it on the source. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await prisma.source.findUnique({ where: { id } });
  if (!s?.url) return NextResponse.json({ error: "Source has no URL" }, { status: 404 });
  const ctx = new ScrapeContext();
  ctx.timeoutMs = 8_000;
  ctx.unblockMs = 25_000;
  try {
    const r = await findListingsPath(ctx, s.url, 40_000);
    const row = await prisma.source.update({
      where: { id },
      data: r.url
        ? { url: r.url, lastCheckedAt: new Date(), lastScrapeOk: true, lastScrapeNote: r.note }
        : { lastCheckedAt: new Date(), lastScrapeOk: false, lastScrapeNote: r.note },
      include: { _count: { select: { deals: true } } },
    });
    return NextResponse.json({ row: toDirectoryRow(row), ...r });
  } finally {
    await ctx.close();
  }
}
