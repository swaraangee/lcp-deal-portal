import { prisma } from "@/lib/db";
import { toEmailDTO } from "@/lib/email-deals";
import { getScanStatus, imapConfig } from "@/lib/email-scan";
import { EmailDealflow } from "./EmailDealflow";

export const dynamic = "force-dynamic";

export default async function EmailPage() {
  const [rows, status] = await Promise.all([prisma.emailDeal.findMany({ orderBy: { receivedAt: "desc" }, take: 500 }), getScanStatus()]);
  return <EmailDealflow initial={rows.map(toEmailDTO)} initialStatus={status} mailbox={imapConfig()?.user ?? null} />;
}
