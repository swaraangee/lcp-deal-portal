import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureConfig } from "@/lib/mandate";
import { currentUser } from "@/lib/session";
import { catalogFieldsFor, SOURCE_TIERS, SOURCE_TYPES, type SourceTier, type SourceType } from "@/lib/sources";
import { toDirectoryRow } from "@/lib/source-directory";

export const dynamic = "force-dynamic";

export async function GET() {
  await ensureConfig();
  const rows = await prisma.source.findMany({ include: { _count: { select: { deals: true } } }, orderBy: { name: "asc" } });
  return NextResponse.json(rows.map(toDirectoryRow));
}

/** "+ Add Website / Broker Firm": saved straight to Neon as Active, so the next Refresh scans it. */
export async function POST(req: Request) {
  await ensureConfig();
  const b = (await req.json().catch(() => ({}))) as { name?: string; url?: string; type?: string; tier?: string; notes?: string };
  const name = (b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (name.length < 2) return NextResponse.json({ error: "Enter the broker firm or platform name." }, { status: 400 });
  let url: string;
  try {
    const raw = (b.url ?? "").trim();
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new Error();
    url = u.toString();
  } catch {
    return NextResponse.json({ error: "Enter a valid website URL, e.g. https://www.example.com/listings" }, { status: 400 });
  }
  if (!(SOURCE_TYPES as readonly string[]).includes(b.type ?? "")) return NextResponse.json({ error: "Choose a type." }, { status: 400 });
  if (!(SOURCE_TIERS as readonly string[]).includes(b.tier ?? "")) return NextResponse.json({ error: "Choose a fit tier." }, { status: 400 });

  const all = await prisma.source.findMany({ select: { name: true, url: true } });
  const sameName = all.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (sameName) return NextResponse.json({ error: `"${sameName.name}" is already in the directory.` }, { status: 409 });
  const page = pageKey(url);
  const sameSite = all.find((s) => s.url && pageKey(s.url) === page);
  if (sameSite) return NextResponse.json({ error: `That page is already scanned as "${sameSite.name}".` }, { status: 409 });

  const author = await currentUser();
  const type = b.type as SourceType;
  const tier = b.tier as SourceTier;
  const created = await prisma.source.create({
    data: {
      name, url, type, tier, active: true,
      ...catalogFieldsFor(type, tier),
      notes: b.notes?.trim().slice(0, 1000) || null,
      fitRationale: `Added from the Source Directory by ${author} on ${new Date().toISOString().slice(0, 10)}.`,
      inCsv: false, inPdf: false,
    },
    include: { _count: { select: { deals: true } } },
  });
  return NextResponse.json(toDirectoryRow(created), { status: 201 });
}

/** Same page regardless of protocol, "www." or trailing slash. */
function pageKey(u: string): string {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}${x.search}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}
