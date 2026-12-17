import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { VP_OWNERS, VP_SECTIONS, oneOf } from "@/lib/vp/constants";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  if ("done" in b) data.done = Boolean(b.done);
  if (typeof b.title === "string" && b.title.trim()) data.title = b.title.trim().slice(0, 1000);
  if (oneOf(VP_SECTIONS, b.section)) data.section = b.section;
  if ("owner" in b) data.owner = oneOf(VP_OWNERS, b.owner) ? b.owner : null;
  if ("dealCode" in b) data.dealCode = typeof b.dealCode === "string" && b.dealCode.trim() ? b.dealCode.trim().toUpperCase() : null;
  if ("dueDate" in b) {
    const t = b.dueDate ? new Date(String(b.dueDate)) : null;
    data.dueDate = t && !Number.isNaN(t.getTime()) ? t : null;
  }
  const item = await prisma.vpOpenItem.update({ where: { id }, data }).catch(() => null);
  return item ? NextResponse.json(item) : NextResponse.json({ error: "Item not found" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.vpOpenItem.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
