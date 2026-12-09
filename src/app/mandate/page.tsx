import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { MandateManager, type RuleDTO } from "./MandateManager";

export const dynamic = "force-dynamic";

export default async function MandatePage() {
  await ensureConfig();
  const [rules, badges] = await Promise.all([
    prisma.mandateRule.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
    prisma.deal.groupBy({ by: ["fitBadge"], _count: true }),
  ]);
  const dto: RuleDTO[] = rules.map((r) => ({ id: r.id, category: r.category, value: r.value, parent: r.parent, fitWeight: r.fitWeight, active: r.active }));
  return <MandateManager initial={dto} badges={Object.fromEntries(badges.map((b) => [b.fitBadge, b._count]))} />;
}
