import { prisma } from "@/lib/db";
import { ensureVpSources } from "@/lib/vp/data";
import { vpSourceHealthRows } from "@/lib/vp/source-health";
import { SourceHealthPanel } from "@/components/SourceHealthPanel";
import { VpSources, type BrokerDTO, type SourceDTO } from "./VpSources";

export const dynamic = "force-dynamic";

export default async function VpSourcesPage() {
  await ensureVpSources();
  const [rows, brokers, deals, health] = await Promise.all([
    prisma.vpSource.findMany({ orderBy: { name: "asc" } }),
    prisma.vpBroker.findMany({ orderBy: { firm: "asc" } }),
    prisma.vpDeal.findMany({ where: { brokerFirm: { not: null } }, select: { brokerFirm: true, liveOrArchive: true, status: true, soldPrice: true } }),
    vpSourceHealthRows(),
  ]);
  // Deal counts are computed live from the pipeline (the workbook's were formulas off ALL DEALS)
  const stats = new Map<string, { total: number; live: number; hot: number; killed: number; sold: number }>();
  for (const d of deals) {
    const k = d.brokerFirm!.toLowerCase();
    const s = stats.get(k) ?? { total: 0, live: 0, hot: 0, killed: 0, sold: 0 };
    s.total++;
    if (d.liveOrArchive === "Live") s.live++;
    if (d.status === "HOT") s.hot++;
    if (d.status === "Killed / Passed") s.killed++;
    if (d.soldPrice != null) s.sold++;
    stats.set(k, s);
  }
  return (
    <VpSources
      health={<SourceHealthPanel rows={health} />}
      initial={rows.map((s): SourceDTO => ({ id: s.id, name: s.name, tier: s.tier, focus: s.focus, listingsUrl: s.listingsUrl, status: s.status, lastRunAt: s.lastRunAt?.toISOString() ?? null, lastError: s.lastError, dealsFound: s.dealsFound }))}
      brokers={brokers.map((b): BrokerDTO => ({ id: b.id, firm: b.firm, contacts: b.contacts, emails: b.emails, lastDealIn: b.lastDealIn?.toISOString() ?? null, ...(stats.get(b.firm.toLowerCase()) ?? { total: 0, live: 0, hot: 0, killed: 0, sold: 0 }) }))}
    />
  );
}
