import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const text = String(((await req.json().catch(() => ({}))) as { text?: string }).text ?? "").trim();
  if (!text) return NextResponse.json({ error: "Text is required" }, { status: 400 });
  const row = await prisma.vpBrief.update({ where: { id }, data: { text: text.slice(0, 2000) } }).catch(() => null);
  return row ? NextResponse.json(row) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.vpBrief.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
