/**
 * Public listing-page scrapers. One generic "repeated card" extractor (Cheerio) driven by a
 * small per-site config, with a Playwright fallback for JS-rendered / bot-protected pages.
 * Server-only.
 */
import * as cheerio from "cheerio/slim";
import type { AnyNode, Element } from "domhandler";
import type { Browser } from "playwright";
import { joinRawText } from "./fit-check";
import { deglue, parseListingText, type KnownFirm, type ParsedListing } from "./parse";
import { isValidDealDetailUrl, resolveDealUrl } from "./deal-url";
import { STATE_CODES, STATE_NAME_LIST } from "./criteria";

export interface ScraperConfig {
  key: string;
  firm: string;
  /** Overrides the Source URL (e.g. a listings sub-page). */
  url?: string;
  /** Several index pages for one source (e.g. one per state). */
  urls?: string[];
  /** Aggregator: the broker firm comes from each listing, not from the platform. */
  marketplace?: boolean;
  /** State to assume when a card only names a county (single-state brokers). */
  defaultState?: string;
  /** Detail-page hrefs look like this. */
  linkPattern?: RegExp;
  playwright?: "never" | "fallback" | "always";
  /** Max detail pages to fetch per run for new listings (contacts, location, description). */
  maxDetails?: number;
  /** The page itself is a single listing (no card grid). */
  singleListing?: boolean;
  /** Index page only links to listings: follow links matching this and treat each page as one listing. */
  followLinks?: RegExp;
  /** Derive the title from the linked file name (e.g. teaser PDFs). */
  titleFromLink?: boolean;
  /** Many index pages (e.g. one per state): scan this many per run, rotating daily, so one run stays inside the time limit. */
  pagesPerRun?: number;
  /** All pages are wanted, but slow ones can use up the time: start from a different page each run. */
  rotateStart?: boolean;
}

/** Northeast / Tri-State search pages: NY, NJ, CT, PA, MA, NH, RI, ME, VT. */
export const NE_STATE_SLUGS = ["new-york", "new-jersey", "connecticut", "pennsylvania", "massachusetts", "new-hampshire", "rhode-island", "maine", "vermont"];
const BBS_LINK = /\/Business-Opportunity\/[^/]+\/\d+\/?/i;

