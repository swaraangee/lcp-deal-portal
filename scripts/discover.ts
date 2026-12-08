/**
 * Source discovery: for each candidate site, check robots.txt, find listing-index pages from the
 * homepage nav, and test the generic extractor (HTTP first, headless browser only for JS-rendered pages).
 * Usage: npx tsx scripts/discover.ts https://example-broker.com [...]
 * Prints one JSON line per site with the best listing URL found.
 */
import * as cheerio from "cheerio/slim";
import { extractListings, loadPage, ScrapeContext } from "../src/lib/scrapers";
import { robotsAllows } from "../src/lib/robots";

const LISTING_HINT = /(businesses-for-sale|business-listings|listings|for-sale|opportunities|current-engagements|buy-a-business|available-businesses|search)/i;

async function tryUrl(ctx: ScrapeContext, url: string) {
  if (!(await robotsAllows(url))) return { url, count: 0, note: "robots.txt disallows" };
  for (const mode of ["never", "always"] as const) {
    try {
      const { html } = await loadPage(ctx, url, mode);
      const ls = extractListings(html, url, { key: "probe", firm: "probe" }, []);
      if (ls.length) return { url, count: ls.length, mode, sample: ls.slice(0, 2).map((l) => `${l.title.slice(0, 50)} | rev ${l.revenue} cf ${l.cashFlow} ebitda ${l.ebitda} ask ${l.askingPrice} | ${l.state ?? l.locationText ?? "?"}`) };
    } catch (e) {
      if (mode === "always") return { url, count: 0, note: (e as Error).message.slice(0, 80) };
    }
  }
  return { url, count: 0 };
}

async function discover(ctx: ScrapeContext, start: string) {
  const tried: Awaited<ReturnType<typeof tryUrl>>[] = [];
  const direct = await tryUrl(ctx, start);
  tried.push(direct);
  if (direct.count < 3) {
    try {
      const { html } = await loadPage(ctx, start, "never");
      const $ = cheerio.load(html);
      const host = new URL(start).hostname.replace(/^www\./, "");
      const cands = new Set<string>();
      $("a[href]").each((_, a) => {
        try {
          const u = new URL($(a).attr("href")!, start);
          u.hash = "";
          if (u.hostname.replace(/^www\./, "") === host && LISTING_HINT.test(u.pathname) && !/\/(listing|business)\/[^/]+\/?$/.test(u.pathname)) cands.add(u.toString());
        } catch {
          /* ignore */
        }
      });
      for (const c of [...cands].slice(0, 4)) tried.push(await tryUrl(ctx, c));
    } catch (e) {
      tried.push({ url: start, count: 0, note: `home: ${(e as Error).message.slice(0, 60)}` });
    }
  }
  const best = tried.sort((a, b) => b.count - a.count)[0];
  return { site: start, best, notes: tried.filter((t) => t.note).map((t) => `${t.url} → ${t.note}`) };
}

(async () => {
  const ctx = new ScrapeContext();
  const sites = process.argv.slice(2);
  for (let i = 0; i < sites.length; i += 4) {
    const res = await Promise.all(sites.slice(i, i + 4).map((s) => discover(ctx, s).catch((e) => ({ site: s, error: String(e) }))));
    res.forEach((r) => console.log(JSON.stringify(r)));
  }
  await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 3000))]);
  process.exit(0);
})();
