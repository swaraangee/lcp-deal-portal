import { prisma } from "@/lib/db";
import { vpImapAccounts } from "@/lib/vp/email";
import { VpEmailDealflow, type VpEmailDTO } from "./VpEmailDealflow";

export const dynamic = "force-dynamic";

export default async function VpEmailPage() {
  const [rows, lastLog] = await Promise.all([
    prisma.vpEmailDeal.findMany({ orderBy: { receivedAt: "desc" }, take: 600, omit: { bodyText: true } }),
    prisma.vpRefreshLog.findFirst({ where: { kind: "email" }, orderBy: { timestamp: "desc" } }),
  ]);
  const accounts = vpImapAccounts().map((a) => a.user);
  return (
    <VpEmailDealflow
      initial={rows.map((r): VpEmailDTO => ({
        id: r.id, subject: r.subject, senderName: r.senderName, senderEmail: r.senderEmail, receivedAt: r.receivedAt.toISOString(), snippet: r.snippet,
        attachments: r.attachments ? (JSON.parse(r.attachments) as string[]) : [], isDeal: r.isDeal, flagReason: r.flagReason, property: r.extractedProperty,
        brokerFirm: r.brokerFirm, asset: r.asset, region: r.region, unitsOrSf: r.unitsOrSf, askPrice: r.askPrice, capAtAsk: r.capAtAsk, mandateFit: r.mandateFit,
        gateReason: r.gateReason, status: r.status, promotedDealId: r.promotedDealId, actedBy: r.actedBy,
      }))}
      accounts={accounts}
      lastScan={lastLog ? { at: lastLog.timestamp.toISOString(), status: lastLog.status, notes: lastLog.notes, errors: lastLog.errors } : null}
    />
  );
}
