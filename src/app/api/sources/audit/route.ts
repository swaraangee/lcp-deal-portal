import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { loadPage, ScrapeContext, SCRAPERS } from "@/lib/scrapers";
import { isLoginUrl } from "@/lib/source-failure";
import { toDirectoryRow } from "@/lib/source-directory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CANDIDATES = ["/businesses-for-sale", "/business-for-sale", "/listings", "/current-listings", "/active-listings", "/buy"];
const COMPLETED_ONLY = /(completed|closed|recent)[\s-]*(transactions?|deals)|tombstones?/i;
const ACTIVE = /(businesses|companies)[\s-]*for[\s-]*sale|active[\s-]*listings|current[\s-]*(listings|opportunities)|opportunities/i;

/** "Test & Re-audit All Sources": Tier 1 + Tier 2 on every active source, then classify. */
export async function POST() {
  await ensureConfig();
  const sources = await prisma.source.findMany({ where: { active: true, url: { not: null } } });
  const ctx = new ScrapeContext();
  const deadline = Date.now() + 52_000;
  const queue = [...sources];
  const summary = { tested: 0, ok: 0, emailOnly: 0, noPublic: 0, remapped: 0, needsKey: 0, skipped: 0 };

  const audit = async (s: (typeof sources)[number]) => {
    let url = s.url!;
    let note: string | null = null;
    let ok: boolean | null = null;
    const data: { url?: string } = {};
    try {
      if (isLoginUrl(url)) {
        const origin = new URL(url).origin;
        for (const c of CANDIDATES) {
          try {
            const { html } = await loadPage(ctx, origin + c, "never");
            if (!/log ?in|sign ?in/i.test(html.slice(0, 3000)) || ACTIVE.test(html)) { url = origin + c; data.url = url; summary.remapped++; break; }
          } catch { /* next candidate */ }
        }
        if (!data.url) { note = "Email Alerts Only — listings require login"; summary.emailOnly++; }
      }
      if (!note) {
        const { html, method } = await loadPage(ctx, url, SCRAPERS[s.scraperKey ?? ""]?.playwright ?? "never");
        const hasActive = ACTIVE.test(html);
        if (s.type === "Broker Firm" && !hasActive && COMPLETED_ONLY.test(html)) { note = "No Public Listings (IB) — completed transactions only"; summary.noPublic++; }
        else { ok = true; note = `Audit OK (${method})`; summary.ok++; }
      }
    } catch (e) {
      const m = (e as Error).message;
      ok = false; note = m;
      if (/needs api key/i.test(m)) summary.needsKey++;
    }
    summary.tested++;
    await prisma.source.update({ where: { id: s.id }, data: { ...data, lastCheckedAt: new Date(), lastScrapeOk: ok, lastScrapeNote: note } });
  };

  const worker = async () => {
    while (queue.length && Date.now() < deadline) await audit(queue.shift()!);
  };
  try {
    await Promise.all(Array.from({ length: 6 }, worker));
  } finally {
    await ctx.close();
  }
  summary.skipped = queue.length;
  const rows = await prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } });
  return NextResponse.json({ summary, rows: rows.map(toDirectoryRow) });
}
