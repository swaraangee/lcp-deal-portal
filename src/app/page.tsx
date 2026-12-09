import { prisma } from "@/lib/db";
import { dealInclude, toDTO } from "@/lib/deals";
import { Pipeline } from "@/components/pipeline/Pipeline";
import { currentUser } from "@/lib/session";
import { loadMandate } from "@/lib/mandate";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [taxonomy, deals, sources, meta, contacts, user] = await Promise.all([
    loadMandate(),
    // legacy "Moved to CIM Tracker" ticks predate auto-discard — keep them out of the pipeline
    prisma.deal.findMany({ where: { movedToCimTracker: false }, include: dealInclude, orderBy: { dateAdded: "desc" } }),
    prisma.source.findMany({ select: { id: true, name: true, feedTier: true, fitTier: true, isGated: true, url: true }, orderBy: { name: "asc" } }),
    prisma.appMeta.findUnique({ where: { key: "lastRefreshed" } }),
    prisma.brokerContact.findMany({ select: { id: true, name: true, firm: true, existingRelationship: true }, orderBy: { name: "asc" } }),
    currentUser(),
  ]);
  return (
    <Pipeline
      initialDeals={deals.map(toDTO)}
      sources={sources}
      contacts={contacts}
      lastRefreshed={meta?.value ?? null}
      initialQuery={sp.q ?? ""}
      initialImportSource={sp.import ?? null}
      initialOpenId={sp.deal ?? null}
      currentUser={user}
      taxonomy={taxonomy}
    />
  );
}
