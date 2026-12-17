import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { VP_SOURCE_STATUSES, VP_SOURCE_TIERS, oneOf } from "@/lib/vp/constants";
import { cleanUrl } from "./url";

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(b.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Name is required" }, { status: 400 });
  const url = cleanUrl(b.listingsUrl);
  if (url === false) return NextResponse.json({ error: "Listings URL must start with http:// or https://" }, { status: 400 });
  try {
    const s = await prisma.vpSource.create({
      data: {
        name: name.slice(0, 200),
        tier: oneOf(VP_SOURCE_TIERS, b.tier) ? b.tier : "B",
        status: oneOf(VP_SOURCE_STATUSES, b.status) ? b.status : "Active",
        focus: typeof b.focus === "string" && b.focus.trim() ? b.focus.trim() : null,
        listingsUrl: url,
      },
    });
    return NextResponse.json(s, { status: 201 });
  } catch {
    return NextResponse.json({ error: `A source named "${name}" already exists` }, { status: 409 });
  }
}
