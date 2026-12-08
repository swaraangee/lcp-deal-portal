import { prisma } from "@/lib/db";
import { SourceVault } from "./SourceVault";
import type { SourceDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SourcesPage() {
  const sources = await prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } });
  const dto: SourceDTO[] = sources.map(({ _count, createdAt: _c, updatedAt: _u, lastScrapedAt, ...s }) => {
    void _c; void _u;
    return { ...s, lastScrapedAt: lastScrapedAt?.toISOString() ?? null, dealCount: _count.deals };
  });
  return <SourceVault sources={dto} />;
}
