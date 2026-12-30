import { listFreshDeals, toDTO } from "@/lib/deals";
import { prisma } from "@/lib/db";
import { platformName } from "@/lib/sources";
import { loadMandate } from "@/lib/mandate";
import { newRelevantCount } from "@/lib/email-deals";
import { getLastAutoRun, getMissedRun } from "@/lib/daily-refresh";
import { FreshDealflow } from "./FreshDealflow";

export const dynamic = "force-dynamic";

/** Morning triage: unreviewed deals from the last 7 days, newest run first. Deal Pipeline stays the master list. */
export default async function FreshPage() {
  await loadMandate();
  const [deals, emailWaiting, lastAuto, missed, sources] = await Promise.all([
    listFreshDeals(),
    newRelevantCount(),
    getLastAutoRun().catch(() => null),
    getMissedRun(),
    prisma.source.findMany({ select: { id: true, name: true, url: true } }),
  ]);
  const sourceInfo = Object.fromEntries(sources.map((s) => [s.id, { name: platformName(s.name), url: s.url }]));
  return <FreshDealflow initial={deals.map(toDTO)} sources={sourceInfo} emailWaiting={emailWaiting} missedRun={missed} lastAutoRun={lastAuto ? { startedAt: lastAuto.startedAt, status: lastAuto.status } : null} />;
}
