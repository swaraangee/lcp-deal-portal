/** "Refresh Deal Feed" orchestrator. Server-only. */
import { prisma } from "./db";
import { classifySector, NON_CORE_REGION, STATE_NAME_LIST, stateFromName } from "./criteria";
import { assessDeal, dedupeKey, fitFields, prepareDeal } from "./deals";
import { checkFinancials, mergeFlags, savedFlags } from "./financials";
import { hasReadDescription, joinRawText } from "./fit-check";
import { LIMITS } from "./limits";
import { choosePlace } from "./listing-place";
import { findWebsiteDuplicate, purgeJunkWebsiteDeals, purgeStaleWebsiteDeals, WEBSITE_ORIGIN, websiteIdentity } from "./website-deals";
import { mergeFigures, summarize } from "./parse";
import { robotsAllows } from "./robots";
import { fetchLinkedText, locationFromDocs } from "./extractors/location-deep";
import { isBotWall, isMarketingTagline, isNonDealListing, parseDetailPage, extractListingLinks, extractListings, listingFromDetailPage, loadPage, looksLikePersonName, SCRAPERS, unblockerConfigured, ScrapeContext, type ScrapedListing, type ScraperConfig } from "./scrapers";
import { isBareHomepage, isValidDealDetailUrl } from "./deal-url";
import { domainOf, platformName } from "./sources";
import { ensureConfig, loadMandate } from "./mandate";
import { redactSecrets } from "./source-health";
import { loadSourceHealth, recordSourceHealth } from "./source-health-lcp";
import type { SourceRunResult } from "./types";

/**
 * Serverless-safe design (Vercel): a refresh is a RefreshLog row holding the queue of pending source ids.
 * Each call to runStep() scrapes sources until its time budget is spent, persists progress, and returns —
 * no work is left running after the response. The client (or cron) calls runStep() again until done.
 * A DB lease (lockedUntil) guarantees only one step scrapes at a time, even if two teammates click Refresh.
 */
const STALE_MS = 15 * 60_000; // a running log untouched this long is considered abandoned
const SOURCE_CONCURRENCY = 3;
export const STEP_BUDGET_MS = Number(process.env.REFRESH_STEP_BUDGET_MS ?? 25_000); // start no new source after this (60 s limit incl. overrun)
const HARD_EXTRA_MS = 12_000; // a source still running at budget+extra is re-queued and resumed next step

export interface RefreshSnapshot {
  id: string;
  status: string;
  sourcesAttempted: number;
  sourcesSucceeded: number;
  totalSources: number;
  remaining: number;
  listingsFound: number;
  newDeals: number;
  duplicates: number;
  startedAt: string;
  finishedAt: string | null;
  busy?: boolean;
  details: SourceRunResult[];
}

export async function snapshot(logId: string, busy = false): Promise<RefreshSnapshot | null> {
  const log = await prisma.refreshLog.findUnique({ where: { id: logId } });
  if (!log) return null;
  const details: SourceRunResult[] = log.details ? JSON.parse(log.details) : [];
  const pendingIds: string[] = log.pending ? JSON.parse(log.pending) : [];
  // a re-queued source is both in details and pending — count each source once
  const pendingNames = pendingIds.length ? (await prisma.source.findMany({ where: { id: { in: pendingIds } }, select: { name: true } })).map((s) => s.name) : [];
  const remaining = pendingNames.length;
  const totalSources = new Set([...details.map((d) => d.source), ...pendingNames]).size;
  return {
    id: log.id, status: log.status, sourcesAttempted: log.sourcesAttempted, sourcesSucceeded: log.sourcesSucceeded,
    totalSources, remaining, listingsFound: log.listingsFound, newDeals: log.newDeals, duplicates: log.duplicates,
    startedAt: log.startedAt.toISOString(), finishedAt: log.finishedAt?.toISOString() ?? null, busy, details,
  };
}

/**
 * Starts a refresh, or resumes the one already in progress (e.g. a teammate's, or one interrupted by a closed tab).
 * Every new scan (manual, daily cron or local) first applies the 30-day Website Deals retention cleanup.
 */
