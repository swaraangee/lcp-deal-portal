import { prisma } from "@/lib/db";
import { toVpDTO } from "@/lib/vp/data";
import { VpDealsTable } from "./VpDealsTable";

export const dynamic = "force-dynamic";

export default async function VpDealsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const deals = await prisma.vpDeal.findMany({ orderBy: { dateIn: "desc" } });
  return <VpDealsTable initial={deals.map(toVpDTO)} initialFilters={{ q: sp.q ?? "", status: sp.status ? [sp.status] : [], region: sp.region ? [sp.region] : [], fit: sp.fit ? [sp.fit] : [] }} />;
}
