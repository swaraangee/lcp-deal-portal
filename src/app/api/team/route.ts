import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { cleanDisplayName } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: "asc" } }));
}

export async function POST(req: Request) {
  const { name, timezone } = (await req.json().catch(() => ({}))) as { name?: string; timezone?: string };
  const clean = cleanDisplayName(name);
  if (!clean) return NextResponse.json({ error: "Name must be at least 2 characters" }, { status: 400 });
  const tz = typeof timezone === "string" ? timezone.slice(0, 40) || null : null;
  const m = await prisma.teamMember.upsert({ where: { name: clean }, create: { name: clean, timezone: tz }, update: { active: true, ...(tz ? { timezone: tz } : {}) } });
  return NextResponse.json(m, { status: 201 });
}

/** Removing a member only hides them from the dropdown; deals they own keep the name for history. */
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await prisma.teamMember.update({ where: { id }, data: { active: false } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