export async function startRefresh(trigger = "manual"): Promise<{ logId: string; resumed: boolean; purged?: number }> {
  const running = await prisma.refreshLog.findFirst({ where: { status: "running", updatedAt: { gt: new Date(Date.now() - STALE_MS) } }, orderBy: { startedAt: "desc" } });
  if (running) return { logId: running.id, resumed: true };
  await purgeJunkWebsiteDeals().catch((e: unknown) => console.error("Junk listing cleanup failed", e));
  const purged = await purgeStaleWebsiteDeals()
    .then((r) => r.purged)
    .catch((e: unknown) => {
      console.error("Website Deals retention cleanup failed", e); // never block the scan on it
      return 0;
    });
  await prisma.refreshLog.updateMany({ where: { status: "running" }, data: { status: "failed", finishedAt: new Date(), lockedUntil: null } });
  await ensureConfig();
  // Every Active source in the Source Directory: a tuned scraper config if one exists, else the generic one.
  const sources = await prisma.source.findMany({
    where: { active: true, OR: [{ scraperKey: { not: null } }, { url: { not: null } }] },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  const log = await prisma.refreshLog.create({ data: { trigger, pending: JSON.stringify(sources.map((s) => s.id)), details: "[]" } });
  return { logId: log.id, resumed: false, purged };
}

type KnownFirms = { name: string; domain: string | null }[];

/** Listings that are Out of Box on size or sector no matter where they are — skip the slow enrichment. */
function clearlyOutOfMandate(l: ScrapedListing) {
  const s = assessDeal({ ...l, origin: WEBSITE_ORIGIN });
  return s.fitBadge === "Out of Box" && (s.sizeFit === "fail" || s.sectorFit === "fail");
}

async function collectListings(ctx: ScrapeContext, cfg: ScraperConfig, urls: string[], knownFirms: KnownFirms, r: SourceRunResult, deadline = Infinity): Promise<ScrapedListing[]> {
  const all: ScrapedListing[] = [];
  const errors: string[] = [];
  let okPages = 0;
  for (const url of urls) {
    if (okPages > 0 && Date.now() > deadline) {
      errors.push(`time budget reached — ${urls.length - urls.indexOf(url)} pages left for the next run`);
      break;
    }
    if (!(await robotsAllows(url))) {
      errors.push(`${url} disallowed by robots.txt`);
      continue;
    }
    try {
      const { html, method } = await loadPage(ctx, url, cfg.playwright);
      if (r.method !== "playwright") r.method = method === "unblock" ? "playwright" : method;
      let listings: ScrapedListing[] = [];
      if (cfg.followLinks) {
        for (const link of extractListingLinks(html, url, cfg.followLinks).slice(0, 12)) {
          if (!(await robotsAllows(link))) continue;
          try {
            const page = await loadPage(ctx, link, cfg.playwright === "always" ? "always" : "never");
            const one = listingFromDetailPage(page.html, link, knownFirms);
            if (one) listings.push(one);
          } catch {
            /* skip unreachable listing page */
          }
        }
      } else {
        listings = extractListings(html, url, cfg, knownFirms);
      }
      if (!listings.length && !cfg.followLinks && method === "http" && cfg.playwright === "fallback" && !ctx.playwrightEnabled) {
        errors.push("Listings render with JavaScript — needs a headless browser; run `npm run refresh:local` to include this source");
      }
      // JS-rendered grid came back empty over HTTP → render it
      if (!listings.length && !cfg.followLinks && method === "http" && cfg.playwright === "fallback" && ctx.playwrightEnabled) {
        try {
          const rendered = await ctx.render(url);
          listings = extractListings(rendered, url, cfg, knownFirms);
          r.method = "playwright";
          if (!listings.length && isBotWall(rendered)) r.botWall = true;
        } catch {
          /* keep http result */
        }
      }
      if (!listings.length && isBotWall(html)) r.botWall = true;
      okPages++;
      // Card without a printed state on a state search page ("…/new-jersey-businesses-for-sale/"): that state, so
      // geography scores from the card even when the detail page can't be fetched
      const pageState = stateFromSearchUrl(url);
      if (pageState) {
        for (const l of listings) {
          if (l.state || NON_CORE_REGION.test(l.locationText ?? "")) continue;
          l.state = pageState;
          l.locationText = l.locationText ? `${l.locationText}, ${pageState}` : `${pageState} (inferred from state search page)`;
        }
      }
      all.push(...listings);
    } catch (e) {
      errors.push(`${urls.length > 1 ? `${url}: ` : ""}${(e as Error).message.slice(0, 200)}`);
    }
  }
  if (!okPages && errors.length) throw new Error(errors.join(" · "));
  if (errors.length) r.error = `Some pages failed: ${errors.join(" · ")}`.slice(0, 400);
  // same listing can appear on several state pages
  const seen = new Set<string>();
  return all.filter((l) => (seen.has(l.listingUrl) ? false : (seen.add(l.listingUrl), true)));
}

const STATE_SLUGS = STATE_NAME_LIST.map((name) => ({ code: stateFromName(name)!, re: new RegExp(`(?:^|[/_=-])${name.toLowerCase().replace(/\s+/g, "[-_+]")}(?:[/_.&?#-]|$)`) }));
/** The one US state a search / listings index page is about, from its URL — null when none or several match. */
function stateFromSearchUrl(url: string): string | null {
  let path: string;
  try {
    const u = new URL(url);
    path = decodeURIComponent(`${u.pathname}${u.search}`).toLowerCase();
  } catch {
    return null;
  }
  const hits = new Set<string>();
  let rest = path;
  for (const s of STATE_SLUGS) if (s.re.test(rest)) {
    hits.add(s.code);
    rest = rest.replace(s.re, "/"); // "west-virginia" must not also count as "virginia"
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/** Listed as marketplaces in the Source Directory, but the firm is the broker on every listing. */
const OWN_BROKER = /(^|\.)quietlight\.com$/i;

/**
 * Sources added from the Source Directory have no tuned config: scan their URL with the generic
 * repeated-listing-card extractor (headless fallback where available).
 */
function genericConfig(src: { name: string; url: string | null; type: string }): ScraperConfig | undefined {
  if (!src.url) return undefined;
  // BizBuySell / BizQuest (Cloudflare-protected): detail pages are /Business-Opportunity/<slug>/<id>/; cards carry Asking Price, Cash Flow, Revenue, EBITDA and "City, ST"
  const bbs = /(^|\.)(bizbuysell|bizquest)\.com$/i.test(domainOf(src.url) ?? "") ? { linkPattern: /\/Business-Opportunity\/[^/]+\/\d+\/?/i } : {};
  return { key: "generic", firm: platformName(src.name), url: src.url, marketplace: src.type !== "Broker Firm" && !OWN_BROKER.test(domainOf(src.url) ?? ""), playwright: "fallback", maxDetails: 6, ...bbs };
}

async function runSource(
  ctx: ScrapeContext,
  src: { id: string; name: string; url: string | null; scraperKey: string | null; type: string },
  allFirms: KnownFirms,
  hardDeadline: number,
): Promise<SourceRunResult & { incomplete?: boolean }> {
  const cfg = src.scraperKey ? SCRAPERS[src.scraperKey] : genericConfig(src);
  // a marketplace mentions itself on every page, but it is not the broker
  const knownFirms = cfg?.marketplace ? allFirms.filter((f) => f.name !== platformName(src.name)) : allFirms;
  const urls = rotatePages(cfg?.urls ?? [cfg?.url ?? src.url].filter((u): u is string => Boolean(u)), cfg?.pagesPerRun, cfg?.rotateStart);
  const r: SourceRunResult = { source: src.name, url: urls[0] ?? "", ok: false, method: "skipped", listingsFound: 0, newDeals: 0, duplicates: 0, newTitles: [] };
  if (!cfg || !urls.length) {
    r.error = !cfg ? `No scraper registered for key "${src.scraperKey}"` : "Source has no URL";
    return r;
  }
  if (urls.length > 1) r.url = `${urls[0]} (+${urls.length - 1} more pages)`;
  if (cfg.playwright === "always" && !ctx.playwrightEnabled && !unblockerConfigured()) {
    r.error = "Needs a headless browser (JavaScript-rendered site) — skipped on serverless. Run `npm run refresh:local` from a laptop to include it.";
    return r;
  }
  try {
    // Global Buyer-Mandate / Non-Deal rejection filter: buy-side searches, date labels and phone numbers are never saved
    const cards = (await collectListings(ctx, cfg, urls, knownFirms, r, hardDeadline - 15_000)).filter((l) => isValidDealDetailUrl(l.listingUrl, src.url));
    const listings = cards.filter((l) => !isNonDealListing(l));
    r.listingsFound = listings.length;
    // a slogan for a headline isn't proof there is no deal behind it: these are kept only if their description confirms a sector
    const slogans = cards.filter((l) => isMarketingTagline(l.title) && !isNonDealListing({ ...l, title: null }));
    const known = new Map<string, ScrapedListing>(); // already saved, by deal id
    // every valid card is saved; the first 15 per run also get Stage-2 detail data (0 = this source never fetches detail pages)
    const detailCap = cfg.maxDetails === 0 ? 0 : DETAIL_ENRICH_PER_RUN;
    let detailBudget = detailCap;
    for (const l of [...listings, ...slogans]) {
      const slogan = isMarketingTagline(l.title);
      if (slogan && (detailBudget <= 0 || l.syntheticUrl)) continue;
      if (Date.now() > hardDeadline) {
        // Out of time on this serverless invocation: re-queue; saved listings are skipped as duplicates next step.
        return { ...r, ok: true, incomplete: true };
      }
      // Website Deals dedupe only against other Website Deals (never Email Dealflow): broker listing id, canonical URL, fingerprint.
      const identity = websiteIdentity(l);
      const firmGuess = cfg.marketplace ? l.brokerFirm : cfg.firm;
      const dupe = await findWebsiteDuplicate(src.id, identity, { ...l, brokerFirm: firmGuess });
      if (dupe) {
        if (dupe.kind === "existing" && !dupe.otherSource && !l.syntheticUrl) known.set(dupe.id, l);
        if (!slogan) r.duplicates++;
        continue;
      }
      let merged: ScrapedListing = l;
      // Stage 2 (capped per run): over the cap the card's own title, figures, location and deep link are saved as-is
      if (!l.syntheticUrl && detailBudget > 0) {
        if (await robotsAllows(l.listingUrl)) {
          detailBudget--;
          const enriched = await enrichFromDetail(ctx, cfg, l, src.url ?? urls[0], knownFirms, hardDeadline);
          if (enriched && isMarketingTagline(enriched.title)) {
            const fit = assessDeal({ ...enriched, origin: WEBSITE_ORIGIN });
            if (!fit.confirmed || fit.fitBadge === "Out of Box") continue;
            enriched.title = `${fit.subVertical ?? fit.sector} business${enriched.state ? ` — ${enriched.state}` : ""}`;
          }
          if (!enriched || isNonDealListing(enriched)) continue; // redirects to the bare homepage, or not a deal
          merged = enriched;
          if (await findWebsiteDuplicate(src.id, identity, { ...merged, brokerFirm: cfg.marketplace ? merged.brokerFirm : cfg.firm })) {
            r.duplicates++;
            continue;
          }
        }
      }
      if (isMarketingTagline(merged.title)) continue; // slogan whose page couldn't be read
      const skipEnrich = clearlyOutOfMandate(merged);
      // Undisclosed after the card + detail page: try linked PDFs / the listing page itself before giving up
      if (!merged.state && !merged.locationText && !skipEnrich) {
        const links = [...new Set(`${merged.rawText}\n${merged.listingUrl}`.match(/https?:\/\/[^\s<>")\]]+\.pdf\b[^\s<>")\]]*/gi) ?? [])].slice(0, 1);
        if (!links.length && !merged.syntheticUrl && !(detailBudget < detailCap)) links.push(merged.listingUrl);
        for (const url of links) {
          if (!(await robotsAllows(url))) continue;
          const found = locationFromDocs([await fetchLinkedText(url)]);
          if (found) {
            merged = { ...merged, city: merged.city ?? found.city, state: found.state, zip: merged.zip ?? found.zip, locationText: found.locationText };
            break;
          }
        }
      }
      const data = await prepareDeal({
        title: merged.title,
        summary: merged.summary,
        sector: merged.sector,
        subVertical: merged.subVertical,
        sectorWeight: merged.sectorWeight,
        finFlags: merged.finFlags,
        rawText: merged.rawText,
        sourceId: src.id,
        sourcePlatform: platformName(src.name),
        listingUrl: merged.listingUrl,
        revenue: merged.revenue,
        ebitda: merged.ebitda,
        cashFlow: merged.cashFlow,
        askingPrice: merged.askingPrice,
        address: merged.address,
        city: merged.city,
        state: merged.state,
        zip: merged.zip,
        locationText: merged.locationText,
        brokerFirm: cfg.marketplace ? merged.brokerFirm : cfg.firm,
        contactName: merged.contactName,
        workPhone: merged.workPhone,
        directPhone: merged.directPhone,
        email: merged.email,
        origin: WEBSITE_ORIGIN,
        skipDrive: skipEnrich,
      });
      const seenAt = new Date();
      const row = identity.listingKey
        ? await prisma.deal
            .upsert({
              where: { origin_listingKey: { origin: WEBSITE_ORIGIN, listingKey: identity.listingKey } },
              create: { ...data, ...identity, lastSeenAt: seenAt, createdAt: seenAt },
              update: { lastSeenAt: seenAt }, // already here (a concurrent step won the race) — never a second row
            })
            .catch((e: unknown) => {
              // same broker listing id under a different URL → the existing row is that listing
              if ((e as { code?: string }).code === "P2002") return null;
              throw e;
            })
        : null;
      if (!row || row.createdAt.getTime() !== seenAt.getTime()) {
        r.duplicates++;
        continue;
      }
      r.newDeals++;
      if (r.newTitles!.length < LIMITS.newTitlesPerSource) r.newTitles!.push(merged.title.slice(0, 160));
    }
    r.ok = true;
    if (detailCap) await readMissingDescriptions(ctx, cfg, known, src.url ?? urls[0], knownFirms, hardDeadline).catch(() => undefined); // optional: never fails the scan
    if (!listings.length && !r.error) r.error = "Page loaded but no listing cards with financials were found (layout may have changed or listings are gated).";
  } catch (e) {
    r.error = (e as Error).message.slice(0, 400);
  }
  return r;
}

const DESCRIPTIONS_PER_RUN = 3;
/**
 * Listings saved from their card alone (over the per-run detail cap, or the page was unreachable) wait in "Needs Review".
 * Each scan reads a few of their pages and checks the fit again, so every live listing ends up judged on its description.
 */
async function readMissingDescriptions(ctx: ScrapeContext, cfg: ScraperConfig, known: Map<string, ScrapedListing>, sourceUrl: string, knownFirms: KnownFirms, hardDeadline: number): Promise<void> {
  if (!known.size || Date.now() > hardDeadline - DETAIL_TIMEOUT_MS) return;
  const waiting = await prisma.deal.findMany({ where: { id: { in: [...known.keys()] }, origin: WEBSITE_ORIGIN, status: "New", fitBadge: "Needs Review" } });
  // random order, so pages that always fail can't hold up the rest
  const batch = waiting.filter((d) => !hasReadDescription(d.rawText)).sort(() => Math.random() - 0.5).slice(0, DESCRIPTIONS_PER_RUN);
  await Promise.all(
    batch.map(async (d) => {
      const l = known.get(d.id)!;
      if (!(await robotsAllows(l.listingUrl))) return;
      const page = await enrichFromDetail(ctx, cfg, l, sourceUrl, knownFirms, hardDeadline);
      if (!page || !hasReadDescription(page.rawText)) return;
      // the page only fills blanks: figures and location already saved stay as they are
      const { fin, flags } = checkFinancials({ revenue: d.revenue ?? page.revenue, ebitda: d.ebitda ?? page.ebitda, cashFlow: d.cashFlow ?? page.cashFlow, askingPrice: d.askingPrice ?? page.askingPrice });
      const place = d.state || d.locationText ? {} : { city: page.city, state: page.state, zip: page.zip, locationText: page.locationText };
      const next = { ...d, ...fin, ...place, summary: d.summary ?? page.summary?.slice(0, LIMITS.summary) ?? null, rawText: page.rawText.slice(0, LIMITS.rawText) };
      const fit = assessDeal({ ...next, finFlags: mergeFlags(fin, flags, page.finFlags, savedFlags(d.fitReasons, fin)) });
      await prisma.deal.update({
        where: { id: d.id },
        data: { ...fin, ...place, summary: next.summary, rawText: next.rawText, sector: fit.sector, subVertical: fit.subVertical, ...fitFields(fit), dedupeKey: dedupeKey(next) },
      });
    }),
  );
}

function mergeResult(prev: SourceRunResult | undefined, next: SourceRunResult): SourceRunResult {
  if (!prev) return next;
  // a re-queued source ran again: listings it saved last time now count as duplicates
  const newDeals = prev.newDeals + next.newDeals;
  const listingsFound = Math.max(prev.listingsFound, next.listingsFound, newDeals); // rotating pages can show different subsets per pass
  return { ...next, durationMs: (prev.durationMs ?? 0) + (next.durationMs ?? 0), listingsFound, newDeals, duplicates: Math.max(0, listingsFound - newDeals), newTitles: [...(prev.newTitles ?? []), ...(next.newTitles ?? [])].slice(0, LIMITS.newTitlesPerSource) };
}

/**
 * Scrapes queued sources until the time budget is used, then persists and returns.
 * Safe to call concurrently: only the lease holder works; others get a progress snapshot.
 */
export async function runStep(logId: string, budgetMs = STEP_BUDGET_MS): Promise<RefreshSnapshot | null> {
  const now = Date.now();
  const lease = await prisma.refreshLog.updateMany({
    where: { id: logId, status: "running", OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date(now) } }] },
    data: { lockedUntil: new Date(now + budgetMs + HARD_EXTRA_MS + 30_000) },
  });
  if (lease.count === 0) return snapshot(logId, true);

  const log = await prisma.refreshLog.findUniqueOrThrow({ where: { id: logId } });
  await loadMandate(); // classify + score new listings against the sectors / segments / keywords active in Neon right now
  const pending: string[] = log.pending ? JSON.parse(log.pending) : [];
  const results = new Map<string, SourceRunResult>((log.details ? (JSON.parse(log.details) as SourceRunResult[]) : []).map((r) => [r.source, r]));
  const sources = new Map((await prisma.source.findMany({ where: { id: { in: pending } } })).map((s) => [s.id, s]));
  const allSources = await prisma.source.findMany({ select: { name: true, url: true } });
  const knownFirms = allSources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) }));
  const health = await loadSourceHealth([...sources.values()]).catch(() => new Map<string, never>()); // telemetry never blocks a scan
  const ctx = new ScrapeContext();
  const softDeadline = now + budgetMs;
  const hardDeadline = softDeadline + HARD_EXTRA_MS;
  const requeue: string[] = [];

  const persist = async (final = false) => {
    const all = [...results.values()].sort((a, b) => a.source.localeCompare(b.source));
    const totals = all.reduce((t, r) => ({ found: t.found + r.listingsFound, added: t.added + r.newDeals, dupes: t.dupes + r.duplicates, ok: t.ok + (r.ok ? 1 : 0) }), { found: 0, added: 0, dupes: 0, ok: 0 });
    const left = [...requeue, ...pending];
    const done = final && left.length === 0;
    await prisma.refreshLog.update({
      where: { id: logId },
      data: {
        sourcesAttempted: all.length, sourcesSucceeded: totals.ok, listingsFound: totals.found, newDeals: totals.added, duplicates: totals.dupes,
        details: JSON.stringify(all), pending: JSON.stringify(left),
        ...(done ? { status: totals.ok === 0 ? "failed" : all.some((x) => !x.ok) ? "partial" : "success", finishedAt: new Date(), lockedUntil: null } : {}),
        ...(final && !done ? { lockedUntil: null } : {}),
      },
    });
    if (done) await prisma.appMeta.upsert({ where: { key: "lastRefreshed" }, create: { key: "lastRefreshed", value: new Date().toISOString() }, update: { value: new Date().toISOString() } });
  };

  const worker = async () => {
    while (pending.length && Date.now() < softDeadline) {
      const id = pending.shift()!;
      const src = sources.get(id);
      if (!src) continue; // source deleted since the refresh started
      const startedAt = Date.now();
      const r = await runSource(ctx, src, knownFirms, hardDeadline);
      r.durationMs = Date.now() - startedAt;
      if (r.error) r.error = redactSecrets(r.error);
      if (r.incomplete) requeue.push(id);
      const { incomplete: _i, ...clean } = r;
      void _i;
      const merged = mergeResult(results.get(src.name), clean);
      if (!r.incomplete) {
        const h = await recordSourceHealth(src.id, health.get(src.id), { ok: merged.ok, listings: merged.listingsFound, newListings: merged.newDeals, durationMs: merged.durationMs ?? null, error: merged.error, botWall: merged.botWall, at: new Date() });
        Object.assign(merged, { status: h.status, reason: h.reason, lastSuccessAt: h.lastSuccessAt });
      }
      results.set(src.name, merged);
      if (!r.incomplete) {
        await prisma.source.update({
          where: { id: src.id },
          data: { lastScrapedAt: new Date(), lastCheckedAt: new Date(), lastScrapeOk: r.ok && r.listingsFound > 0, lastScrapeNote: r.error ?? `${r.listingsFound} listings · ${r.newDeals} new · ${r.duplicates} duplicates (${r.method})` },
        });
      }
      await persist();
    }
  };
  try {
    await Promise.all(Array.from({ length: SOURCE_CONCURRENCY }, worker));
  } finally {
    await ctx.close();
    await persist(true);
  }
  return snapshot(logId);
}

