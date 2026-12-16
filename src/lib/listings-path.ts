/** "Fix / Auto-Find Listings Path": turns a root-only source URL into its live listings page. Server-only. */
import * as cheerio from "cheerio/slim";
import { extractListings, loadPage, type ScrapeContext, type ScraperConfig } from "./scrapers";
import { isValidDealDetailUrl, resolveDealUrl } from "./deal-url";

export const COMMON_LISTING_PATHS = ["/businesses-for-sale", "/listings", "/current-listings", "/buy-a-business", "/opportunities", "/engagements", "/current-engagements", "/business-listings", "/our-listings", "/active-listings"];
const LISTING_NAV = /(businesses?[-_]for[-_]sale|listings?|buy[-_]a[-_]business|opportunit|engagements|for[-_]sale|available[-_]businesses|current[-_]deals|search[-_]deals)/i;
const NOT_LISTINGS = /(sell|seller|valuation|blog|news|career|about|contact|team|login|register|closed|completed|sold|transactions?|tombstone|how-to|faq|resources)/i;
const LISTING_LINK = /(listing|business|propert|opportunit|deal|for-sale|engagement|biz)/i;

export interface FindResult {
  url: string | null;
  found: number;
  tried: string[];
  note: string;
}

/** Listing cards (generic reader) plus links that look like individual listing pages. */
function score(html: string, pageUrl: string): number {
  const cfg: ScraperConfig = { key: "generic", firm: "", marketplace: false };
  const cards = extractListings(html, pageUrl, cfg, []).length;
  const $ = cheerio.load(html);
  const deep = new Set<string>();
  $("a[href]").each((_, a) => {
    const u = resolveDealUrl($(a).attr("href") ?? "", pageUrl);
    if (u && new URL(u).hostname === new URL(pageUrl).hostname && LISTING_LINK.test(new URL(u).pathname) && !NOT_LISTINGS.test(new URL(u).pathname) && isValidDealDetailUrl(u, pageUrl)) deep.add(u);
  });
  return Math.max(cards, deep.size >= 3 ? deep.size : 0);
}

/** Homepage nav links that point at a listings page first, then the common paths; the best-scoring page wins. */
export async function findListingsPath(ctx: ScrapeContext, sourceUrl: string, budgetMs = 35_000): Promise<FindResult> {
  const started = Date.now();
  const origin = new URL(sourceUrl).origin;
  const tried: string[] = [];
  const cands: string[] = [];
  let homeNote = "";
  try {
    const { html } = await loadPage(ctx, `${origin}/`, "never");
    const $ = cheerio.load(html);
    $("a[href]").each((_, a) => {
      const u = resolveDealUrl($(a).attr("href") ?? "", origin);
      if (!u) return;
      const x = new URL(u);
      if (x.hostname.replace(/^www\./, "") !== new URL(origin).hostname.replace(/^www\./, "")) return;
      const segs = x.pathname.split("/").filter(Boolean);
      // an index page, not a single listing: short path, no listing number, named like a listings page
      if (!segs.length || segs.length > 2 || /\d{3,}|listing-id/i.test(x.pathname) || NOT_LISTINGS.test(x.pathname)) return;
      if (LISTING_NAV.test(x.pathname) || (segs.length === 1 && LISTING_NAV.test($(a).text()))) cands.push(`${x.origin}${x.pathname}`);
    });
  } catch (e) {
    homeNote = ` (homepage: ${(e as Error).message.slice(0, 120)})`;
  }
  for (const p of COMMON_LISTING_PATHS) cands.push(`${origin}${p}/`);
  // general listings pages before category sub-pages
  const depth = (u: string) => new URL(u).pathname.split("/").filter(Boolean).length + (/\d/.test(new URL(u).pathname) ? 1 : 0);
  const unique = [...new Set(cands.map((c) => c.replace(/\/*$/, "/")))].sort((a, b) => depth(a) - depth(b)).slice(0, 10);
  let best: { url: string; found: number; weighted: number } | null = null;
  for (const c of unique) {
    if (Date.now() - started > budgetMs) break;
    tried.push(c);
    try {
      const { html, url } = await loadPage(ctx, c, "never");
      const final = url ?? c;
      if (/\/(log-?in|sign-?in|register)/i.test(final)) continue;
      const n = score(html, final);
      const weighted = depth(final) > 1 ? n * 0.6 : n; // a category sub-page must clearly beat the main index
      if (n > 0 && weighted > (best?.weighted ?? 0)) best = { url: final, found: n, weighted };
      if (n >= 20 && depth(final) <= 1) break;
    } catch {
      /* next candidate */
    }
  }
  return best
    ? { url: best.url, found: best.found, tried, note: `Auto-found listings page (${best.found} listings)` }
    : { url: null, found: 0, tried, note: `No listings page found — tried ${tried.length} paths${homeNote}` };
}
