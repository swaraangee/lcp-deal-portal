import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { FIT_WEIGHTS, keywordPattern, MANDATE_CATEGORIES } from "@/lib/criteria";
import { ensureConfig } from "@/lib/mandate";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const same = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export async function GET() {
  await ensureConfig();
  return NextResponse.json(await prisma.mandateRule.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] }));
}

export async function POST(req: Request) {
  await ensureConfig();
  const b = (await req.json().catch(() => ({}))) as { category?: string; value?: string; fitWeight?: string; parent?: string | null };
  const category = b.category ?? "";
  if (!(MANDATE_CATEGORIES as readonly string[]).includes(category)) return NextResponse.json({ error: "Invalid category" }, { status: 400 });
  const fitWeight = b.fitWeight ?? "Strong Fit";
  if (!(FIT_WEIGHTS as readonly string[]).includes(fitWeight)) return NextResponse.json({ error: "Weight must be Strong Fit or Partial Fit" }, { status: 400 });
  const value = (b.value ?? "").replace(/\s+/g, " ").trim().slice(0, category === "Keyword" ? 240 : 80);
  if (value.length < 2) return NextResponse.json({ error: "Enter at least 2 characters." }, { status: 400 });

  const rules = await prisma.mandateRule.findMany();
  const sectors = rules.filter((r) => r.category === "Sector");
  const segments = rules.filter((r) => r.category === "Industry Segment");
  let parent: string | null = null;

  if (category === "Sector") {
    if (same(value, "Other")) return NextResponse.json({ error: '"Other" is reserved for out-of-mandate deals.' }, { status: 400 });
    if (sectors.some((s) => same(s.value, value))) return NextResponse.json({ error: `"${value}" is already a sector.` }, { status: 409 });
  } else if (category === "Industry Segment") {
    const sec = sectors.find((s) => same(s.value, b.parent));
    if (!sec) return NextResponse.json({ error: "Choose the sector this segment belongs to." }, { status: 400 });
    if (segments.some((s) => same(s.value, value)) || sectors.some((s) => same(s.value, value))) return NextResponse.json({ error: `"${value}" already exists.` }, { status: 409 });
    parent = sec.value;
  } else {
    const home = segments.find((s) => same(s.value, b.parent)) ?? sectors.find((s) => same(s.value, b.parent));
    if (!home) return NextResponse.json({ error: "Choose the segment or sector this keyword classifies into." }, { status: 400 });
    try {
      keywordPattern(value);
    } catch (e) {
      return NextResponse.json({ error: `Invalid keyword: ${(e as Error).message}` }, { status: 400 });
    }
    if (rules.some((r) => r.category === "Keyword" && same(r.value, value) && same(r.parent, home.value))) return NextResponse.json({ error: `"${value}" is already a keyword for ${home.value}.` }, { status: 409 });
    parent = home.value;
  }

  const position = (rules.reduce((m, r) => Math.max(m, r.position), 0) ?? 0) + 1;
  const rule = await prisma.mandateRule.create({ data: { category, value, parent, fitWeight, active: true, position, createdBy: await currentUser() } });

  // How many deals already in the pipeline mention it — a preview of what "Re-Score" will pick up.
  let matches: number | null = null;
  if (category === "Keyword") {
    const re = keywordPattern(value);
    const deals = await prisma.deal.findMany({ select: { title: true, summary: true } });
    matches = deals.filter((d) => re.test(d.title) || re.test(d.summary ?? "")).length;
  }
  return NextResponse.json({ rule, matches }, { status: 201 });
}
