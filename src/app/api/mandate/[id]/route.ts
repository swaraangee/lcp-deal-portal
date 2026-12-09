import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { FIT_WEIGHTS } from "@/lib/criteria";

/** Toggle active / change weight. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as { active?: unknown; fitWeight?: unknown };
  const data: { active?: boolean; fitWeight?: string } = {};
  if ("active" in b) {
    if (typeof b.active !== "boolean") return NextResponse.json({ error: "active must be true or false" }, { status: 400 });
    data.active = b.active;
  }
  if ("fitWeight" in b) {
    if (!(FIT_WEIGHTS as readonly unknown[]).includes(b.fitWeight)) return NextResponse.json({ error: "Weight must be Strong Fit or Partial Fit" }, { status: 400 });
    data.fitWeight = b.fitWeight as string;
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  const rule = await prisma.mandateRule.update({ where: { id }, data }).catch(() => null);
  return rule ? NextResponse.json(rule) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** Removing a sector removes its segments and keywords; removing a segment removes its keywords. */
export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rule = await prisma.mandateRule.findUnique({ where: { id } });
  if (!rule) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const ids = [rule.id];
  if (rule.category !== "Keyword") {
    const all = await prisma.mandateRule.findMany({ select: { id: true, category: true, value: true, parent: true } });
    const eq = (a: string | null, b: string) => (a ?? "").toLowerCase() === b.toLowerCase();
    const segs = rule.category === "Sector" ? all.filter((r) => r.category === "Industry Segment" && eq(r.parent, rule.value)) : [];
    const homes = [rule.value, ...segs.map((s) => s.value)];
    ids.push(...segs.map((s) => s.id), ...all.filter((r) => r.category === "Keyword" && homes.some((h) => eq(r.parent, h))).map((r) => r.id));
  }
  await prisma.mandateRule.deleteMany({ where: { id: { in: ids } } });
  return NextResponse.json({ ok: true, deleted: ids });
}
