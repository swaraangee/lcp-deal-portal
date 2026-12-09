import { NextResponse } from "next/server";
import { loadMandate } from "@/lib/mandate";
import { prisma } from "@/lib/db";
import { createDeal, dealInclude, findDuplicate, getDealDTO, toDTO } from "@/lib/deals";
import { sanitize } from "@/lib/sanitize";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const deals = await prisma.deal.findMany({ where: { movedToCimTracker: false }, include: dealInclude, orderBy: { dateAdded: "desc" } }) // legacy CIM ticks stay hidden;
  return NextResponse.json(deals.map(toDTO));
}

export async function POST(req: Request) {
  const body = (await req.json()) as Record<string, unknown>;
  const input = sanitize(body);
  if (!input.title) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  if (input.sourceId && !input.sourcePlatform) {
    const src = await prisma.source.findUnique({ where: { id: input.sourceId } });
    input.sourcePlatform = src?.name ?? null;
  }
  if (!body.force) {
    const dup = await findDuplicate(input);
    if (dup) return NextResponse.json({ error: "duplicate", duplicateId: dup.id, duplicateTitle: dup.title }, { status: 409 });
  }
  await loadMandate();
  const deal = await createDeal({ ...input, origin: (body.origin as string) || "import" });
  await prisma.dealActivity.create({ data: { dealId: deal.id, author: await currentUser(), kind: "system", body: `Added via Quick Import${input.sourcePlatform ? ` (${input.sourcePlatform})` : ""}` } });
  return NextResponse.json(await getDealDTO(deal.id), { status: 201 });
}
