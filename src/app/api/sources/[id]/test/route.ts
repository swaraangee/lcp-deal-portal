import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { extractListings, loadPage, ScrapeContext, SCRAPERS, type ScraperConfig } from "@/lib/scrapers";
import { toDirectoryRow } from "@/lib/source-directory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Test Now": one-page Tier 1 + Tier 2 scrape of the source's current URL; records the result, saves no deals. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await prisma.source.findUnique({ where: { id } });
  if (!s?.url) return NextResponse.json({ error: "Source has no URL" }, { status: 404 });
  const tuned = s.scraperKey ? SCRAPERS[s.scraperKey] : undefined;
  const cfg: ScraperConfig = { ...(tuned ?? { key: "generic", firm: s.name, marketplace: s.type !== "Broker Firm", playwright: "fallback" as const }), url: s.url };
  const ctx = new ScrapeContext();
  let ok = false;
  let note: string;
  let found = 0;
  try {
    const { html, method } = await loadPage(ctx, s.url, cfg.playwright);
    found = extractListings(html, s.url, cfg, []).length;
    ok = found > 0;
    note = `Test: ${found} listings (${method})`;
  } catch (e) {
    note = (e as Error).message;
  } finally {
    await ctx.close();
  }
  const row = await prisma.source.update({ where: { id }, data: { lastCheckedAt: new Date(), lastScrapeOk: ok, lastScrapeNote: note }, include: { _count: { select: { deals: true } } } });
  return NextResponse.json({ row: toDirectoryRow(row), found, note });
}
