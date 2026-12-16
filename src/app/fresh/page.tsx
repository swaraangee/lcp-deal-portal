import { listFreshDeals, toDTO } from "@/lib/deals";
import { loadMandate } from "@/lib/mandate";
import { newRelevantCount } from "@/lib/email-deals";
import { getLastAutoRun } from "@/lib/daily-refresh";
import { FreshDealflow } from "./FreshDealflow";

export const dynamic = "force-dynamic";

/** Morning triage: unreviewed deals from the last 7 days, newest run first. Deal Pipeline stays the master list. */
export default async function FreshPage() {
  await loadMandate();
  const [deals, emailWaiting, lastAuto] = await Promise.all([listFreshDeals(7), newRelevantCount(), getLastAutoRun().catch(() => null)]);
  return <FreshDealflow initial={deals.map(toDTO)} emailWaiting={emailWaiting} lastAutoRun={lastAuto ? { startedAt: lastAuto.startedAt, status: lastAuto.status } : null} />;
}
