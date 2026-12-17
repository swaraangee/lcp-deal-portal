import { prisma } from "@/lib/db";
import { ensureVpSources, toVpDTO } from "@/lib/vp/data";
import { VpFresh } from "./VpFresh";

export const dynamic = "force-dynamic";

/** Morning triage for VP: unreviewed (New / Screening) listings by source and refresh run. Deal Pipeline stays the master list. */
export default async function VpFreshPage() {
  await ensureVpSources();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const [deals, autoKilled, runs, sources, emailWaiting] = await Promise.all([
    prisma.vpDeal.findMany({ where: { status: { in: ["New", "Screening"] } }, orderBy: [{ dateIn: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }] }),
    prisma.vpDeal.findMany({ where: { status: "Killed / Passed", whyKilledOrIssue: { startsWith: "Auto-kill" }, createdAt: { gte: weekAgo } }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.vpRefreshLog.findMany({ where: { kind: "web" }, orderBy: { timestamp: "desc" }, take: 60 }),
    prisma.vpSource.findMany({ select: { name: true, listingsUrl: true } }),
    prisma.vpEmailDeal.count({ where: { status: "New", isDeal: true, mandateFit: { not: "Out of Box" } } }),
  ]);
  const lastRun = runs.find((r) => r.status !== "running") ?? null;
  return (
    <VpFresh
      initial={deals.map(toVpDTO)}
      autoKilled={autoKilled.map(toVpDTO)}
      runs={runs.map((r) => ({ id: r.id, timestamp: r.timestamp.toISOString(), sourcesScanned: r.sourcesScanned, newDealsAdded: r.newDealsAdded, autoKilled: r.autoKilled }))}
      sourceUrls={Object.fromEntries(sources.map((s) => [s.name.toLowerCase(), s.listingsUrl]))}
      emailWaiting={emailWaiting}
      lastRun={lastRun ? { at: lastRun.timestamp.toISOString(), status: lastRun.status } : null}
    />
  );
}
