import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { loadPage, NEEDS_API_KEY, ScrapeContext, SCRAPERS, unblockerConfigured } from "@/lib/scrapers";
import { isLoginUrl } from "@/lib/source-failure";
import { toDirectoryRow } from "@/lib/source-directory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CANDIDATES = ["/businesses-for-sale", "/business-for-sale", "/listings", "/current-listings", "/active-listings", "/buy"];
const COMPLETED_ONLY = /(completed|closed|recent)[\s-]*(transactions?|deals)|tombstones?/i;
const ACTIVE = /(businesses|companies)[\s-]*for[\s-]*sale|active[\s-]*listings|current[\s-]*(listings|opportunities)|opportunities/i;

/** Chunked "Test & Re-audit": POST ?offset=0&limit=6 → audits that slice of active sources; the UI loops until done. */
export async function POST(req: Request) {
  await ensureConfig();
  const q = new URL(req.url).searchParams;
  const b = (await req.json().catch(() => ({}))) as { offset?: number; limit?: number };
  const offset = Math.max(0, Number(q.get("offset") ?? b.offset ?? 0) || 0);
  const limit = Math.min(12, Math.max(1, Number(q.get("limit") ?? b.limit ?? 6) || 6));
  const all = await prisma.source.findMany({ where: { active: true, url: { not: null } }, orderBy: { name: "asc" } });
  const chunk = all.slice(offset, offset + limit);
  const ctx = new ScrapeContext();
  ctx.timeoutMs = 8_000; // Tier 1: 8 s per fetch
  ctx.unblockMs = 30_000; // Tier 2 (premium proxy + JS render) needs longer
  const summary = { tested: 0, ok: 0, emailOnly: 0, noPublic: 0, remapped: 0, needsKey: 0, failed: 0 };

  const audit = async (s: (typeof all)[number]) => {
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
      const m = ((e as Error)?.message ?? String(e)).slice(0, 300);
      ok = false;
      if (/needs unblocker key|headless browser unavailable/i.test(m) || (/\b(403|429)\b|challenge|spa shell/i.test(m) && !unblockerConfigured())) { note = NEEDS_API_KEY; summary.needsKey++; }
      else { note = /abort|timeout/i.test(m) ? `Timeout — ${m}` : m; summary.failed++; }
    }
    summary.tested++;
    await prisma.source.update({ where: { id: s.id }, data: { ...data, lastCheckedAt: new Date(), lastScrapeOk: ok, lastScrapeNote: note } }).catch(() => undefined);
  };

  // hard cap per source so one hung site can't stall the batch
  const guarded = (s: (typeof all)[number]) => Promise.race([audit(s), new Promise<void>((_, rej) => setTimeout(() => rej(new Error("Timeout — audit exceeded 40 s")), 40_000))]);
  const results = await Promise.allSettled(chunk.map(guarded));
  await Promise.allSettled(
    results.map((r, i) => (r.status === "rejected" ? prisma.source.update({ where: { id: chunk[i].id }, data: { lastCheckedAt: new Date(), lastScrapeOk: false, lastScrapeNote: String(r.reason?.message ?? r.reason).slice(0, 300) } }) : null)),
  );
  await ctx.close().catch(() => undefined);
  const rows = await prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } });
  const next = offset + chunk.length;
  return NextResponse.json({ summary, total: all.length, offset, nextOffset: next, done: next >= all.length, rows: rows.map(toDirectoryRow) });
}
