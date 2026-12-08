/** Re-applies the current LCP criteria (incl. the 120-min / 60-mi radius) to every deal in the DB. */
import { PrismaClient } from "@prisma/client";
import { detectListingStatus, scoreDeal } from "../src/lib/criteria";

const prisma = new PrismaClient();
async function main() {
  const deals = await prisma.deal.findMany();
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  for (const d of deals) {
    before[d.fitBadge] = (before[d.fitBadge] ?? 0) + 1;
    const s = scoreDeal(d);
    after[s.fitBadge] = (after[s.fitBadge] ?? 0) + 1;
    // only auto-detect status for deals nobody has set by hand (still at the default)
    const listingStatus = d.listingStatus === "Available" ? detectListingStatus(d.title, (d.rawText ?? "").split("\n---\n")[0]) : d.listingStatus;
    await prisma.deal.update({ where: { id: d.id }, data: { listingStatus, fitBadge: s.fitBadge, sizeFit: s.sizeFit, geoFit: s.geoFit, sectorFit: s.sectorFit, fitReasons: JSON.stringify(s.reasons) } });
  }
  const statuses = await prisma.deal.groupBy({ by: ["listingStatus"], _count: true });
  console.log(`Rescored ${deals.length} deals`, { before, after }, Object.fromEntries(statuses.map((x) => [x.listingStatus, x._count])));
}
main().finally(() => prisma.$disconnect());
