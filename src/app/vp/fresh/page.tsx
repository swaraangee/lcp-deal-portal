import { prisma } from "@/lib/db";
import { ensureVpSources, toVpDTO } from "@/lib/vp/data";
import { VpFresh } from "./VpFresh";

export const dynamic = "force-dynamic";

/** Brand-new, unreviewed (Screening) VP listings, grouped by refresh run. */
export default async function VpFreshPage() {
  await ensureVpSources();
  const [deals, runs, sources] = await Promise.all([
    prisma.vpDeal.findMany({ where: { status: "Screening" }, orderBy: { dateIn: "desc" } }),
    prisma.vpRefreshLog.findMany({ orderBy: { timestamp: "desc" }, take: 60 }),
    prisma.vpSource.findMany({ select: { name: true, listingsUrl: true } }),
  ]);
  return (
    <VpFresh
      initial={deals.map(toVpDTO)}
      runs={runs.map((r) => ({ id: r.id, timestamp: r.timestamp.toISOString(), emailsImported: r.emailsImported, sourcesScanned: r.sourcesScanned, newDealsAdded: r.newDealsAdded }))}
      sourceUrls={Object.fromEntries(sources.map((s) => [s.name.toLowerCase(), s.listingsUrl]))}
    />
  );
}
