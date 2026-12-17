import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { text?: string };
  const text = String(b.text ?? "").trim();
  if (!text) return NextResponse.json({ error: "Text is required" }, { status: 400 });
  const last = await prisma.vpBrief.findFirst({ orderBy: { position: "desc" } });
  return NextResponse.json(await prisma.vpBrief.create({ data: { text: text.slice(0, 2000), position: (last?.position ?? 0) + 1 } }), { status: 201 });
}
