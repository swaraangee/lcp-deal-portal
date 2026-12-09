import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toEmailDTO } from "@/lib/email-deals";
import { getScanStatus, imapConfig } from "@/lib/email-scan";

export const dynamic = "force-dynamic";

/** Email Dealflow list (last 500 scanned messages, newest first) + scan status. */
export async function GET() {
  const [rows, status] = await Promise.all([prisma.emailDeal.findMany({ orderBy: { receivedAt: "desc" }, take: 500 }), getScanStatus()]);
  const cfg = imapConfig();
  return NextResponse.json({ deals: rows.map(toEmailDTO), status, mailbox: cfg ? cfg.user : null });
}
