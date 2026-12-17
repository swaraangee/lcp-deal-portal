import { prisma } from "@/lib/db";
import { ensureVpSources } from "@/lib/vp/data";
import { VpSources, type SourceDTO } from "./VpSources";

export const dynamic = "force-dynamic";

export default async function VpSourcesPage() {
  await ensureVpSources();
  const rows = await prisma.vpSource.findMany({ orderBy: { name: "asc" } });
  return <VpSources initial={rows.map((s): SourceDTO => ({ id: s.id, name: s.name, tier: s.tier, focus: s.focus, listingsUrl: s.listingsUrl, status: s.status, lastRunAt: s.lastRunAt?.toISOString() ?? null, lastError: s.lastError, dealsFound: s.dealsFound }))} />;
}
