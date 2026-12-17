import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { nextDealCode, toVpDTO } from "@/lib/vp/data";
import { oneOf, VP_ASSETS, VP_REGIONS } from "@/lib/vp/constants";

/** { action: "promote" | "dismiss" | "restore" } */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  const e = await prisma.vpEmailDeal.findUnique({ where: { id } });
  if (!e) return NextResponse.json({ error: "Email not found" }, { status: 404 });
  const by = await currentUser();
  if (action === "dismiss" || action === "restore") {
    const row = await prisma.vpEmailDeal.update({ where: { id }, data: { status: action === "dismiss" ? "Dismissed" : "New", actedBy: action === "dismiss" ? by : null, actedAt: action === "dismiss" ? new Date() : null } });
    return NextResponse.json({ email: row });
  }
  if (action !== "promote") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  if (e.promotedDealId) {
    const existing = await prisma.vpDeal.findUnique({ where: { id: e.promotedDealId } });
    if (existing) return NextResponse.json({ email: e, deal: toVpDTO(existing) });
  }
  const deal = await prisma.vpDeal.create({
    data: {
      dealCode: await nextDealCode(),
      property: e.extractedProperty ?? e.subject.slice(0, 200),
      asset: oneOf(VP_ASSETS, e.asset) ? e.asset : "Other",
      region: oneOf(VP_REGIONS, e.region) ? e.region : "Unknown",
      submarket: e.submarket,
      unitsOrSf: e.unitsOrSf,
      askPrice: e.askPrice,
      noi: e.noi,
      capAtAsk: e.capAtAsk,
      status: "New",
      brokerFirm: e.brokerFirm,
      brokerContact: e.senderName,
      brokerEmail: e.senderEmail,
      lastContact: e.receivedAt,
      sourceName: "VP Email Dealflow",
      mandateFit: e.mandateFit,
      gateReason: e.gateReason,
      latestNote: `From email "${e.subject.slice(0, 160)}" (${e.receivedAt.toISOString().slice(0, 10)})`,
    },
  });
  const email = await prisma.vpEmailDeal.update({ where: { id }, data: { status: "Promoted", promotedDealId: deal.id, actedBy: by, actedAt: new Date() } });
  return NextResponse.json({ email, deal: toVpDTO(deal) });
}
