/**
 * Source Directory v3 (Dec 2026): Northeast marketplace search pages + NE / national-with-NE-desk brokers.
 * Applied once per database from ensureConfig. Matches existing rows by name (case-insensitive); never deletes.
 * URLs here were checked by hand; Cloudflare sites (BizBuySell, LoopNet…) need an unblocker key on Vercel.
 */
import { prisma } from "./db";
import { catalogFieldsFor, type SourceTier, type SourceType } from "./sources";

interface CatalogEntry {
  name: string;
  /** Other names the same source may already have in the directory */
  aliases?: string[];
  url?: string;
  type: SourceType;
  tier: SourceTier;
  scraperKey?: string | null;
  /** Only set when the source should change state (e.g. investment banks with no public listings → paused) */
  active?: boolean;
  status?: string; // seeds lastScrapeNote for sources that will never be scraped
  notes?: string;
}

const NO_PUBLIC = "No Public Listings (IB) — sell-side advisor; deals are shared under NDA / by email, not listed publicly";

export const CATALOG_V3: CatalogEntry[] = [
  // Marketplaces
  { name: "BizBuySell", url: "https://www.bizbuysell.com/new-york-businesses-for-sale/", type: "Marketplace", tier: "High Fit", scraperKey: "bizbuysell-ne", notes: "NE search pages (NY, NJ, CT, PA, MA, NH, RI, ME, VT), 3 states per run, rotating daily." },
  { name: "BizQuest", type: "Marketplace", tier: "Medium Fit", notes: "Use Fix / Auto-Find Listings Path (Cloudflare — needs an unblocker key on Vercel)." },
  { name: "LoopNet Business Listings", url: "https://www.loopnet.com/biz/new-york-businesses-for-sale/", type: "Marketplace", tier: "Medium Fit", scraperKey: "loopnet-ne", notes: "NE search pages, 3 states per run, rotating daily." },
  { name: "BusinessBroker.net", type: "Aggregator", tier: "Medium Fit", scraperKey: "bbn-states", notes: "All 9 NE states, 5 per run." },
  { name: "Business For Sale (BFS)", aliases: ["BusinessesForSale.com"], type: "Marketplace", tier: "Medium Fit", scraperKey: "bfs-states", notes: "All 9 NE states, 5 per run." },
  { name: "DealStream", type: "PE / M&A Portal", tier: "Medium Fit", notes: "Listings require a DealStream login — covered by email alerts." },
  { name: "MergerNetwork", url: "https://www.mergernetwork.com/", type: "PE / M&A Portal", tier: "General", active: false, status: "Email Alerts Only — mergernetwork.com now redirects to DealStream", notes: "Same network as DealStream." },
  { name: "Axial Network", type: "PE / M&A Portal", tier: "High Fit", notes: "Member-only deal network — covered by Axial email alerts." },
  { name: "Flippa", type: "Marketplace", tier: "General" },
  { name: "Acquire.com", type: "Marketplace", tier: "General", notes: "JS-only marketplace behind a login — email alerts." },
  // Brokers
  { name: "Transworld Business Advisors", type: "Broker Firm", tier: "High Fit", notes: "NY / NJ / CT / MA / PA offices. Use Fix / Auto-Find Listings Path (Cloudflare — needs an unblocker key)." },
  { name: "Murphy Business", aliases: ["Murphy Business Sales"], type: "Broker Firm", tier: "Medium Fit" },
  { name: "Sunbelt Network", aliases: ["Sunbelt Business Brokers"], type: "Broker Firm", tier: "Medium Fit" },
  { name: "VR Business Brokers (NYC Metro)", type: "Broker Firm", tier: "Medium Fit" },
  { name: "FCBB (First Choice Business Brokers)", type: "Broker Firm", tier: "Medium Fit" },
  { name: "Vested Business Brokers (vestedbb.com)", type: "Broker Firm", tier: "Medium Fit" },
  { name: "East Coast Business Brokers (ECBB)", type: "Broker Firm", tier: "High Fit" },
  { name: "Calder Capital", type: "Broker Firm", tier: "Medium Fit", url: "https://caldergr.com/businesses-for-sale/" },
  { name: "TouchStone Advisors (Current Deals email feed)", type: "Broker Firm", tier: "High Fit", notes: "touchstoneadvisors.com shows closed transactions only — the Current Deals feed is the live source." },
  { name: "Woodbridge International (current engagements)", type: "Broker Firm", tier: "Medium Fit" },
  { name: "Woodbridge International", type: "Broker Firm", tier: "Medium Fit", active: false, notes: "Duplicate of “Woodbridge International (current engagements)”, which scans the listings page." },
  { name: "Benchmark International", type: "Broker Firm", tier: "Medium Fit" },
  { name: "Generational Equity / Generational Group", url: "https://www.generational.com/", type: "Broker Firm", tier: "Medium Fit", active: false, status: NO_PUBLIC, notes: "Existing relationship — deals come from the advisor directly." },
  { name: "Viking Mergers & Acquisitions", aliases: ["Viking Mergers"], url: "https://www.vikingmergers.com/businesses-for-sale/", type: "Broker Firm", tier: "Medium Fit", scraperKey: "viking", active: true },
  { name: "Hyde Park Capital", url: "https://www.hydeparkcapital.com/", type: "PE / M&A Portal", tier: "General", active: false, status: NO_PUBLIC },
  { name: "Strategic M&A Advisors", url: "https://strategicmaadvisors.com/", type: "PE / M&A Portal", tier: "General", active: false, status: NO_PUBLIC },
];

