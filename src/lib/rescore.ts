/** Re-applies the current mandate (sectors · segments · keywords) and size / geography criteria to every deal. Server-only. */
import { prisma } from "./db";
import { activeTaxonomy, classifySector, detectListingStatus, scoreDeal } from "./criteria";
import { loadMandate } from "./mandate";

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
    const s = scoreDeal({ ...d, sector, subVertical, sectorWeight });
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