export const SCRAPERS: Record<string, ScraperConfig> = {
  nybb: { key: "nybb", firm: "The NYBB Group", linkPattern: /\/listings\/[^/]+\/?$/ },
  inbar: { key: "inbar", firm: "Inbar Group", linkPattern: /\/listing\/[^/]+\/?$/ },
  "link-ny": { key: "link-ny", firm: "LINK Business", linkPattern: /\/businesses-for-sale\/[A-Z]{2,5}\d{3,}\//i },
  rapt: { key: "rapt", firm: "RAPT Business Brokers", linkPattern: /\/listing\/[^/]+\/?$/ },
  "business-exits": { key: "business-exits", firm: "Business Exits", linkPattern: /\/listing\/[^/]+\/?$/ },
  brentwood: { key: "brentwood", firm: "Brentwood Growth", linkPattern: /teaser|\.pdf$/i, maxDetails: 0, titleFromLink: true },
  condor: { key: "condor", firm: "Condor Healthcare Consultants", followLinks: /condorhc\.com\/[^#?]*for-sale[^#?]*$/i, playwright: "fallback" },
  "route-store": { key: "route-store", firm: "The Route Store", url: "https://www.theroutestore.com/businesslistings/", playwright: "always", maxDetails: 0 },
  bsl: { key: "bsl", firm: "Buy & Sell Logistics", url: "https://www.buyandselllogistics.com/listings/", linkPattern: /\/listing[s]?\/[^/]+\/?$|[?&]id=/i, playwright: "fallback" },
  "homecare-buysell": { key: "homecare-buysell", firm: "HomeCare BuySell", playwright: "always", maxDetails: 4 },
  synergy: { key: "synergy", firm: "Synergy Business Brokers", url: "https://www.synergybb.com/businesses-for-sale/", playwright: "fallback" },
  "benchmark-ebitda": { key: "benchmark-ebitda", firm: "Benchmark International", playwright: "fallback" },
  "benchmark-ne": { key: "benchmark-ne", firm: "Benchmark International", playwright: "fallback" },
  woodbridge: { key: "woodbridge", firm: "Woodbridge International", playwright: "fallback" },
  "stony-hill": { key: "stony-hill", firm: "Stony Hill Advisors", playwright: "fallback" },
  "staffing-brokerage": { key: "staffing-brokerage", firm: "StaffingBrokerage.com", playwright: "fallback" },
  "homecare-business-broker": { key: "homecare-business-broker", firm: "Home Care Business Broker", url: "https://www.homecarebusinessbroker.com/listings/", playwright: "fallback" },

  // ── Added Dec 2026: broader broker + marketplace coverage (robots.txt-permitted public pages) ──
  "synergy-states": {
    key: "synergy-states",
    firm: "Synergy Business Brokers",
    urls: ["new-york", "new-jersey", "connecticut", "pennsylvania", "massachusetts"].map((s) => `https://synergybb.com/businesses-for-sale-2/${s}/`),
    rotateStart: true,
  },
  lisiten: { key: "lisiten", firm: "Lisiten Associates", url: "https://lisitenassociates.com/exclusive-listings/" },
  ecbb: { key: "ecbb", firm: "East Coast Business Brokers", url: "https://www.eastcoastbusinessbrokers.com/" },
  murphy: { key: "murphy", firm: "Murphy Business", url: "https://murphybusiness.com/business-brokerage/view-our-listings/" },
  fcbb: { key: "fcbb", firm: "First Choice Business Brokers", url: "https://fcbb.com/", playwright: "always", maxDetails: 6 },
  calder: { key: "calder", firm: "Calder Capital", urls: ["https://caldergr.com/businesses-for-sale/", "https://www.caldergr.com/"] },
  vr: { key: "vr", firm: "VR Business Brokers", url: "https://www.vrbusinessbrokers.com/businesses-for-sale/" },
  "sunbelt-boston": { key: "sunbelt-boston", firm: "Sunbelt Business Brokers", urls: ["https://www.sunbeltnetwork.com/boston-ma/", "https://www.sunbeltnetwork.com/business-search/"], playwright: "always", maxDetails: 6 },
  execbb: { key: "execbb", firm: "Executive Business Brokers", url: "https://execbb.com/", playwright: "always", maxDetails: 6, defaultState: "NJ" },
  hedgestone: { key: "hedgestone", firm: "Hedgestone Business Advisors", url: "https://www.hedgestone.com/" },
  kensington: { key: "kensington", firm: "The Kensington Company", url: "https://kensingtoncompany.com/business-listings/" },
  "morgan-westfield": { key: "morgan-westfield", firm: "Morgan & Westfield", url: "https://morganandwestfield.com/buy/businesses-for-sale/" },
  vested: { key: "vested", firm: "Vested Business Brokers", url: "https://vestedbb.com/" },
  biztrader: { key: "biztrader", firm: "BizTrader", url: "https://www.biztrader.com/", marketplace: true, maxDetails: 6 },
  "bfs-states": {
    key: "bfs-states",
    firm: "BusinessesForSale.com",
    marketplace: true,
    urls: NE_STATE_SLUGS.map((s) => `https://us.businessesforsale.com/us/search/businesses-for-sale-in-${s}`),
    pagesPerRun: 5,
  },
  "bbn-states": {
    key: "bbn-states",
    firm: "BusinessBroker.net",
    marketplace: true,
    urls: NE_STATE_SLUGS.map((s) => `https://www.businessbroker.net/state/${s}-businesses-for-sale.aspx`),
    pagesPerRun: 5,
  },

  // ── Northeast marketplace search pages (Cloudflare: needs SCRAPINGBEE_API_KEY / ZENROWS_API_KEY on Vercel) ──
  "bizbuysell-ne": {
    key: "bizbuysell-ne", firm: "BizBuySell", marketplace: true, linkPattern: BBS_LINK, playwright: "fallback", maxDetails: 4, pagesPerRun: 3,
    urls: NE_STATE_SLUGS.map((s) => `https://www.bizbuysell.com/${s}-businesses-for-sale/`),
  },
  "loopnet-ne": {
    key: "loopnet-ne", firm: "LoopNet", marketplace: true, playwright: "fallback", maxDetails: 4, pagesPerRun: 3,
    urls: NE_STATE_SLUGS.map((s) => `https://www.loopnet.com/biz/${s}-businesses-for-sale/`),
  },
  viking: { key: "viking", firm: "Viking Mergers & Acquisitions", url: "https://www.vikingmergers.com/businesses-for-sale/", linkPattern: /\/listing\/[^/]+\/?$/, maxDetails: 8 },
};

export interface ScrapedListing extends ParsedListing {
  title: string;
  listingUrl: string;
  rawText: string;
  syntheticUrl: boolean;
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Upgrade-Insecure-Requests": "1",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "sec-ch-ua": '"Chromium";v="130", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
};

export const NEEDS_API_KEY = "Needs Unblocker Key or Email Alerts — set SCRAPINGBEE_API_KEY or ZENROWS_API_KEY";

/** Tier 1b: embedded JSON (__NEXT_DATA__, __INITIAL_STATE__, ld+json) → synthetic cards the generic extractor can read. */
export function extractHiddenJson(html: string, pageUrl: string): string {
  const blobs: unknown[] = [];
  const tryParse = (t: string) => {
    try { blobs.push(JSON.parse(t)); } catch { /* ignore */ }
  };
  for (const m of html.matchAll(/<script[^>]*(?:id=["']__NEXT_DATA__["']|type=["']application\/(?:ld\+)?json["'])[^>]*>([\s\S]*?)<\/script>/gi)) tryParse(m[1]);
  for (const m of html.matchAll(/window\.__(?:INITIAL_STATE|PRELOADED_STATE|NUXT)__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/gi)) tryParse(m[1]);
  const items: { title: string; url: string; desc: string }[] = [];
  const seen = new Set<unknown>();
  const walk = (n: unknown, depth: number) => {
    if (!n || typeof n !== "object" || seen.has(n) || depth > 9 || items.length > 300) return;
    seen.add(n);
    if (Array.isArray(n)) return void n.forEach((x) => walk(x, depth + 1));
    const o = n as Record<string, unknown>;
    const title = [o.title, o.name, o.headline].find((v): v is string => typeof v === "string" && v.length > 5);
    const link = [o.url, o.link, o.permalink, o.slug, o.href].find((v): v is string => typeof v === "string" && v.length > 1);
    if (title && link) {
      const desc = [o.description, o.excerpt, o.summary, o.content].find((v): v is string => typeof v === "string") ?? "";
      try { items.push({ title, url: new URL(link, pageUrl).toString(), desc: desc.replace(/<[^>]+>/g, " ").slice(0, 600) }); } catch { /* bad url */ }
    }
    Object.values(o).forEach((v) => walk(v, depth + 1));
  };
  blobs.forEach((b) => walk(b, 0));
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return items.map((i) => `<article><h3><a href="${esc(i.url)}">${esc(i.title)}</a></h3><p>${esc(i.desc)}</p></article>`).join("\n");
}

/** WordPress REST fallback: /wp-json/wp/v2/posts|pages|listing → synthetic cards. */
export async function fetchWpJson(url: string): Promise<string> {
  try {
    const u = new URL(url);
    for (const ep of ["listing", "listings", "business", "posts"]) {
      const res = await fetch(`${u.origin}/wp-json/wp/v2/${ep}?per_page=50&_fields=link,title,excerpt`, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(8_000) });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) continue;
      const arr = (await res.json()) as { link?: string; title?: { rendered?: string }; excerpt?: { rendered?: string } }[];
      const cards = arr.filter((a) => a.link && a.title?.rendered).map((a) => `<article><h3><a href="${a.link}">${a.title!.rendered}</a></h3><p>${a.excerpt?.rendered ?? ""}</p></article>`);
      if (cards.length) return cards.join("\n");
    }
  } catch { /* not WordPress */ }
  return "";
}

/** True when the page is an unrendered SPA shell: little visible text or no listing-ish nodes. */
export function isSpaShell(html: string): boolean {
  const $ = cheerio.load(html);
  $("script,style,noscript,svg").remove();
  return $("body").text().replace(/\s+/g, " ").trim().length < 300 || $("a[href]").length < 5;
}

/** Cloudflare / bot-wall interstitial served with a 200. */
export const isChallenge = (html: string) => /just a moment\.\.\.|cf-turnstile|attention required|cf-browser-verification|challenge-platform/i.test(html.slice(0, 20_000)) && isSpaShell(html);

/** Any CAPTCHA / bot-wall page (Cloudflare, DataDome, PerimeterX, Imperva, Akamai). Only thin pages count: normal pages can embed the same scripts. */
export const isBotWall = (html: string) =>
  isChallenge(html) || (/captcha-delivery\.com|px-captcha|_Incapsula_Resource|errors\.edgesuite\.net|(verify|confirm) (that )?you('re| are) (a )?(human|not a (ro)?bot)|are you a robot|unusual traffic|complete the captcha/i.test(html) && isSpaShell(html));

export const unblockerConfigured = () => Boolean(process.env.SCRAPINGBEE_API_KEY || process.env.ZENROWS_API_KEY || process.env.FIRECRAWL_API_KEY || process.env.SCRAPINGBEE_API_KEY || process.env.BROWSERLESS_TOKEN);

/** Tier 2: managed headless / unblock API, whichever key is configured. Returns null when none is. */
export async function unblockFetch(url: string, timeoutMs = 45_000): Promise<string | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  if (process.env.SCRAPINGBEE_API_KEY) {
    const r = await fetch(`https://app.scrapingbee.com/api/v1/?api_key=${process.env.SCRAPINGBEE_API_KEY}&url=${encodeURIComponent(url)}&render_js=true&premium_proxy=true`, { signal });
    if (!r.ok) throw new Error(`ScrapingBee HTTP ${r.status}`);
    return r.text();
  }
  if (process.env.ZENROWS_API_KEY) {
    const r = await fetch(`https://api.zenrows.com/v1/?apikey=${process.env.ZENROWS_API_KEY}&url=${encodeURIComponent(url)}&js_render=true&premium_proxy=true`, { signal });
    if (!r.ok) throw new Error(`ZenRows HTTP ${r.status}`);
    return r.text();
  }
  if (process.env.FIRECRAWL_API_KEY) {
    const r = await fetch("https://api.firecrawl.dev/v1/scrape", {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` },
      body: JSON.stringify({ url, formats: ["html", "markdown"] }),
    });
    if (!r.ok) throw new Error(`Firecrawl HTTP ${r.status}`);
    const j = (await r.json()) as { data?: { html?: string } };
    return j.data?.html ?? "";
  }
  if (process.env.BROWSERLESS_TOKEN) {
    const r = await fetch(`https://chrome.browserless.io/content?token=${encodeURIComponent(process.env.BROWSERLESS_TOKEN)}`, {
      method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }),
    });
    if (!r.ok) throw new Error(`Browserless HTTP ${r.status}`);
    return r.text();
  }
  return null;
}

export class ScrapeContext {
  private browser: Browser | null = null;
  private browserFailed: string | null = null;
  /** Never on Vercel/serverless (no browser binary, short timeouts) — fetch + Cheerio only there. */
  /** Per-request Tier 1 timeout (audit uses 8 s so one slow site never stalls a batch). */
  timeoutMs = 15_000;
  unblockMs = 45_000;
  playwrightEnabled = (process.env.ENABLE_PLAYWRIGHT ?? "").toLowerCase() === "true" || (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && (process.env.ENABLE_PLAYWRIGHT ?? "true").toLowerCase() !== "false");

  async fetchHttp(url: string): Promise<{ status: number; html: string; url: string }> {
    const res = await fetch(url, {
      headers: BROWSER_HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return { status: res.status, html: await res.text(), url: res.url || url };
  }

  async render(url: string): Promise<string> {
    if (!this.playwrightEnabled) {
      const html = await unblockFetch(url, this.unblockMs); // cloud unblocker before giving up
      if (html && !isChallenge(html)) return html;
      throw new Error(html === null ? "headless browser unavailable here (serverless / ENABLE_PLAYWRIGHT=false) and no SCRAPINGBEE_API_KEY / ZENROWS_API_KEY set" : "cloud unblocker returned a challenge page");
    }
    if (this.browserFailed) throw new Error(this.browserFailed);
    if (!this.browser) {
      try {
        const { chromium } = await import("playwright");
        this.browser = await chromium.launch({ headless: true });
      } catch (e) {
        this.browserFailed = `Playwright unavailable — run "npx playwright install chromium" (${(e as Error).message.split("\n")[0]})`;
        throw new Error(this.browserFailed);
      }
    }
    const page = await this.browser.newPage({ userAgent: UA });
    try {
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      if (resp && resp.status() >= 400) throw new Error(`HTTP ${resp.status()} (headless browser)`);
      await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => undefined);
      const parts: string[] = [];
      for (const f of page.frames()) parts.push(await f.content().catch(() => ""));
      return parts.join("\n");
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close() {
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
  }
}

// ── Card detection ─────────────────────────────────────────────────────────
const FIN_PAIR = /(revenue|sales|cash\s*flow|ebitda|sde|profit|income|asking|price|net)\b[^$\d]{0,28}\$\s?\d/gi;
const MONEY_ANY = /\$\s?\d/;

function blockText($: cheerio.CheerioAPI, el: AnyNode): string {
  const clone = $(el).clone();
  clone.find("br").replaceWith("\n");
  clone.find("p,div,li,h1,h2,h3,h4,h5,h6,tr,dt,dd,section,article,header").each((_, n) => {
    $(n).append("\n");
  });
  return clone
    .text()
    .replace(/\r/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const classes = (el: Element) => (el.attribs?.class ?? "").split(/\s+/).filter(Boolean);
/** Same tag and (both classless or at least one shared class) — tolerant of state classes like "sold" / "featured". */
const sameKind = (a: Element, b: Element) => {
  if (a.tagName !== b.tagName) return false;
  const ca = classes(a);
  const cb = classes(b);
  if (!ca.length && !cb.length) return true;
  return ca.some((c) => cb.includes(c));
};

function findCards($: cheerio.CheerioAPI): Element[] {
  const textMemo = new Map<AnyNode, string>();
  const textOf = (el: AnyNode) => {
    let t = textMemo.get(el);
    if (t === undefined) {
      t = $(el).text();
      textMemo.set(el, t);
    }
    return t;
  };
  const repeatMemo = new Map<Element, number>();
  const repeats = (el: Element) => {
    let n = repeatMemo.get(el);
    if (n === undefined) {
      const parent = el.parent as Element | null;
      n = (parent?.children ?? []).filter((c) => c.type === "tag" && sameKind(c as Element, el) && MONEY_ANY.test(textOf(c))).length;
      repeatMemo.set(el, n);
    }
    return n;
  };

  const cards = new Set<Element>();
  const visited = new Set<Element>();
  const seeds: Element[] = [];
  $("body *").each((_, el) => {
    if (el.type !== "tag") return;
    const own = (el.children ?? []).filter((c) => c.type === "text").map((c) => (c as unknown as { data: string }).data).join("");
    if (MONEY_ANY.test(own)) seeds.push(el as Element);
  });
  for (const seed of seeds) {
    let cur: Element | null = seed;
    while (cur && cur.parent && (cur.parent as Element).tagName && (cur.parent as Element).tagName !== "body") {
      if (visited.has(cur)) break; // an earlier seed already climbed through here
      visited.add(cur);
      const me: Element = cur;
      if (repeats(me) >= 2) {
        const text = textOf(me);
        const hasAnchorOrHeading = /^(a|h\d)$/.test(me.tagName) || $(me).find("a,h1,h2,h3,h4,h5,h6").length > 0;
        if (text.replace(/\s+/g, " ").length >= 60 && (hasAnchorOrHeading || (deglue(text).match(FIN_PAIR) ?? []).length >= 2)) {
          cards.add(me);
          break;
        }
      }
      cur = me.parent as Element;
    }
  }
  // keep innermost cards only; drop filter panels (many $ amounts)
  const list = [...cards].filter((c) => (textOf(c).match(/\$/g) ?? []).length <= 14);
  const set = new Set(list);
  const hasCardAncestor = new Set<Element>();
  for (const c of list) {
    let p = c.parent as Element | null;
    while (p && p.type === "tag") {
      if (set.has(p)) hasCardAncestor.add(p);
      p = p.parent as Element | null;
    }
  }
  return list.filter((c) => !hasCardAncestor.has(c));
}

const STATE_WORDS = new RegExp(`^(${[...STATE_NAME_LIST, ...STATE_CODES].join("|")}|usa|united states|latin america|canada|mexico)$`, "i");
/** "NYC, New York", "Midland County, Texas", "New Jersey" — location tags, not titles. */
function looksLikeLocation(t: string): boolean {
  if (/\b(?:in|for sale)\s/i.test(t) && BUSINESS_NOUN.test(t)) return false; // "Insurance Agency In Coventry, Rhode Island"
  const parts = t.replace(/,\s*(?:US|USA|United States)$/i, "").split(",").map((x) => x.trim());
  if (parts.length === 1) return STATE_WORDS.test(parts[0]);
  return parts.length <= 3 && t.split(/\s+/).length <= 6 && STATE_WORDS.test(parts[parts.length - 1]);
}

function pickTitle($: cheerio.CheerioAPI, card: Element): string | null {
  // Order: headings → explicit title classes → the card's first text line → links → bold text
  const firstLine = blockText($, card).split("\n").map((l) => l.trim()).find((l) => l.length >= 8 && !/^(new|active|under contract|under loi|featured|sold)$/i.test(l));
  const cands: (Element | string)[] = [
    ...$(card).find("h1,h2,h3,h4,h5,h6").toArray(),
    ...$(card).find("[class*=title],[class*=heading]").toArray(),
    ...(firstLine ? [firstLine] : []),
    ...$(card).find("a").toArray(),
    ...$(card).find("strong,b").toArray(),
  ];
  for (const c of cands) {
    const t = (typeof c === "string" ? c : $(c).text()).replace(/\s+/g, " ").trim();
    if (t.length >= 8 && t.length <= 160 && !NON_DEAL_TITLE.test(t) && !looksLikeLocation(t) && !JUNK_TITLE.test(t) && t.split(/\s+/).length >= 3 && !/^(view|more|learn|details|request|read|click|see|introduce|contact|teaser|pending|sold|under contract|call now|call us|featured|start your|any |hot listing|new listing|price reduced|save|share|favorite|\d+\s*(photos?|images?))\b/i.test(t) && !/^\$|^(annual |gross )?(revenue|sales|price|asking|cash flow|net cash|ebitda|sde|listing id|location)/i.test(t) && !/\$\s?\d/.test(t)) return t;
  }
  return null;
}

function pickUrl($: cheerio.CheerioAPI, card: Element, base: string, pattern?: RegExp): string | null {
  const hrefs = $(card)
    .find("a[href]")
    .toArray()
    .map((a) => $(a).attr("href") ?? "")
    .concat(card.tagName === "a" ? [card.attribs.href ?? ""] : [])
    .filter((h) => h && !h.startsWith("#") && !/^(mailto|tel|javascript):/i.test(h));
  const abs = hrefs.map((h) => resolveDealUrl(h, base)).filter((x): x is string => x !== null && isValidDealDetailUrl(x, base));
  if (pattern) return abs.find((h) => pattern.test(h)) ?? null;
  return abs.find((h) => !/(listingPrice|sde\?|sales\?|\/location\/|\/industry\/|\/type\/|facebook|linkedin|twitter|instagram)/i.test(h)) ?? null;
}

/**
 * Fallback for broken / nested markup: walk the DOM in document order and cut the text stream at
 * each new detail-page link, so each segment holds one listing's title + financials.
 */
function segmentByLinks($: cheerio.CheerioAPI, base: string, pattern: RegExp): { url: string; title: string | null; text: string }[] {
  const segs: { url: string; title: string | null; text: string[] }[] = [];
  const index = new Map<string, number>();
  let cur: (typeof segs)[number] | null = null;
  const BLOCK = /^(p|div|li|h\d|tr|dt|dd|section|article|br)$/;
  const walk = (node: AnyNode) => {
    if (node.type === "text") {
      cur?.text.push((node as unknown as { data: string }).data);
      return;
    }
    if (node.type !== "tag") return;
    const el = node as Element;
    if (el.tagName === "a" && el.attribs.href) {
      const abs = resolveDealUrl(el.attribs.href, base);
      if (abs && pattern.test(abs) && isValidDealDetailUrl(abs, base)) {
        const t = $(el).text().replace(/\s+/g, " ").trim();
        if (!index.has(abs)) {
          index.set(abs, segs.length);
          cur = { url: abs, title: null, text: [] };
          segs.push(cur);
        }
        const seg = segs[index.get(abs)!];
        if (!seg.title && t.length >= 8 && !/^(more info|view|details|learn more|read more)/i.test(t)) seg.title = t;
      }
    }
    for (const c of el.children ?? []) walk(c);
    if (BLOCK.test(el.tagName)) cur?.text.push("\n");
  };
  const body = $("body").get(0);
  if (body) walk(body);
  return segs.map((s) => ({
    url: s.url,
    title: s.title,
    text: s.text.join("").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 1500),
  }));
}

// "New York …" and "New Hampshire …" are places, not a "new" badge
const STATUS_PREFIX = /^(?:(?:new(?!\s+(?:york|jersey|hampshire|england|mexico|orleans|haven|london|britain|rochelle|bedford|brunswick|canaan|milford|city|hyde|paltz|windsor|hope|castle)\b)|under contract|under loi|sold|pending|active|reduced)\s*[-–:]?\s*)+/i;
const decodeEntities = (t: string) => (/&(?:#\d+|#x[\da-f]+|[a-z]+);/i.test(t) ? cheerio.load("<p></p>", null, false)("p").html(t.replace(/</g, "&lt;")).text() : t);
/** Drops "New", "Active", … badges, also when glued to the headline ("ActiveTropicana Route"), but not from "Newsletter". */
function stripStatus(t: string): string {
  const badge = t.match(STATUS_PREFIX)?.[0] ?? "";
  const rest = t.slice(badge.length);
  return /^[a-z]/.test(rest) && /[a-z]$/i.test(badge) ? t : rest;
}
function cleanTitle(raw: string) {
  const t = decodeEntities(raw).replace(/\s+/g, " ").trim();
  let out = stripStatus(t).trim() || t;
  // "Industry: Service Businesses – Premier Electrical Contractor" → "Premier Electrical Contractor"
  out = out.replace(/^(industry|category|sector|type)\s*:\s*[^–—|]{2,40}\s+[–—|-]\s+/i, "").trim() || out;
  // glued card text ("F-05Tropicana Route - Net $120k Ask $375k$375000$375000…") → keep the headline
  if (out.length > 90) out = out.split(/\$\d[\d,]{4,}(?!\s*[kKmM]\b)/)[0].replace(/^[A-Z]{1,3}-?\d{1,5}(?=[A-Z])/, "").trim();
  if (out.length > 120) out = `${out.slice(0, 117).replace(/\s+\S*$/, "")}…`;
  return out || t;
}

/** "Chiropractic Practice for Sale in Fairbanks, Alaska| BizTrader" → without the site's own name. */
function stripSiteName(title: string, pageUrl: string): string {
  const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const m = title.match(/^(.{8,}?)\s*(?:\||\s[–—-]\s)\s*([^|]{3,40})$/);
  if (!m) return title;
  const site = squash(new URL(pageUrl).hostname.replace(/^www\./, "").split(".").slice(0, -1).join(""));
  const tail = squash(m[2].replace(/\.(?:com|net|org)$/i, ""));
  return tail.length >= 4 && (site === tail || site.startsWith(tail) || tail.startsWith(site)) ? m[1].trim() : title;
}

/** Category tags, status badges and labels that cards sometimes put where a headline would be. */
/**
 * Never a deal headline: raw "Date Created: …" labels, bare phone numbers, and buy-side mandates / acquisition searches
 * ("Client Seeking…", "Wanted:", "Complementary … contractor", "Acquisition criteria").
 */
/** Country / continent names only (not US regions like "Midwest"). */
const NON_CORE_INTL = /\b(canada|europe|ireland|united kingdom|u\.?k\.?|england|scotland|wales|mexico|caribbean|greece|cyprus|turkey|israel|india|china|japan|australia|new zealand|germany|france|spain|italy|portugal|netherlands|switzerland|sweden|norway|poland|brazil|argentina|dubai|uae|south africa|nigeria|philippines|singapore|hong kong)\b/i;
export const NON_DEAL_TITLE = /^\s*date created\s*:|^\s*\d[\d\s().+-]{7,}\s*$|^\s*(client\s+seeking|seeking\s+(acquisitions?|to acquire)|buyers?\s+(looking|seeking)|buyer\s+looking\s+for|looking\s+to\s+acquire|wanted\s*:|acquisition\s+criteria|invest\s+in\b|.{0,80}\b(realty\s+corporation|transaction\s+advisory)\b|acquirer\s+seeking|complementary\b.{0,60}\b(contractor|company|business|firm)s?\b)/i;
export const isNonDealTitle = (t?: string | null) => Boolean(t) && NON_DEAL_TITLE.test(t!);
/** Title-level junk, a "$1" placeholder asking price (minority / consumer pitch), or a non-US location — never a US acquisition target. */
/** Broker slogan copy ("National Reach, Local Expertise", "Your Trusted Partner in Selling"). */
const MARKETING_WORDS = /\b(reach|expertise|expert|trusted|trust|partner(ship)?|results?|excellence|integrity|experience[ds]?|proven|success(ful)?|guarantee[ds]?|maximi[sz]e|value|local|national(ly)?|nationwide|global|confidential(ity)?|professional(ism)?|dedicated|commitment|solutions for|selling your|sell your|buy or sell|why (choose|us)|we (help|sell|buy|are)|your (business|future|legacy|partner|goals)|our (team|clients|process|approach)|serving|since \d{4}|award|leading|premier|top[- ]rated|personali[sz]ed|tailored|strategic|growth|exit planning|valuation)\b/gi;
const BUSINESS_NOUN = /\b(compan(y|ies)|business|firm|contractor|contracting|services?|agency|manufactur\w*|machin\w*|shop|clinic|practice|distribut\w*|provider|store|route|franchise|operator|wholesale|supplier|fabricat\w*|welding|plant|facility|lab(oratory)?|carrier|trucking|logistics|staffing|hvac|plumbing|electrical|roofing|landscap\w*|cleaning|janitorial|care|health|medical|dental|pharmacy|restaurant|bar|cafe|salon|school|academy|center|centre|warehouse|construction|installer|repair|maintenance|transport\w*|msp|software|saas|printing|packaging|rental|marina|farm|hotel|motel|winery|brewery|bakery)\b/i;
export function isMarketingTagline(title?: string | null): boolean {
  const t = (title ?? "").trim();
  if (!t || t.split(/\s+/).length > 10 || /\$\s?\d|\d{3,}/.test(t) || BUSINESS_NOUN.test(t)) return false;
  return (t.match(MARKETING_WORDS) ?? []).length >= 2 || (/,/.test(t) && (t.match(MARKETING_WORDS) ?? []).length >= 1 && t.split(/\s+/).length <= 6);
}

export function isNonDealListing(l: { title?: string | null; askingPrice?: number | null; locationText?: string | null; state?: string | null }): boolean {
  if (isNonDealTitle(l.title) || /^\s*seeking\b/i.test(l.title ?? "") || isMarketingTagline(l.title)) return true;
  if (l.askingPrice != null && l.askingPrice > 0 && l.askingPrice <= 1) return true;
  if (!l.state && (NON_CORE_INTL.test(l.locationText ?? "") || NON_CORE_INTL.test((l.title ?? "").slice(0, 40)))) return true;
  return false;
}

const JUNK_PREFIX = /^(call (now|us|today)|click|view (listing|details)|request (info|cim)|contact (us|broker))\b|^(?:[A-Za-z*/ .]{0,20}\b)?(?:price|revenue|sales|cash ?flow|ebitda|sde|profit|income|benefit|payment|rent|asking|inventory|date|id|number|phone)[A-Za-z*/ .]{0,12}:\s*(\$|-|\d)|^[A-Za-z*/ .]{2,30}:\s*(?:-|\$?\s?[\d.,]+\s*[kKmM]*)\s*$/i;
export const JUNK_TITLE = /^(any business|business for sale|businesses for sale|featured( listing| deal)?|active|pending|sold|asking price|price|franchise opportunity|hot listing|new listing|call now|call us|start your|view (details|listing)|learn more|\w+( \/ \w+)?)$/i;

/** Field labels and sign-up prompts a page can carry where its headline should be ("Annual Revenue", "Unlock this listing …"). */
const LABEL_TITLE = /^(?:first made money|monetization|net profit)$|^(?:(?:annual|gross|total|net|yearly|asking|sale|listing|business) )*(?:revenues?|sales|profit|income|cash flow|earnings|ebitda|sde|price|location|description|overview|details|summary|financials)\s*:?$|^(?:unlock|sign (?:in|up)|log ?in|register|subscribe|join)\b.*\blistings?\b/i;
const isLabelTitle = (t: string) => LABEL_TITLE.test(t.trim());

const PERSON_NAME = /^[A-Z][a-z]+(?: [A-Z]\.?)? [A-Z][a-zA-Z'’-]+$/;
/** "Ethan Alexander": reads like a person, not a business. */
export const looksLikePersonName = (t?: string | null) => Boolean(t) && PERSON_NAME.test(t!.trim()) && !BUSINESS_NOUN.test(t!);
/** The page introduces this name as its advisor or broker. */
const isAdvisorName = (t: string, text: string) =>
  looksLikePersonName(t) && new RegExp(`\\b(?:advisor|adviser|broker|agent|listed by|contact|presented by)\\b[^\\n]{0,30}\\n?\\s*${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text);

/** No headline on the card: build one from its category tag + location ("Wholesale Business — Kings County, NY"). */
function composedTitle(text: string): string | null {
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const category = lines.find((l) => l.length >= 4 && l.length <= 40 && !/\d|\$/.test(l) && !JUNK_PREFIX.test(l) && !/^(owner|weekly benefit|new listing|featured|active|pending|sold|view listing)$/i.test(l) && !looksLikeLocation(l));
  const county = lines.map((l) => l.match(/^county\s*:\s*([A-Z][A-Za-z .]+)$/i)?.[1]).find(Boolean);
  const place = lines.find((l) => looksLikeLocation(l) || /,\s*[A-Z]{2}$/.test(l)) ?? (county ? `${county} County` : undefined);
  const id = text.match(/\blisting\s*#?\s*(\d{3,})/i)?.[1];
  if (!category && !place) return null;
  return [category ?? "Business", place].filter(Boolean).join(" — ") + (id ? ` (#${id})` : "");
}

/** "/properties/high-volume-restaurant-bar-aeur-24m-gross-2" → "High Volume Restaurant Bar 24m Gross". */
function slugTitle(href: string): string | null {
  try {
    const seg = decodeURIComponent(new URL(href).pathname.split("/").filter(Boolean).pop() ?? "");
    const words = seg.replace(/\.[a-z]{2,4}$/i, "").replace(/-\d{1,2}$/, "").split(/[-_]+/).filter((w) => w && !/^(aeur|amp|nbsp)$/i.test(w));
    if (words.length < 3 || /^\d+$/.test(seg)) return null;
    return words.map((w) => (/^\d/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ").slice(0, 120);
  } catch {
    return null;
  }
}

/** First line of card text that reads like a headline. */
function headlineFromText(text: string, banned: Set<string> = new Set()): string | null {
  for (const raw of text.split("\n")) {
    let l = raw.replace(/\s+/g, " ").trim();
    if (l.length > 160) l = cleanTitle(l); // glued card text → its headline
    if (JUNK_PREFIX.test(l) || isLabelTitle(l) || NON_DEAL_TITLE.test(l) || banned.has(l.toLowerCase())) continue;
    const words = l.split(" ").length;
    if (l.length < 12 || l.length > 160 || words < 3) continue;
    if (JUNK_TITLE.test(l) || looksLikeLocation(l) || /^(revenue|sales|cash flow|ebitda|sde|price|asking|location|listing|industry|state|city|county)\b/i.test(l) || /^\$/.test(l)) continue;
    return l;
  }
  return null;
}

/** A saved title that isn't the listing's headline. Null when the title is fine; otherwise says why. */
export function titleProblem(title: string): string | null {
  if (isLabelTitle(title)) return "a label from the page, not a headline";
  if (looksLikeLocation(title) && !/ — /.test(title)) return "a location, not a headline";
  if (looksLikePersonName(title)) return "the advisor's name";
  return null;
}
/** The headline on a saved listing card. */
export const headlineFromCard = (card: string): string | null => {
  const h = headlineFromText(card, new Set(["with real estate", "business for sale"]));
  return h && cleanTitle(h.replace(/\s*(?:\.{3}|…)?\s*read more$/i, "…"));
};
export const tidyTitle = (title: string, pageUrl: string) => stripSiteName(cleanTitle(title), pageUrl);

function titleFromHref(href: string): string | null {
  try {
    const file = decodeURIComponent(new URL(href).pathname.split("/").pop() ?? "");
    const t = file.replace(/\.(pdf|html?)$/i, "").replace(/[_-]+/g, " ").replace(/\bteaser\b/i, "").replace(/\s+/g, " ").trim();
    return t.length >= 6 ? t : null;
  } catch {
    return null;
  }
}

export function extractListings(html: string, pageUrl: string, cfg: ScraperConfig, knownFirms: KnownFirm[]): ScrapedListing[] {
  const $ = cheerio.load(html);
  $("script,style,noscript,svg,select,option,nav,footer,[role=navigation]").remove();
  const raw: { text: string; title: string | null; url: string | null }[] = findCards($).map((card) => ({
    text: blockText($, card),
    title: pickTitle($, card),
    url: pickUrl($, card, pageUrl, cfg.linkPattern),
  }));
  if (!raw.length && cfg.linkPattern) {
    for (const s of segmentByLinks($, pageUrl, cfg.linkPattern)) raw.push({ text: s.text, title: s.title, url: s.url });
  }
  if (!raw.length && cfg.singleListing !== false) {
    // single-listing page: use the densest financial block
    const best = $("main,article,.entry-content,#content,body")
      .toArray()
      .map((el) => ({ el: el as Element, n: (deglue($(el).text()).match(FIN_PAIR) ?? []).length }))
      .filter((x) => x.n >= 2)
      .sort((a, b) => b.n - a.n)[0];
    if (best && best.n <= 8) raw.push({ text: blockText($, best.el), title: $("h1").first().text().trim() || null, url: null });
  }

  // A "title" shared by several cards on one page is a category tag ("With Real Estate"), not a headline.
  const titleCounts = new Map<string, number>();
  for (const r of raw) if (r.title) titleCounts.set(r.title.trim().toLowerCase(), (titleCounts.get(r.title.trim().toLowerCase()) ?? 0) + 1);
  const repeated = new Set([...titleCounts].filter(([, n]) => n >= 2 && raw.length >= 3).map(([t]) => t));
  for (const f of knownFirms) repeated.add(f.name.trim().toLowerCase()); // a brokerage name is never the deal title

  const out: ScrapedListing[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const fromCard = r.title && !repeated.has(r.title.trim().toLowerCase()) && !JUNK_TITLE.test(r.title.trim()) && !isLabelTitle(r.title) && !JUNK_PREFIX.test(r.title) && !NON_DEAL_TITLE.test(r.title) && !looksLikeLocation(r.title) ? r.title : null;
    let title =
      (cfg.titleFromLink && r.url ? titleFromHref(r.url) : null) ??
      fromCard ??
      headlineFromText(r.text, repeated) ??
      (r.url && !/\.pdf$/i.test(r.url) ? slugTitle(r.url) : null) ??
      composedTitle(r.text) ??
      "Untitled listing";
    // Closed deals are not opportunities
    if (/\b(sold|closed)\b\s*[!)]?\s*$|^\s*sold\b|[–\-|]\s*sold\b/i.test(title)) continue;
    title = cleanTitle(title);
    if (NON_DEAL_TITLE.test(title) || /^\s*seeking\b/i.test(title)) continue; // buy-side search / date label / phone number — not a listing
    const parsed = parseListingText(r.text, { knownFirms, title });
    if (!parsed.state && cfg.defaultState) {
      parsed.state = cfg.defaultState;
      const county = r.text.match(/county\s*:\s*([A-Z][A-Za-z .]+)/i)?.[1]?.trim();
      if (county && county !== "-" && !parsed.locationText) parsed.locationText = `${county} County, ${cfg.defaultState}`;
    }
    const labeledFin = parsed.revenue != null || parsed.ebitda != null || parsed.cashFlow != null;
    // a lone price with no detail link is usually a marketing tile, not a listing
    if (!labeledFin && parsed.askingPrice == null) continue;
    // no deep link to this listing → drop the card rather than link to the index page
    if (!r.url) continue;
    const listingUrl = r.url;
    if (seen.has(listingUrl)) continue;
    seen.add(listingUrl);
    out.push({ ...parsed, title, listingUrl, rawText: r.text.slice(0, 4000), syntheticUrl: /\.pdf$/i.test(r.url) });
  }
  return out;
}

/** For index pages that only link out to single-listing pages (e.g. Condor). */
export function extractListingLinks(html: string, pageUrl: string, pattern: RegExp): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();
  $("a[href]").each((_, a) => {
    try {
      const abs = resolveDealUrl($(a).attr("href")!, pageUrl);
      if (abs && pattern.test(abs) && isValidDealDetailUrl(abs, pageUrl)) urls.add(abs);
    } catch {
      /* ignore */
    }
  });
  return [...urls];
}

export function listingFromDetailPage(html: string, url: string, knownFirms: KnownFirm[]): ScrapedListing | null {
  const { text } = extractDetail(html, knownFirms);
  const $ = cheerio.load(html);
  const title = cleanTitle(($("h1").first().text() || $("title").text().split(/[|–]/)[0] || "Untitled listing").replace(/\s+/g, " ").trim());
  const p = parseListingText(text, { knownFirms, title });
  if (p.revenue == null && p.ebitda == null && p.cashFlow == null && p.askingPrice == null && !p.sector) return null;
  return { ...p, title, listingUrl: url, rawText: joinRawText(text.slice(0, 1000), extractDescription(html), text), syntheticUrl: false };
}

/** Headings over boxes of other listings: "Listings You May Also Like", "Similar Businesses". */
const OTHER_LISTINGS = "(?:(?:related|similar|other|more|featured|recommended) (?:listings|businesses|opportunities|deals)\\b|(?:(?:other |more )?(?:listings|businesses|opportunities|deals) )?(?:that )?you (?:may|might) (?:also )?(?:like|be interested))";
const OTHER_LISTINGS_HEADING = new RegExp(`^${OTHER_LISTINGS}`, "i");
const OTHER_LISTINGS_SPLIT = new RegExp(`\\n\\s*${OTHER_LISTINGS}`, "i");
/** The start of another listing's card: a status badge directly above a price. */
const STATUS_CARD = /\n\s*(?:ACTIVE|PENDING|SOLD|UNDER CONTRACT)\s*\n(?:\s*Price Reduced\s*\n)?\s*\$[\d,]{4,}/;
/** The part of a page's text that is about the listing itself. */
export const ownListingText = (text: string) => text.split(OTHER_LISTINGS_SPLIT)[0].split(STATUS_CARD)[0];
/** Drops other listings' cards, and an "also like" heading with everything after it. */
function dropOtherListings($: cheerio.CheerioAPI): void {
  // a listing's own page has no list entry with a price and a link: those are cards for other listings
  $('[itemprop=itemListElement],[itemtype$="/ListItem"]').filter((_, el) => /\$\s?\d/.test($(el).text()) && $(el).find("a[href]").length > 0).remove();
  const head = $("h1,h2,h3,h4,h5,h6").filter((_, el) => /\byou (?:may|might)\b/i.test($(el).text()) && OTHER_LISTINGS_HEADING.test($(el).text().replace(/\s+/g, " ").trim())).first();
  for (let node = head; node.length && !node.is("body"); ) {
    const parent = node.parent();
    node.nextAll().remove();
    if (node.is(head)) node.remove();
    node = parent as typeof head;
  }
}

export function extractDetail(html: string, knownFirms: KnownFirm[]): { text: string; parsed: ParsedListing } {
  const $ = cheerio.load(html);
  $("script,style,noscript,svg,select,option,nav,footer,header,aside,form,[role=navigation]").remove();
  // other listings' numbers must not leak into this one
  $("div,section,ul").filter("[class*=related],[class*=similar],[id*=related],[id*=similar]").remove();
  dropOtherListings($);
  const root = $("main,article,.entry-content,#content,.content").first();
  const el = (root.length ? root : $("body")).get(0);
  const full = el ? blockText($, el) : "";
  const text = ownListingText(full).slice(0, 20_000);
  return { text, parsed: parseListingText(text, { knownFirms }) };
}

const DESCRIPTION_HEADING = /^(?:(?:business|company|listing|full|property|detailed|general|executive) )?(?:description|overview|summary)\s*:?$|^about (?:the|this) (?:business|company|opportunity)\s*:?$/i;
const DESCRIPTION_END = /^(?:disclaimer|contact (?:us|the|broker|agent|seller|information)|request (?:more )?info|(?:sign|register|log)[- ]?(?:in|up)|related|similar|share this|about the (?:broker|agent)|listed by|the information (?:in|on|contained))/i;
const MIN_DESCRIPTION = 120;

/**
 * The listing's own write-up, in full: a description block, the text under a "Business Description" heading or the
 * page's structured data, else the page's paragraphs. Null when the page has none.
 */
export function extractDescription(html: string): string | null {
  const $ = cheerio.load(html);
  const structured = listingJsonLd($).description?.replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").trim();
  const meta = ($('meta[property="og:description"]').attr("content") ?? $('meta[name="description"]').attr("content"))?.trim();
  $("script,style,noscript,svg,select,option,nav,footer,header,aside,form,button,[role=navigation]").remove();
  $("div,section,ul").filter("[class*=related],[class*=similar],[id*=related],[id*=similar],[class*=disclaimer]").remove();
  dropOtherListings($);
  const tidy = (t: string) => {
    const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
    const end = lines.findIndex((l, i) => i > 0 && (DESCRIPTION_END.test(l) || OTHER_LISTINGS_HEADING.test(l)));
    return (end > 0 ? lines.slice(0, end) : lines).join("\n");
  };
  const found: string[] = structured ? [structured] : [];
  $("[itemprop=description],[class*=description],[id*=description],[class*=overview],[id*=overview]").each((_, el) => void found.push(tidy(blockText($, el))));
  $("h1,h2,h3,h4,h5,h6,strong,b,dt,th,label,span,div,p").each((_, el) => {
    if (!DESCRIPTION_HEADING.test($(el).text().replace(/\s+/g, " ").trim())) return;
    // the text follows the heading, or follows the element that wraps the heading alone
    let head = $(el);
    for (let up = 0; up < 3; up++) {
      const parts: string[] = [];
      for (let next = head.next(); next.length && !next.is("h1,h2,h3,h4,h5,h6"); next = next.next()) parts.push(blockText($, next.get(0)!));
      const text = tidy(parts.join("\n"));
      if (text.length >= MIN_DESCRIPTION) return void found.push(text);
      const parent = head.parent();
      if (!parent.length || parent.is("body,main,article")) return;
      head = parent;
    }
  });
  // a class like "description" can also wrap the whole page: skip anything too long to be one listing's text
  const best = found.filter((t) => t.length >= MIN_DESCRIPTION && t.length <= 15_000).sort((a, b) => b.length - a.length)[0];
  if (best) return best;
  const root = $("main,article,.entry-content,#content,.content").first();
  const el = (root.length ? root : $("body")).get(0);
  const prose = el ? tidy(blockText($, el)).split("\n").filter((l) => l.length >= 60 && /[a-z]{3,} [a-z]{2,} /i.test(l)).join("\n") : "";
  if (prose.length >= MIN_DESCRIPTION) return prose;
  return meta && meta.length >= MIN_DESCRIPTION ? meta : null;
}

/** schema.org node types that describe the listing itself (Organization / LocalBusiness are usually the broker). */
const LISTING_TYPES = /^(product|offer|realestatelisting|itempage|listing)$/i;

function listingJsonLd($: cheerio.CheerioAPI) {
  const out: { name?: string; description?: string; price?: number; city?: string; state?: string; zip?: string; address?: string } = {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const walk = (n: unknown, depth: number) => {
    if (!n || typeof n !== "object" || depth > 6) return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, depth + 1));
    const o = n as Record<string, unknown>;
    if ([o["@type"]].flat().some((t) => typeof t === "string" && LISTING_TYPES.test(t)) && !isLabelTitle(str(o.name) ?? "")) { // BusinessBroker.net: {"@type":"Offer","name":"Annual Revenue","price":605436}
      out.name ??= str(o.name);
      out.description ??= str(o.description);
      const offer = [o.offers ?? o].flat()[0] as Record<string, unknown> | undefined;
      const price = Number(String(offer?.price ?? "").replace(/[$,]/g, ""));
      if (price >= 1_000) out.price ??= price; // "$1" / "$2" are placeholders
      const a = (o.address ?? (offer?.availableAtOrFrom as Record<string, unknown> | undefined)?.address) as Record<string, unknown> | undefined;
      if (a && typeof a === "object") {
        out.city ??= str(a.addressLocality);
        out.state ??= str(a.addressRegion);
        out.zip ??= str(a.postalCode);
        out.address ??= str(a.streetAddress);
      }
    }
    Object.values(o).forEach((v) => walk(v, depth + 1));
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walk(JSON.parse($(el).text()), 0);
    } catch {
      /* invalid JSON-LD */
    }
  });
  return out;
}

export interface DetailPage {
  /** Canonical link, else the final (redirected) URL. Null when that is a homepage / directory page. */
  url: string | null;
  text: string;
  title: string | null;
  description: string | null;
  parsed: ParsedListing;
}

export function parseDetailPage(html: string, finalUrl: string, sourceUrl: string, knownFirms: KnownFirm[]): DetailPage {
  const $ = cheerio.load(html);
  const ld = listingJsonLd($);
  const meta = (sel: string) => $(sel).attr("content")?.trim() || null;
  const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");
  const final = resolveDealUrl(finalUrl);
  const href = $('link[rel="canonical"]').attr("href");
  const canonical = href ? resolveDealUrl(href, finalUrl) : null;
  // many sites point canonical at the homepage — only trust a deep link on the same host
  const url =
    final && canonical && host(canonical) === host(final) && isValidDealDetailUrl(canonical, sourceUrl)
      ? canonical
      : final && isValidDealDetailUrl(final, sourceUrl) ? final : null;
  const firms = new Set(knownFirms.map((f) => f.name.trim().toLowerCase()));
  const { text, parsed } = extractDetail(html, knownFirms);
  const title =
    [ld.name, $("h1").first().text(), meta('meta[property="og:title"]')?.split(/\s[|–]\s/)[0]]
      .map((t) => stripSiteName(cleanTitle((t ?? "").replace(/\s+/g, " ").trim()), finalUrl))
      .find((t) => t.length >= 8 && !firms.has(t.toLowerCase()) && !JUNK_TITLE.test(t) && !isLabelTitle(t) && !isAdvisorName(t, text) && !NON_DEAL_TITLE.test(t) && !looksLikeLocation(t)) ?? null;
  if (ld.price) Object.assign(parsed, { askingPrice: ld.price, priceUnlabeled: false });
  const state = ld.state?.toUpperCase();
  if (state && STATE_CODES.has(state)) {
    Object.assign(parsed, { state, city: ld.city ?? null, zip: ld.zip ?? null, address: ld.address ?? null, locationText: [ld.city, state].filter(Boolean).join(", ") });
  }
  const description = extractDescription(html);
  return { url, text, title, description, parsed };
}

export async function loadPage(ctx: ScrapeContext, url: string, mode: ScraperConfig["playwright"] = "never", detail = false): Promise<{ html: string; method: "http" | "playwright" | "unblock"; url?: string }> {
  if (mode === "always") return { html: await ctx.render(url), method: "playwright" };
  let httpErr: string | null = null;
  let blocked = false;
  let shell = "";
  try {
    const { status, html, url: finalUrl } = await ctx.fetchHttp(url);
    if (status < 400 && isChallenge(html)) {
      httpErr = "Cloudflare challenge";
      blocked = true;
    } else if (status < 400) {
      if (!isSpaShell(html)) return { html, method: "http", url: finalUrl };
      // Tier 1b: hidden JSON / WP REST before paying for a headless render
      const synth = detail ? "" : extractHiddenJson(html, url) || (await fetchWpJson(url));
      if (synth) return { html: html + "\n" + synth, method: "http" };
      if (detail && /<h1[\s>]|application\/ld\+json/i.test(html)) return { html, method: "http", url: finalUrl };
      shell = html;
      httpErr = isBotWall(html) ? "CAPTCHA / bot-wall challenge page" : "JS-rendered SPA shell";
    } else {
      httpErr = `HTTP ${status}`;
      blocked = status === 403 || status === 429 || status === 503;
    }
  } catch (e) {
    httpErr = (e as Error).message;
  }
  // Tier 2: managed headless / unblock API
  if (blocked || shell) {
    try {
      const html = await unblockFetch(url, ctx.unblockMs);
      if (html && !isSpaShell(html) && !isChallenge(html)) return { html, method: "unblock" };
      if (html === null && mode !== "fallback") throw new Error(`${httpErr}; ${NEEDS_API_KEY}`);
    } catch (e) {
      if ((e as Error).message.includes("Needs Unblocker Key")) {
        if (mode !== "fallback" || !ctx.playwrightEnabled) throw e;
      } else httpErr = `${httpErr}; unblock failed: ${(e as Error).message}`;
    }
  }
  if (mode === "fallback") {
    try {
      return { html: await ctx.render(url), method: "playwright" };
    } catch (e) {
      throw new Error(`${httpErr}; headless fallback failed: ${(e as Error).message}`);
    }
  }
  throw new Error(httpErr ?? "fetch failed");
}
