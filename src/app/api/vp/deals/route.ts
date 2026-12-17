import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { nextDealCode, scoreFields, toVpDTO, vpDealData } from "@/lib/vp/data";

export const dynamic = "force-dynamic";

export async function GET() {
  const deals = await prisma.vpDeal.findMany({ orderBy: { dateIn: "desc" } });
  return NextResponse.json(deals.map(toVpDTO));
}

/** Add a deal by hand (broker email, call, OM). New deals start as New (Fresh Dealflow); fit is scored by the playbook unless given. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!String(body.property ?? "").trim()) return NextResponse.json({ error: "Property is required" }, { status: 400 });
  const { data, error } = vpDealData({ status: "New", ...body });
  if (error) return NextResponse.json({ error }, { status: 400 });
  if (!data.mandateFit) {
    const s = scoreFields(data as Parameters<typeof scoreFields>[0]);
    data.mandateFit = s.mandateFit;
    data.gateReason ??= s.gateReason;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const dealCode = typeof body.dealCode === "string" && /^VP-\d+$/i.test(body.dealCode.trim()) && attempt === 0 ? body.dealCode.trim().toUpperCase() : await nextDealCode();
    try {
      const deal = await prisma.vpDeal.create({ data: { ...(data as { property: string }), dealCode } });
      return NextResponse.json(toVpDTO(deal), { status: 201 });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // unique dealCode clash → retry with the next code
    }
  }
  return NextResponse.json({ error: "Could not allocate a deal code — try again." }, { status: 409 });
}
