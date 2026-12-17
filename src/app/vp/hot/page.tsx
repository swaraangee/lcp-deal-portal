import { prisma } from "@/lib/db";
import { toVpDTO } from "@/lib/vp/data";
import { VpHot } from "./VpHot";

export const dynamic = "force-dynamic";

export default async function VpHotPage() {
  const [deals, items] = await Promise.all([
    prisma.vpDeal.findMany({ where: { status: "HOT" }, orderBy: [{ lastContact: { sort: "asc", nulls: "first" } }, { dateIn: { sort: "asc", nulls: "first" } }] }),
    prisma.vpOpenItem.findMany({ where: { done: false, dealCode: { not: null } }, select: { id: true, dealCode: true, title: true, section: true, owner: true } }),
  ]);
  return <VpHot initial={deals.map(toVpDTO)} openItems={items.map((i) => ({ ...i, dealCode: i.dealCode! }))} />;
}
