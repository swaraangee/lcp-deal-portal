import { prisma } from "@/lib/db";
import { VpOpenItems, type ItemDTO } from "./VpOpenItems";

export const dynamic = "force-dynamic";

export default async function VpOpenItemsPage() {
  const items = await prisma.vpOpenItem.findMany({ orderBy: [{ done: "asc" }, { dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] });
  return <VpOpenItems initial={items.map((i): ItemDTO => ({ id: i.id, section: i.section, title: i.title, owner: i.owner, dealCode: i.dealCode, dueDate: i.dueDate?.toISOString() ?? null, done: i.done }))} />;
}
