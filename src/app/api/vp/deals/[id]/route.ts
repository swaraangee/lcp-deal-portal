import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toVpDTO, vpDealData } from "@/lib/vp/data";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { data, error } = vpDealData(body);
  if (error) return NextResponse.json({ error }, { status: 400 });
  try {
    return NextResponse.json(toVpDTO(await prisma.vpDeal.update({ where: { id }, data })));
  } catch {
    return NextResponse.json({ error: "Deal not found" }, { status: 404 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.vpDeal.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
