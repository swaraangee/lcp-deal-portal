import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { VP_OWNERS, VP_SECTIONS, oneOf } from "@/lib/vp/constants";

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const title = String(b.title ?? "").trim();
  if (!title) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  if (!oneOf(VP_SECTIONS, b.section)) return NextResponse.json({ error: `Section must be one of: ${VP_SECTIONS.join(", ")}` }, { status: 400 });
  const due = b.dueDate ? new Date(String(b.dueDate)) : null;
  const item = await prisma.vpOpenItem.create({
    data: {
      section: b.section,
      title: title.slice(0, 1000),
      owner: oneOf(VP_OWNERS, b.owner) ? b.owner : null,
      dealCode: typeof b.dealCode === "string" && b.dealCode.trim() ? b.dealCode.trim().toUpperCase() : null,
      dueDate: due && !Number.isNaN(due.getTime()) ? due : null,
    },
  });
  return NextResponse.json(item, { status: 201 });
}
