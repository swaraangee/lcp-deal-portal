import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { promoteEmailDeal, toEmailDTO } from "@/lib/email-deals";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** POST { force?: boolean } — creates a pipeline Deal from the email and marks it Promoted. 409 on a likely duplicate. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { force?: boolean };
  const r = await promoteEmailDeal(id, await currentUser(), Boolean(body.force));
  if (!r.ok) return NextResponse.json({ error: r.error, duplicateId: r.duplicateId, duplicateTitle: r.duplicateTitle, cimTracker: r.cimTracker }, { status: r.status });
  const row = await prisma.emailDeal.findUniqueOrThrow({ where: { id } });
  return NextResponse.json({ dealId: r.dealId, email: toEmailDTO(row) });
}
