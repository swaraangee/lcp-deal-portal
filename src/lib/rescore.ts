/** Re-applies the current mandate (sectors · segments · keywords) and size / geography criteria to every deal. Server-only. */
import { prisma } from "./db";
import { NON_CORE_REGION, activeTaxonomy, classifySector, detectListingStatus, scoreDeal } from "./criteria";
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
 * Scraped and sample deals are re-classified from the same text they were first classified from (listing
 * card first, then card + top of the detail page), so new or paused sectors / segments / keywords take effect.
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
    let sector = d.sector;
    let subVertical = d.subVertical;
    let sectorWeight: ReturnType<typeof classifySector>["weight"] = null;
    if (!humanChosen) {
      const [card, ...rest] = (d.rawText ?? "").split("\n---\n");
      let c = classifySector(card || d.summary || "", d.title);
      if (!c.sector && rest.length) c = classifySector(`${card}\n${rest.join("\n---\n").slice(0, 2000)}`, d.title);
      if (c.sector !== d.sector || c.subVertical !== d.subVertical) {
        reclassified++;
        if (samples.length < 20) samples.push(`${d.title.slice(0, 70)}: ${d.sector ?? "—"} / ${d.subVertical ?? "—"} → ${c.sector ?? "—"} / ${c.subVertical ?? "—"}`);
      }
      ({ sector, subVertical } = c);
      sectorWeight = c.weight;
    }
    // a non-US listing named only in its title ("Greece — …") still scores Out of Box
    const titleRegion = !d.state && !d.locationText ? d.title.slice(0, 60).match(NON_CORE_REGION)?.[0] ?? null : null;
    const s = scoreDeal({ ...d, locationText: d.locationText ?? titleRegion, sector, subVertical, sectorWeight });
    after[s.fitBadge] = (after[s.fitBadge] ?? 0) + 1;
    const fitReasons = JSON.stringify(s.reasons);
    // only auto-detect broker listing status for deals nobody has set by hand (still at the default)
    const listingStatus = d.listingStatus === "Available" ? detectListingStatus(d.title, (d.rawText ?? "").split("\n---\n")[0]) : d.listingStatus;
    const same =
      sector === d.sector && subVertical === d.subVertical && s.fitBadge === d.fitBadge && s.sizeFit === d.sizeFit &&
      s.geoFit === d.geoFit && s.sectorFit === d.sectorFit && fitReasons === d.fitReasons && listingStatus === d.listingStatus;
    if (!same) {
      updates.push(
        prisma.deal.update({
          where: { id: d.id },
          data: { sector, subVertical, listingStatus, fitBadge: s.fitBadge, sizeFit: s.sizeFit, geoFit: s.geoFit, sectorFit: s.sectorFit, fitReasons },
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
