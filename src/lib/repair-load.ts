/** Reads the saved Website Deals and works out their repairs. Its queries run in a transaction the database refuses to let write. */
import { setActiveMandate } from "./criteria";
import { prisma } from "./db";
import { proposeRepair, repairContext } from "./repair";
import { domainOf, platformName } from "./sources";

export async function loadRepairs() {
  const { deals, sources, rules } = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return {
        deals: await tx.deal.findMany({ where: { origin: "scrape", movedToCimTracker: false }, include: { _count: { select: { activity: true } } } }),
        sources: await tx.source.findMany({ select: { name: true, url: true } }),
        rules: await tx.mandateRule.findMany({ where: { active: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
      };
    },
    { timeout: 50_000, maxWait: 15_000 },
  );
  setActiveMandate(rules);
  const ctx = repairContext(deals, sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) })));
  const all = deals.map((d) => ({ ...proposeRepair(d, ctx), worked: d.status !== "New" || Boolean(d.notes) || Boolean(d.assignedTo) || d._count.activity > 0 }));
  return {
    deals,
    // deals a teammate has worked are listed for them to correct, never changed
    repairs: all.filter((r) => !r.worked && r.changes.length),
    byHand: all.filter((r) => r.check.length || (r.worked && r.changes.length)),
  };
}
export type LoadedRepair = Awaited<ReturnType<typeof loadRepairs>>["repairs"][number];
