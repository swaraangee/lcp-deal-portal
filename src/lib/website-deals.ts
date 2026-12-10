/**
 * Website Deals (Deal rows with origin "scrape"): identity, internal dedupe and 30-day retention. Server-only.
 *
 * Website Deals and Email Dealflow are kept completely separate — nothing here reads or matches email rows,
 * and email promotion never matches website rows (see promoteEmailDeal).
 */
import type { Prisma } from "@prisma/client";
import { isNonDealTitle } from "./scrapers";
import { prisma } from "./db";
import { dedupeKey } from "./deals";

export const WEBSITE_ORIGIN = "scrape";
export const WEBSITE_RETENTION_DAYS = 30;
/** PurgedListing tombstones (retention purges and deals added to the CIM Tracker) expire after this long. */
export const TOMBSTONE_DAYS = 180;
const DAY_MS = 86_400_000;

/** Query params that only track the click, never identify the listing. */
const TRACKING_PARAMS = new Set([
  "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "fbclid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id", "igshid",
  "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp", "hsctatracking", "mkt_tok", "oly_anon_id", "oly_enc_id",
  "vero_id", "vero_conv", "s_kwcid", "ef_id", "trk", "trkcampaign", "ref", "ref_src", "ref_url", "referrer", "referer", "source", "src", "via",
  "campaign", "cmpid", "cid", "sessionid", "sid", "phpsessid", "jsessionid", "aspsessionid", "spm", "share", "shared", "si", "_bta_tid", "_bta_c",
]);
const TRACKING_PREFIXES = ["utm_", "pk_", "mtm_", "matomo_", "hsa_", "_hs", "itm_", "stm_"];

const isTracking = (k: string) => {
  const key = k.toLowerCase();
  return TRACKING_PARAMS.has(key) || TRACKING_PREFIXES.some((p) => key.startsWith(p));
};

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
    url.hash = url.hash.startsWith("#lcp-") ? url.hash : "";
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

export type WebsiteDuplicate = { kind: "existing"; id: string } | { kind: "purged" };

/**
 * Is this listing already a Website Deal (or one purged by retention)? Matches only origin "scrape" rows:
 * broker listing id within the same source → canonical URL → legacy un-keyed URL → broker + financials + city.
 * A match is stamped lastSeenAt so the team can tell which listings are still live.
 */
export async function findWebsiteDuplicate(
  sourceId: string,
  id: WebsiteIdentity,
  fingerprint: Parameters<typeof dedupeKey>[0] & { listingUrl?: string | null },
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
  if (!hit) return null;
  await prisma.deal.update({ where: { id: hit.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  return { kind: "existing", id: hit.id };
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
    where: { origin: WEBSITE_ORIGIN, ...untouched, OR: [{ title: { startsWith: "Date Created", mode: "insensitive" } }, { title: { contains: "Seeking", mode: "insensitive" } }, { title: { startsWith: "Client", mode: "insensitive" } }, { title: { startsWith: "Wanted", mode: "insensitive" } }, { title: { startsWith: "Buyer", mode: "insensitive" } }, { title: { startsWith: "Acquisition", mode: "insensitive" } }, { title: { startsWith: "Complementary", mode: "insensitive" } }, { title: { startsWith: "(" } }, ...Array.from({ length: 10 }, (_, i) => ({ title: { startsWith: String(i) } }))] },
    select: { id: true, title: true, sourceId: true, listingKey: true, brokerListingId: true },
    take: 2000,
  });
  const junk = rows.filter((d) => isNonDealTitle(d.title) || /^\s*seeking\b/i.test(d.title));
  if (!junk.length) return 0;
  const keys = junk.flatMap((d) => tombstoneKeys(d.sourceId, d));
  const [, del] = await prisma.$transaction([
    prisma.purgedListing.createMany({ data: keys.map((key) => ({ key, purgedAt: new Date() })), skipDuplicates: true }),
    prisma.deal.deleteMany({ where: { id: { in: junk.map((d) => d.id) }, ...untouched } }),
  ]);
  return del.count;
}
