import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { SOURCE_TIERS, SOURCE_TYPES } from "@/lib/sources";
import { toDirectoryRow } from "@/lib/source-directory";

/** Active / Paused toggle (and type / tier / notes). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as { active?: unknown; type?: unknown; tier?: unknown; notes?: unknown; url?: unknown };
  const data: { active?: boolean; type?: string; tier?: string; notes?: string | null; url?: string; lastScrapeOk?: boolean | null; lastScrapeNote?: string | null; lastCheckedAt?: Date | null } = {};
  if ("active" in b) {
    if (typeof b.active !== "boolean") return NextResponse.json({ error: "active must be true or false" }, { status: 400 });
    data.active = b.active;
  }
  if ("type" in b) {
    if (!(SOURCE_TYPES as readonly unknown[]).includes(b.type)) return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    data.type = b.type as string;
  }
  if ("tier" in b) {
    if (!(SOURCE_TIERS as readonly unknown[]).includes(b.tier)) return NextResponse.json({ error: "Invalid tier" }, { status: 400 });
    data.tier = b.tier as string;
  }
  if ("notes" in b) data.notes = typeof b.notes === "string" ? b.notes.trim().slice(0, 1000) || null : null;
  if ("url" in b) {
    try {
      const raw = String(b.url ?? "").trim();
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!u.hostname.includes(".")) throw new Error();
      data.url = u.toString();
    } catch {
      return NextResponse.json({ error: "Enter a valid website URL, e.g. https://www.example.com/listings" }, { status: 400 });
    }
    const cur = await prisma.source.findUnique({ where: { id }, select: { url: true } });
    if (cur && cur.url !== data.url) { data.lastScrapeOk = null; data.lastScrapeNote = null; data.lastCheckedAt = null; } // clear stale failure badges
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  const row = await prisma.source.update({ where: { id }, data, include: { _count: { select: { deals: true } } } }).catch(() => null);
  return row ? NextResponse.json(toDirectoryRow(row)) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** Only sources added from the Source Directory can be removed; catalog sources are paused instead. */
export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await prisma.source.findUnique({ where: { id } });
  if (!s) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (s.scraperKey || s.inCsv || s.inPdf) return NextResponse.json({ error: "Catalog sources can't be deleted — pause it instead." }, { status: 400 });
  await prisma.source.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
