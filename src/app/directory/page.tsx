import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { toDirectoryRow } from "@/lib/source-directory";
import { SourceDirectory } from "./SourceDirectory";

export const dynamic = "force-dynamic";

export default async function DirectoryPage() {
  await ensureConfig();
  const [rows, last] = await Promise.all([
    prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } }),
    prisma.appMeta.findUnique({ where: { key: "lastRefreshed" } }),
  ]);
  return <SourceDirectory initial={rows.map(toDirectoryRow)} lastRefreshed={last?.value ?? null} />;
}
