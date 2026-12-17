import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { VP_SOURCE_STATUSES, VP_SOURCE_TIERS, oneOf } from "@/lib/vp/constants";
import { cleanUrl } from "../url";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  if ("listingsUrl" in b) {
    const url = cleanUrl(b.listingsUrl);
    if (url === false) return NextResponse.json({ error: "Listings URL must start with http:// or https://" }, { status: 400 });
    data.listingsUrl = url;
  }
  if (oneOf(VP_SOURCE_STATUSES, b.status)) data.status = b.status;
  if (oneOf(VP_SOURCE_TIERS, b.tier)) data.tier = b.tier;
  if ("focus" in b) data.focus = typeof b.focus === "string" && b.focus.trim() ? b.focus.trim() : null;
  const s = await prisma.vpSource.update({ where: { id }, data }).catch(() => null);
  return s ? NextResponse.json(s) : NextResponse.json({ error: "Source not found" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.vpSource.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
