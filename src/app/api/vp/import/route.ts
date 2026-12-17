import { NextResponse } from "next/server";
import { importParsed, parseUpload } from "@/lib/vp/import";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** multipart: file (.xlsx / .csv), commit=1 to write (otherwise a dry-run preview). */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Attach an .xlsx or .csv file" }, { status: 400 });
  if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: "File is larger than 15 MB" }, { status: 413 });
  if (!/\.(xlsx|csv)$/i.test(file.name)) return NextResponse.json({ error: "Only .xlsx or .csv files can be imported" }, { status: 400 });
  try {
    const parsed = await parseUpload(file.name, Buffer.from(await file.arrayBuffer()));
    if (!parsed.deals.length && !parsed.brokers.length) {
      return NextResponse.json({ error: `No "Deal ID" or "Broker Firm" header found in ${parsed.sheets.join(", ") || "the file"}. Use the ALL DEALS / BROKER DIRECTORY tabs of the master workbook.` }, { status: 422 });
    }
    return NextResponse.json(await importParsed(file.name, parsed, form!.get("commit") === "1"));
  } catch (e) {
    return NextResponse.json({ error: `Could not read the file: ${(e as Error).message.slice(0, 200)}` }, { status: 422 });
  }
}
