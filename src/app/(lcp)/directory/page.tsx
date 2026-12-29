import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { toDirectoryRow } from "@/lib/source-directory";
import { MARKETPLACE_FEEDS } from "@/lib/marketplaces";
import { sourceHealthRows } from "@/lib/source-health-lcp";
import { SourceHealthPanel } from "@/components/SourceHealthPanel";
import { SourceDirectory } from "./SourceDirectory";

export const dynamic = "force-dynamic";

export default async function DirectoryPage() {
  await ensureConfig();
  const [rows, last, health] = await Promise.all([
    prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } }),
    prisma.appMeta.findUnique({ where: { key: "lastRefreshed" } }),
    sourceHealthRows(),
  ]);
  // last alert per marketplace / broker feed, from the acquisitions inbox
  const feeds = await Promise.all(
    MARKETPLACE_FEEDS.map(async (f) => {
      const hit = await prisma.emailDeal
        .findFirst({ where: { OR: f.domains.map((d) => ({ senderEmail: { endsWith: d, mode: "insensitive" as const } })) }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } })
        .catch(() => null);
      return { name: f.name, lastAlert: hit?.receivedAt.toISOString() ?? null };
    }),
  );
  return <SourceDirectory initial={rows.map(toDirectoryRow)} lastRefreshed={last?.value ?? null} feeds={feeds} health={<SourceHealthPanel rows={health} />} />;
}
