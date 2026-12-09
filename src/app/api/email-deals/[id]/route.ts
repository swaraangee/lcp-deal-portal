import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toEmailDTO } from "@/lib/email-deals";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** PATCH { status: "Dismissed" | "New" } — dismiss an email teaser, or restore it. (Promoting has its own route.) */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { status?: string };
  if (body.status !== "Dismissed" && body.status !== "New") return NextResponse.json({ error: "status must be Dismissed or New" }, { status: 400 });
  const cur = await prisma.emailDeal.findUnique({ where: { id } });
  if (!cur) return NextResponse.json({ error: "Email not found" }, { status: 404 });
  if (cur.status === "Promoted") return NextResponse.json({ error: "Already promoted to the pipeline" }, { status: 409 });
  const row = await prisma.emailDeal.update({ where: { id }, data: { status: body.status, actedBy: body.status === "New" ? null : await currentUser(), actedAt: body.status === "New" ? null : new Date() } });
  return NextResponse.json(toEmailDTO(row));
}
