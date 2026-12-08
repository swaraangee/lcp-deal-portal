import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getDealDTO, updateDeal } from "@/lib/deals";
import { LISTING_STATUSES, STATUSES } from "@/lib/criteria";
import { sanitize } from "@/lib/sanitize";
import { currentUser } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getDealDTO(id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const raw = (await req.json()) as Record<string, unknown>;
  const patch = sanitize(raw);
  if (patch.status && !(STATUSES as readonly string[]).includes(patch.status)) return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  if (patch.listingStatus && !(LISTING_STATUSES as readonly string[]).includes(patch.listingStatus)) return NextResponse.json({ error: "Invalid listing status" }, { status: 400 });
  if ("title" in patch && !patch.title) return NextResponse.json({ error: "Title cannot be empty" }, { status: 400 });
  if ("assignedTo" in patch) {
    const current = await prisma.deal.findUnique({ where: { id }, select: { assignedTo: true } });
    if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // Optimistic check: someone else claimed (or released) this deal since you loaded it
    if ("ifAssignedTo" in raw && (raw.ifAssignedTo ?? null) !== (current.assignedTo ?? null)) {
      return NextResponse.json({ error: "conflict", assignedTo: current.assignedTo, message: current.assignedTo ? `${current.assignedTo} took this deal while you were viewing it.` : "This deal was just unassigned by a teammate." }, { status: 409 });
    }
    if (patch.assignedTo && !(await prisma.teamMember.findFirst({ where: { name: patch.assignedTo, active: true } }))) {
      return NextResponse.json({ error: `"${patch.assignedTo}" is not on the team roster` }, { status: 400 });
    }
  }
  try {
    await updateDeal(id, patch, await currentUser());
  } catch (e) {
    const msg = (e as Error).message;
    if (/Unique constraint/i.test(msg)) return NextResponse.json({ error: "Another deal already uses that listing URL" }, { status: 409 });
    if (/No .* found|not found/i.test(msg)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    throw e;
  }
  return NextResponse.json(await getDealDTO(id));
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.deal.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
