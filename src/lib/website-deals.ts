/**
 * Website Deals (Deal rows with origin "scrape"): identity, internal dedupe and 30-day retention. Server-only.
 *
 * Website Deals and Email Dealflow are kept completely separate — nothing here reads or matches email rows,
 * and email promotion never matches website rows (see promoteEmailDeal).
 */
import type { Prisma } from "@prisma/client";
import { isNonDealListing, SCRAPERS } from "./scrapers";
import { prisma } from "./db";
import { dedupeKey } from "./deals";
import { sameListing, type ListingFacts } from "./same-listing";
import { isShallowDealUrl, isTracking } from "./deal-url";

export const WEBSITE_ORIGIN = "scrape";
export const WEBSITE_RETENTION_DAYS = 30;
/** PurgedListing tombstones (retention purges and deals added to the CIM Tracker) expire after this long. */
export const TOMBSTONE_DAYS = 180;
const DAY_MS = 86_400_000;

/**
 * Canonical listing URL: lower-case host without "www.", https, tracking params removed, the remaining params
 * sorted, no fragment (except the portal's own "#lcp-" keys for cards without a link), no trailing slash.
 */
export function canonicalListingUrl(u?: string | null): string | null {
  const raw = u?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "http:") url.protocol = "https:";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    url.port = "";
    const keep = [...url.searchParams].filter(([k]) => !isTracking(k)).sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
    url.search = keep.length ? `?${new URLSearchParams(keep).toString()}` : "";
    url.hash = url.hash.startsWith("#lcp-") || /^#!?\/[^/?#]+/.test(url.hash) ? url.hash : "";
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString().replace(/\/(?=$|[?#])/, "");
  } catch {
    return raw.toLowerCase();
  }
}

const ID_PARAMS = ["listingid", "listing_id", "listing", "bizid", "businessid", "business_id", "lid", "id", "propertyid", "dealid", "refno"];
const cleanId = (v: string | null | undefined) => {
  const id = (v ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return /\d/.test(id) && id.length >= 3 && id.length <= 30 && /^[A-Z0-9][A-Z0-9_-]*$/.test(id) ? id : null;
};

/**
 * The broker's own listing number, from the listing URL (query param or path) or, failing that, the listing
 * card text ("Listing #12345", "Ref No: NJ-1042"). Only the card is read — detail pages carry other listings' ids.
 */
export function brokerListingIdOf(listingUrl: string | null | undefined, cardText?: string | null): string | null {
  if (listingUrl && !/#lcp-/.test(listingUrl)) {
    try {
      const url = new URL(listingUrl);
      const params = new Map([...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
      for (const k of ID_PARAMS) {
        const id = cleanId(params.get(k));
        if (id) return id;
      }
      const path = url.pathname.replace(/\/+$/, "");
      const inPath =
        path.match(/\/(?:listings?|business(?:es)?|opportunit(?:y|ies)|deals?|property|biz)\/(\d{3,12})(?:\/|$)/i)?.[1] ??
        path.match(/[-_/](\d{5,12})(?:\.(?:aspx?|html?|php))?$/i)?.[1];
      const id = cleanId(inPath);
      if (id) return id;
    } catch {
      /* fall through to the card text */
    }
  }
  const m = (cardText ?? "").match(/\b(?:listing|reference|ref|business|deal|property)\s*(?:#|no\.?|number|id)\s*[:#]?\s*#?\s*([A-Z]{0,4}-?\d[A-Z0-9-]{1,18})\b/i);
  return cleanId(m?.[1]);
}

export interface WebsiteIdentity {
  listingKey: string | null;
  brokerListingId: string | null;
}

export function websiteIdentity(l: { listingUrl: string; rawText?: string | null }): WebsiteIdentity {
  const card = (l.rawText ?? "").split("\n---\n")[0];
  return { listingKey: canonicalListingUrl(l.listingUrl), brokerListingId: brokerListingIdOf(l.listingUrl, card) };
}

export const tombstoneKeys = (sourceId: string | null, id: WebsiteIdentity) => [
  ...(id.listingKey ? [`url|${id.listingKey}`] : []),
  ...(sourceId && id.brokerListingId ? [`id|${sourceId}|${id.brokerListingId}`] : []),
];

export type WebsiteDuplicate = { kind: "existing"; id: string; otherSource?: boolean } | { kind: "purged" };

/**
 * Is this listing already a Website Deal (or one purged by retention)? Matches only origin "scrape" rows:
 * broker listing id within the same source → canonical URL → legacy un-keyed URL → broker + financials + city
 * → the same business on another source (see sameListing).
 * A match is stamped lastSeenAt so the team can tell which listings are still live.
 */
export async function findWebsiteDuplicate(
  sourceId: string,
  id: WebsiteIdentity,
  fingerprint: Parameters<typeof dedupeKey>[0] & ListingFacts & { listingUrl?: string | null },
): Promise<WebsiteDuplicate | null> {
  const keys = tombstoneKeys(sourceId, id);
  if (keys.length && (await prisma.purgedListing.findFirst({ where: { key: { in: keys } }, select: { key: true } }))) return { kind: "purged" };

  const where = { origin: WEBSITE_ORIGIN };
  const hit =
    (id.brokerListingId ? await prisma.deal.findUnique({ where: { sourceId_brokerListingId: { sourceId, brokerListingId: id.brokerListingId } }, select: { id: true } }) : null) ??
    (id.listingKey ? await prisma.deal.findUnique({ where: { origin_listingKey: { origin: WEBSITE_ORIGIN, listingKey: id.listingKey } }, select: { id: true } }) : null) ??
    (fingerprint.listingUrl ? await prisma.deal.findFirst({ where: { ...where, listingKey: null, listingUrl: fingerprint.listingUrl }, select: { id: true } }) : null) ??
    (await (async () => {
      const key = dedupeKey(fingerprint);
      return key ? prisma.deal.findFirst({ where: { ...where, dedupeKey: key }, select: { id: true } }) : null;
    })());
  if (!hit) {
    const copy = await findOnOtherSource(sourceId, fingerprint);
    if (!copy) return null;
    await prisma.deal.update({ where: { id: copy }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    return { kind: "existing", id: copy, otherSource: true };
  }
  await prisma.deal.update({ where: { id: hit.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  return { kind: "existing", id: hit.id };
}

/** Oldest Website Deal from a different source that advertises this same business at the same asking price. */
async function findOnOtherSource(sourceId: string, l: ListingFacts): Promise<string | null> {
  if (!l.askingPrice) return null;
  const rows = await prisma.deal.findMany({
    where: { origin: WEBSITE_ORIGIN, askingPrice: l.askingPrice, sourceId: { not: sourceId } },
    select: { id: true, title: true, rawText: true, state: true, revenue: true, cashFlow: true, askingPrice: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.find((r) => sameListing(l, r))?.id ?? null;
}

/**
 * A Website Deal the team has acted on counts as promoted to the active pipeline and is never purged:
 * status moved off "New" (Reviewed — or a legacy status), the legacy "Moved to CIM Tracker" tick,
 * notes written, or any activity-log entry (calls, emails, status changes, comments).
 */
const untouched: Prisma.DealWhereInput = {
  status: "New",
  movedToCimTracker: false,
  OR: [{ notes: null }, { notes: "" }],
  activity: { none: {} },
  assignedTo: null,
};

/**
 * 30-day retention for raw Website Deals: deletes origin "scrape" rows that first landed on the portal more than
 * 30 days ago (createdAt) and that nobody has worked. Leaves a key-only tombstone so the next scan doesn't
 * re-import a still-listed business as new. Email Dealflow rows and email-promoted deals are never touched.
 */
export async function purgeStaleWebsiteDeals(now = new Date()): Promise<{ purged: number; tombstonesExpired: number }> {
  const cutoff = new Date(now.getTime() - WEBSITE_RETENTION_DAYS * DAY_MS);
  const where: Prisma.DealWhereInput = { origin: WEBSITE_ORIGIN, createdAt: { lt: cutoff }, ...untouched };
  let purged = 0;
  for (;;) {
    const batch = await prisma.deal.findMany({ where, select: { id: true, sourceId: true, listingKey: true, brokerListingId: true }, take: 500 });
    if (!batch.length) break;
    const keys = batch.flatMap((d) => tombstoneKeys(d.sourceId, d));
    const [, del] = await prisma.$transaction([
      prisma.purgedListing.createMany({ data: keys.map((key) => ({ key, purgedAt: now })), skipDuplicates: true }),
      // re-check the conditions in the delete itself: a teammate may have picked the deal up in between
      prisma.deal.deleteMany({ where: { id: { in: batch.map((d) => d.id) }, ...where } }),
    ]);
    purged += del.count;
    if (batch.length < 500 || del.count === 0) break;
  }
  const { count: tombstonesExpired } = await prisma.purgedListing.deleteMany({ where: { purgedAt: { lt: new Date(now.getTime() - TOMBSTONE_DAYS * DAY_MS) } } });
  return { purged, tombstonesExpired };
}

/**
 * Removes Website Deals that were scraped as junk — "Date Created: …" labels, bare phone numbers and buy-side
 * mandates ("Client Seeking…", "Wanted:") — that nobody has worked. Tombstones keep them from coming back.
 */
export async function purgeJunkWebsiteDeals(): Promise<number> {
  const rows = await prisma.deal.findMany({
    where: { origin: WEBSITE_ORIGIN, ...untouched },
    select: { id: true, title: true, askingPrice: true, locationText: true, state: true, sourceId: true, listingKey: true, brokerListingId: true },
    take: 20_000,
  });
  const junk = rows.filter((d) => isNonDealListing(d));
  let deleted = 0;
  for (let i = 0; i < junk.length; i += 500) {
    const chunk = junk.slice(i, i + 500);
    const keys = chunk.flatMap((d) => tombstoneKeys(d.sourceId, d));
    const [, del] = await prisma.$transaction([
      prisma.purgedListing.createMany({ data: keys.map((key) => ({ key, purgedAt: new Date() })), skipDuplicates: true }),
      prisma.deal.deleteMany({ where: { id: { in: chunk.map((d) => d.id) }, ...untouched } }),
    ]);
    deleted += del.count;
  }
  return deleted;
}

const SHALLOW_NOTE = "Listing link points to a homepage or directory page, not this listing — find the exact listing URL.";

/**
 * Website Deals whose link is a root domain or the source's directory page: untouched rows are deleted (no
 * tombstone, so the next scan can re-import the listing under its real link); worked rows are flagged once.
 */
export async function purgeShallowLinkDeals(): Promise<{ deleted: number; flagged: number }> {
  const rows = await prisma.deal.findMany({
    where: { origin: WEBSITE_ORIGIN },
    select: { id: true, listingUrl: true, source: { select: { url: true, scraperKey: true } } },
  });
  const ids = rows
    .filter((d) => {
      const cfg = d.source?.scraperKey ? SCRAPERS[d.source.scraperKey] : undefined;
      return !d.listingUrl || isShallowDealUrl(d.listingUrl, d.source?.url, cfg?.url, ...(cfg?.urls ?? []));
    })
    .map((d) => d.id);
  let deleted = 0;
  let flagged = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    deleted += (await prisma.deal.deleteMany({ where: { id: { in: chunk }, ...untouched } })).count;
    const kept = await prisma.deal.findMany({ where: { id: { in: chunk }, activity: { none: { body: SHALLOW_NOTE } } }, select: { id: true } });
    if (kept.length) flagged += (await prisma.dealActivity.createMany({ data: kept.map((d) => ({ dealId: d.id, author: "system", kind: "system", body: SHALLOW_NOTE })) })).count;
  }
  return { deleted, flagged };
}