/**
 * v4: the team wants every named Northeast broker / marketplace scanned on each refresh — including the advisors
 * paused in v3 for having no public listings — so all are Active (Directory status still shows what each returns).
 */
const ACTIVE_V4 = [
  "Transworld Business Advisors", "Murphy Business", "Sunbelt Network", "VR Business Brokers (NYC Metro)", "Vested Business Brokers (vestedbb.com)",
  "East Coast Business Brokers (ECBB)", "Calder Capital", "TouchStone Advisors (Current Deals email feed)", "Woodbridge International (current engagements)",
  "Benchmark International", "Generational Equity / Generational Group", "Viking Mergers & Acquisitions", "Hyde Park Capital", "Strategic M&A Advisors",
  "BizQuest", "LoopNet Business Listings", "BusinessBroker.net", "Business For Sale (BFS)", "MergerNetwork", "BizBuySell",
];
export const CATALOG_V4: CatalogEntry[] = CATALOG_V3.filter((e) => ACTIVE_V4.includes(e.name)).map((e) => ({ ...e, active: true, status: undefined }));

export const applySourceCatalogV3 = () => applyCatalog(CATALOG_V3);
export const applySourceCatalogV4 = () => applyCatalog(CATALOG_V4);

async function applyCatalog(entries: CatalogEntry[]): Promise<void> {
  const existing = await prisma.source.findMany({ select: { id: true, name: true, url: true } });
  const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s]));
  for (const e of entries) {
    const hit = [e.name, ...(e.aliases ?? [])].map((n) => byName.get(n.toLowerCase())).find(Boolean);
    const status = e.status ? { lastScrapeOk: null, lastScrapeNote: e.status, lastCheckedAt: new Date() } : {};
    if (hit) {
      await prisma.source.update({
        where: { id: hit.id },
        data: {
          type: e.type, tier: e.tier, ...status,
          ...(e.url && e.url !== hit.url ? { url: e.url } : {}),
          ...(e.scraperKey !== undefined ? { scraperKey: e.scraperKey } : {}),
          ...(e.active !== undefined ? { active: e.active } : {}),
          ...(e.notes ? { notes: e.notes } : {}),
        },
      });
    } else if (e.url) {
      await prisma.source.create({
        data: {
          name: e.name, url: e.url, type: e.type, tier: e.tier, active: e.active ?? true, scraperKey: e.scraperKey ?? null,
          ...catalogFieldsFor(e.type, e.tier), ...status, notes: e.notes ?? null, inCsv: false, inPdf: true,
          fitRationale: "Source Directory v3 (Dec 2026): Northeast marketplaces + NE / national brokers.",
        },
      });
    }
  }
}
