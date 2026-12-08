import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

const FIELDS = ["name", "firm", "title", "workPhone", "directPhone", "email", "notes"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json()) as Record<string, unknown>;
  const data: Record<string, string | null> = {};
  for (const f of FIELDS) if (f in body) data[f] = typeof body[f] === "string" ? (body[f] as string).trim() || null : null;
  if ("name" in data && !data.name) return NextResponse.json({ error: "Name is required" }, { status: 400 });
  if ("firm" in data && !data.firm) return NextResponse.json({ error: "Firm is required" }, { status: 400 });
  const before = await prisma.brokerContact.findUnique({ where: { id } });
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const c = await prisma.brokerContact.update({ where: { id }, data });
  // keep linked deals' denormalized contact fields in sync where they were blank or matched the old value
  const sync: Record<string, string | null> = {};
  for (const [contactField, dealField] of [["name", "contactName"], ["workPhone", "workPhone"], ["directPhone", "directPhone"], ["email", "email"]] as const) {
    if (contactField in data) sync[dealField] = c[contactField];
  }
  if (Object.keys(sync).length) {
    for (const [field, value] of Object.entries(sync)) {
      const old = before[(field === "contactName" ? "name" : field) as "name" | "workPhone" | "directPhone" | "email"];
      await prisma.deal.updateMany({ where: { contactId: id, OR: [{ [field]: null }, { [field]: old }] }, data: { [field]: value } });
    }
  }
  return NextResponse.json(c);
}
