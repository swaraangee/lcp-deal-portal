import { NextResponse } from "next/server";
import { runStep } from "@/lib/refresh";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Continue a running refresh for one time-boxed step. Concurrent callers get a progress snapshot (busy: true). */
export async function POST(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const snap = await runStep(id);
  return snap ? NextResponse.json(snap) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
