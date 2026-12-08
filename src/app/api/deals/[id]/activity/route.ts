import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/session";

const KINDS = ["note", "call", "email", "meeting"] as const;

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rows = await prisma.dealActivity.findMany({ where: { dealId: id }, orderBy: { createdAt: "desc" }, take: 200 });
  return NextResponse.json(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { body, kind } = (await req.json().catch(() => ({}))) as { body?: string; kind?: string };
  const text = (body ?? "").trim().slice(0, 4000);
  if (!text) return NextResponse.json({ error: "Entry is empty" }, { status: 400 });
  if (!(await prisma.deal.findUnique({ where: { id }, select: { id: true } }))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const row = await prisma.dealActivity.create({
    data: { dealId: id, author: await currentUser(), kind: (KINDS as readonly string[]).includes(kind ?? "") ? kind! : "note", body: text },
  });
  return NextResponse.json({ ...row, createdAt: row.createdAt.toISOString() }, { status: 201 });
}