const DETAIL_TIMEOUT_MS = 15_000;
const DETAIL_ENRICH_PER_RUN = 15;

/** A slice of a long page list, rotating by day, so every page is covered across consecutive runs. */
function rotatePages(urls: string[], perRun?: number, rotateStart = false): string[] {
  if (rotateStart) {
    // by hour, so repeat runs on one day differ too (24 h moves a 5-page list on by 4)
    const start = Math.floor(Date.now() / 3_600_000) % urls.length;
    return [...urls.slice(start), ...urls.slice(0, start)];
  }
  if (!perRun || urls.length <= perRun) return urls;
  const start = (Math.floor(Date.now() / 86_400_000) * perRun) % urls.length;
  return Array.from({ length: perRun }, (_, i) => urls[(start + i) % urls.length]);
}

/**
 * Stage 2: the listing's own page is authoritative; card values fill gaps. Non-destructive: a 403, timeout, SPA
 * shell or unconfirmed canonical keeps the card's title, figures, location and deep link. Null only when the link
 * redirects to the site's bare homepage.
 */
async function enrichFromDetail(ctx: ScrapeContext, cfg: ScraperConfig, l: ScrapedListing, sourceUrl: string, knownFirms: KnownFirms, hardDeadline: number): Promise<ScrapedListing | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const page = await Promise.race([
      loadPage(ctx, l.listingUrl, cfg.playwright === "always" ? "always" : "never", true),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("detail page timeout")), Math.max(5_000, Math.min(DETAIL_TIMEOUT_MS, hardDeadline - Date.now())));
      }),
    ]);
    const finalUrl = page.url ?? l.listingUrl;
    if (finalUrl !== l.listingUrl && isBareHomepage(finalUrl)) return null;
    const detail = parseDetailPage(page.html, finalUrl, sourceUrl, knownFirms);
    if (!detail.url) return l; // landed on a directory / soft-block page: trust the card, not this page
    const { text, parsed: d } = detail;
    // some sites put their slogan, or their advisor's name, in the h1
    const cardHasHeadline = l.title.split(/\s+/).length >= 3 && l.title !== "Untitled listing";
    const title = detail.title && !isMarketingTagline(detail.title) && !(cardHasHeadline && looksLikePersonName(detail.title)) ? detail.title : l.title;
    const pick = <T,>(a: T | null, b: T | null) => (a ?? b) as T | null;
    // location fields travel together so a card city is never paired with a detail-page state
    const place = choosePlace(l, d, title);
    const fin = mergeFigures(l, d, title);
    return {
      ...l,
      title,
      listingUrl: detail.url,
      ...fin,
      finFlags: mergeFlags(fin, d.finFlags, l.finFlags),
      address: place.address,
      city: place.city,
      state: place.state,
      zip: place.zip,
      locationText: place.locationText,
      brokerFirm: pick(l.brokerFirm, d.brokerFirm),
      contactName: pick(l.contactName, d.contactName),
      workPhone: pick(l.workPhone, d.workPhone),
      directPhone: pick(l.directPhone, d.directPhone),
      email: pick(l.email, d.email),
      // classify from the card + the top of the detail page only (sidebars list unrelated listings)
      ...(() => {
        if (l.sector) return { sector: l.sector, subVertical: l.subVertical, sectorWeight: l.sectorWeight };
        const c = classifySector(`${l.rawText}\n${text.slice(0, 2000)}`, title);
        return { sector: c.sector, subVertical: c.subVertical, sectorWeight: c.weight };
      })(),
      summary: detail.description?.slice(0, 600) || summarize(text.slice(0, 3000), title) || l.summary,
      rawText: joinRawText(l.rawText.split("\n---\n")[0], detail.description, text),
    };
  } catch {
    return l; // unreachable right now: keep the card data and its deep link
  } finally {
    clearTimeout(timer);
  }
}
