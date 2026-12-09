import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getDealDTO, updateDeal, type DealInput } from "@/lib/deals";
import { CIM_STATUS, LISTING_STATUSES, STATUSES } from "@/lib/criteria";
import { discardToCimTracker } from "@/lib/cim-tracker";
import { sanitize } from "@/lib/sanitize";
import { currentUser } from "@/lib/session";

/**
 * Deal financials and listing details are read-only in the app — they come from the listing / Quick Import.
 * The team can only move a deal through the pipeline and keep notes. Status "Added to CIM Tracker" removes the deal
 * from the portal: PATCH answers { discarded: true, id, title } instead of the deal.
 */
const EDITABLE = ["status", "passReason", "listingStatus", "notes"] as const;

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getDealDTO(id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const locked = Object.keys(raw).filter((k) => !(EDITABLE as readonly string[]).includes(k));
  if (locked.length) return NextResponse.json({ error: `Read-only field${locked.length > 1 ? "s" : ""}: ${locked.join(", ")}` }, { status: 400 });

  const clean = sanitize(raw);
  const patch: DealInput = Object.fromEntries(EDITABLE.filter((k) => k in clean).map((k) => [k, clean[k]]));
  if (patch.status && !(STATUSES as readonly string[]).includes(patch.status)) return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  if (patch.status === CIM_STATUS) {
    const r = await discardToCimTracker(id);
    return r ? NextResponse.json({ discarded: true, id, title: r.title }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (patch.listingStatus && !(LISTING_STATUSES as readonly string[]).includes(patch.listingStatus)) return NextResponse.json({ error: "Invalid listing status" }, { status: 400 });
  try {
    await updateDeal(id, patch, await currentUser());
  } catch (e) {
    const msg = (e as Error).message;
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
