/** Re-applies the current mandate (sectors · segments · keywords) and size / geography criteria to every deal. Server-only. */
import { prisma } from "./db";
import { NON_CORE_REGION, activeTaxonomy, detectListingStatus } from "./criteria";
import { assessDeal, fitFields } from "./deals";
import { checkFinancials, mergeFlags, savedFlags } from "./financials";
import { loadMandate } from "./mandate";
import { purgeJunkWebsiteDeals, purgeShallowLinkDeals } from "./website-deals";
import { MAX_PLAUSIBLE_FINANCIAL } from "./parse";

export interface RescoreResult {
  total: number;
  changed: number;
  reclassified: number;
  before: Record<string, number>;
  after: Record<string, number>;
}

/**
 * Scraped and sample deals go through the full fit check again (see fit-check.ts) on their saved text, so new or
 * paused sectors / segments / keywords take effect. Figures on website deals that fail the sanity checks are blanked.
 * Deals whose sector a person chose (Quick Import / manual) keep it while that sector is still active.
 */
export async function rescoreAll(opts: { dryRun?: boolean } = {}): Promise<RescoreResult & { samples: string[] }> {
  await loadMandate();
  const active = new Set(activeTaxonomy().sectors.map((s) => s.name.toLowerCase()));
  const deals = await prisma.deal.findMany();
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  let reclassified = 0;
  const samples: string[] = [];
  const updates: ReturnType<typeof prisma.deal.update>[] = [];

  for (const d of deals) {
    before[d.fitBadge] = (before[d.fitBadge] ?? 0) + 1;
    const humanChosen = (d.origin === "import" || d.origin === "manual") && d.sector && active.has(d.sector.toLowerCase());
    const checked = d.origin === "scrape" ? checkFinancials(d) : { fin: { revenue: d.revenue, ebitda: d.ebitda, cashFlow: d.cashFlow, askingPrice: d.askingPrice }, flags: [] };
    const finFlags = mergeFlags(checked.fin, checked.flags, savedFlags(d.fitReasons, checked.fin));
    // a non-US listing named only in its title ("Greece — …") still scores Out of Box
    const titleRegion = !d.state && !d.locationText ? d.title.slice(0, 60).match(NON_CORE_REGION)?.[0] ?? null : null;
    const s = assessDeal({ ...d, ...checked.fin, finFlags, locationText: d.locationText ?? titleRegion, sector: humanChosen ? d.sector : null });
    const { sector, subVertical } = s;
    if (sector !== d.sector || subVertical !== d.subVertical) reclassified++;
    if (s.fitBadge !== d.fitBadge && samples.length < 40) samples.push(`${d.title.slice(0, 70)}: ${d.fitBadge} → ${s.fitReason}`);
    after[s.fitBadge] = (after[s.fitBadge] ?? 0) + 1;
    const fitReasons = JSON.stringify(s.reasons);
    // only auto-detect broker listing status for deals nobody has set by hand (still at the default)
    const listingStatus = d.listingStatus === "Available" ? detectListingStatus(d.title, (d.rawText ?? "").split("\n---\n")[0]) : d.listingStatus;
    const same =
      sector === d.sector && subVertical === d.subVertical && s.fitBadge === d.fitBadge && s.sizeFit === d.sizeFit &&
      checked.flags.length === 0 && s.geoFit === d.geoFit && s.sectorFit === d.sectorFit && fitReasons === d.fitReasons && listingStatus === d.listingStatus;
    if (!same) {
      updates.push(
        prisma.deal.update({
          where: { id: d.id },
          data: { ...(checked.flags.length ? checked.fin : {}), sector, subVertical, listingStatus, ...fitFields(s) },
        }),
      );
    }
  }
  if (!opts.dryRun) for (let i = 0; i < updates.length; i += 50) await prisma.$transaction(updates.slice(i, i + 50));
  return { total: deals.length, changed: updates.length, reclassified, before, after, samples };
}

export interface CleanupResult extends RescoreResult {
  deleted: number;
  flagged: number;
  /** Financial fields nulled because they were > $2B (misread phone / ZIP+4) */
  outliersNulled: number;
}

/** One-time / on-demand: delete junk, buyer-mandate and non-US website deals nobody has worked, then re-classify + re-score everything left. */
export async function cleanAndRescore(): Promise<CleanupResult> {
  await loadMandate();
  const junk = await purgeJunkWebsiteDeals();
  const shallow = await purgeShallowLinkDeals();
  const outliersNulled = await nullFinancialOutliers();
  const { samples: _s, ...r } = await rescoreAll();
  void _s;
  return { ...r, deleted: junk + shallow.deleted, flagged: shallow.flagged, outliersNulled };
}

/** Nulls corrupted (> $2B) financial figures on pipeline deals and Email Dealflow rows. */
async function nullFinancialOutliers(): Promise<number> {
  let n = 0;
  for (const field of ["revenue", "ebitda", "cashFlow", "askingPrice"] as const) {
    const where = { OR: [{ [field]: { gt: MAX_PLAUSIBLE_FINANCIAL } }, { [field]: { lt: -MAX_PLAUSIBLE_FINANCIAL } }] };
    n += (await prisma.deal.updateMany({ where, data: { [field]: null } })).count;
    n += (await prisma.emailDeal.updateMany({ where, data: { [field]: null } })).count;
  }
  return n;
}

const CLEANUP_KEY = "cleanup.v2";
/** Runs cleanAndRescore once per database after this version deploys (AppMeta flag doubles as a lock). */
export async function runCleanupOnce(): Promise<void> {
  const row = await prisma.appMeta.findUnique({ where: { key: CLEANUP_KEY } });
  if (row) return;
  try {
    await prisma.appMeta.create({ data: { key: CLEANUP_KEY, value: "running" } });
  } catch {
    return; // another instance won the race
  }
  try {
    const r = await cleanAndRescore();
    await prisma.appMeta.update({ where: { key: CLEANUP_KEY }, data: { value: `done ${new Date().toISOString()} deleted=${r.deleted} changed=${r.changed}` } });
  } catch (e) {
    await prisma.appMeta.delete({ where: { key: CLEANUP_KEY } }).catch(() => undefined);
    console.error("cleanup failed", e);
  }
}
