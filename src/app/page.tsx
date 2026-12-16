import { after } from "next/server";
import { runCleanupOnce } from "@/lib/rescore";
import { prisma } from "@/lib/db";
import { listActiveDeals, toDTO } from "@/lib/deals";
import { Pipeline } from "@/components/pipeline/Pipeline";
import { currentUser } from "@/lib/session";
import { loadMandate } from "@/lib/mandate";
import { getLastAutoRun } from "@/lib/daily-refresh";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  after(() => runCleanupOnce()); // one-time junk purge + re-score after this version deploys (no-op afterwards)
  const [taxonomy, deals, sources, meta, contacts, user, lastAuto] = await Promise.all([
    loadMandate(),
    // legacy "Moved to CIM Tracker" ticks predate auto-discard — keep them out of the pipeline
    listActiveDeals(),
    prisma.source.findMany({ select: { id: true, name: true, feedTier: true, fitTier: true, isGated: true, url: true }, orderBy: { name: "asc" } }),
    prisma.appMeta.findUnique({ where: { key: "lastRefreshed" } }),
    prisma.brokerContact.findMany({ select: { id: true, name: true, firm: true, existingRelationship: true }, orderBy: { name: "asc" } }),
    currentUser(),
    getLastAutoRun().catch(() => null),
  ]);
  return (
    <Pipeline
      initialDeals={deals.map(toDTO)}
      sources={sources}
      contacts={contacts}
      lastRefreshed={meta?.value ?? null}
      lastAutoRun={lastAuto ? { startedAt: lastAuto.startedAt, status: lastAuto.status } : null}
      initialQuery={sp.q ?? ""}
      initialImportSource={sp.import ?? null}
      initialOpenId={sp.deal ?? null}
      currentUser={user}
      taxonomy={taxonomy}
    />
  );
}
