import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEmailDTO, REVIEW_STATUSES, saveEmailReview, toEmailDTO } from "@/lib/email-deals";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** GET — one email with its full body (the list payload leaves bodies out). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const e = await getEmailDTO(id);
  return e ? NextResponse.json(e) : NextResponse.json({ error: "Email not found" }, { status: 404 });
}

/** PATCH { reviewStatus?, teamNotes? } saves the team's triage state; PATCH { status: "Dismissed" | "New" } — dismiss an email teaser, or restore it. (Promoting has its own route.) */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { status?: string; reviewStatus?: string; teamNotes?: string };
  if (body.reviewStatus !== undefined || body.teamNotes !== undefined) {
    if (body.reviewStatus !== undefined && !(REVIEW_STATUSES as readonly string[]).includes(body.reviewStatus)) return NextResponse.json({ error: `reviewStatus must be one of ${REVIEW_STATUSES.join(", ")}` }, { status: 400 });
    if (!(await prisma.emailDeal.findUnique({ where: { id }, select: { id: true } }))) return NextResponse.json({ error: "Email not found" }, { status: 404 });
    return NextResponse.json(await saveEmailReview(id, { status: body.reviewStatus, notes: body.teamNotes }, await currentUser()));
  }
  if (body.status !== "Dismissed" && body.status !== "New") return NextResponse.json({ error: "status must be Dismissed or New" }, { status: 400 });
  const cur = await prisma.emailDeal.findUnique({ where: { id } });
  if (!cur) return NextResponse.json({ error: "Email not found" }, { status: 404 });
  if (cur.status === "Promoted") return NextResponse.json({ error: "Already promoted to the pipeline" }, { status: 409 });
  const row = await prisma.emailDeal.update({ where: { id }, data: { status: body.status, actedBy: body.status === "New" ? null : await currentUser(), actedAt: body.status === "New" ? null : new Date() } });
  return NextResponse.json(toEmailDTO(row));
}
