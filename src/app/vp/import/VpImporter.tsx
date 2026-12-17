"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { cx } from "@/lib/format";
import { Button, PageHeader, toast } from "@/components/ui";
import type { ImportSummary } from "@/lib/vp/import";

/** Drag-and-drop master workbook import: dry-run preview first, then write. */
export function VpImporter({ current }: { current: { deals: number; brokers: number } }) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [preview, setPreview] = useState<ImportSummary | null>(null);
  const [done, setDone] = useState<ImportSummary | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const send = async (f: File, commit: boolean) => {
    setBusy(commit ? "commit" : "preview");
    const fd = new FormData();
    fd.append("file", f);
    if (commit) fd.append("commit", "1");
    const res = await fetch("/api/vp/import", { method: "POST", body: fd }).catch(() => null);
    const out = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok || !out) {
      toast(out?.error ?? "Import failed", { tone: "error", ms: 6000 });
      return null;
    }
    return out as ImportSummary;
  };
  const choose = async (f: File | undefined | null) => {
    if (!f) return;
    if (!/\.(xlsx|csv)$/i.test(f.name)) return toast("Drop an .xlsx or .csv file", { tone: "error" });
    setFile(f);
    setDone(null);
    setPreview(await send(f, false));
  };
  const commit = async () => {
    if (!file) return;
    const out = await send(file, true);
    if (out) {
      setDone(out);
      setPreview(null);
      toast(`Imported ${out.dealRows} deals and ${out.brokerRows} brokers`, { tone: "success", ms: 5000 });
    }
  };

  const s = done ?? preview;
  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Import Master"
        subtitle={<span className="num">Load VP_Pipeline_MASTER (ALL DEALS + BROKER DIRECTORY tabs) or a CSV export · currently {current.deals} deals and {current.brokers} brokers in the portal</span>}
      />
      <div className="flex-1 space-y-5 px-4 py-5 md:px-8 md:py-6">
        <div
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            choose(e.dataTransfer.files?.[0]);
          }}
          className={cx("flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition-colors", over ? "border-accent bg-accent-soft" : "border-line-strong bg-surface hover:border-accent hover:bg-alabaster")}
        >
          {busy === "preview" ? <Loader2 size={26} className="animate-spin text-accent-deep" /> : <Upload size={26} className="text-accent-deep" />}
          <div className="mt-3 font-serif text-[18px] text-ink">{file ? file.name : "Drop VP_Pipeline_MASTER_2026-10-07.xlsx here"}</div>
          <div className="mt-1 text-[12px] text-muted">or click to choose · .xlsx or .csv · nothing is written until you confirm</div>
          <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
        </div>

        <div className="rounded-xl border border-line bg-surface p-4 text-[12px] leading-relaxed text-ink-2">
          <div className="mb-1 font-semibold text-ink">How the import treats your data</div>
          <ul className="list-disc space-y-0.5 pl-4">
            <li>Every row keeps its <b>VP-### Deal ID</b> — existing deals are updated in place, new IDs are added. Re-importing is safe.</li>
            <li><b>Status, Live / Archive, notes, next steps and internal prices</b> come straight from the sheet; status is never re-scored.</li>
            <li>A <b>blank cell never erases</b> a value already in the portal.</li>
            <li>Columns without a dedicated field (Days Quiet, Target vs Ask, Sold vs Ask, partial sold dates like &quot;7/2026&quot;, …) are kept verbatim with the deal.</li>
            <li>Mandate Fit + Gate Reason are scored with the VP playbook (the sheet has no fit column). HOT DEALS / SOLD tabs are views of ALL DEALS and are not imported twice.</li>
          </ul>
        </div>

        {s && (
          <section className={cx("rounded-xl border p-5", done ? "border-pos-line bg-pos-soft" : "border-accent-line bg-surface")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {done ? <CheckCircle2 size={18} className="text-pos" /> : <FileSpreadsheet size={18} className="text-accent-deep" />}
                <h2 className="font-serif text-[18px] text-ink">{done ? "Import complete" : "Preview — nothing written yet"}</h2>
              </div>
              {!done && (
                <Button variant="primary" onClick={commit} disabled={busy !== null}>
                  {busy === "commit" ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Import {s.dealRows} deals{s.brokerRows ? ` + ${s.brokerRows} brokers` : ""}
                </Button>
              )}
              {done && <Link href="/vp/deals" className="text-[12.5px] font-medium text-accent-deep hover:underline">Open Deal Pipeline →</Link>}
            </div>
            <dl className="num mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Deal rows", s.dealRows, s.dealsSheet ?? "—"],
                ["New deals", s.newDeals, "added"],
                ["Updated deals", s.updatedDeals, "matched by VP-###"],
                ["Brokers", s.brokerRows, `${s.newBrokers} new · ${s.brokersSheet ?? "no directory tab"}`],
              ].map(([k, v, sub]) => (
                <div key={k as string} className="rounded-lg border border-line bg-surface px-3 py-2.5">
                  <dt className="text-[11px] text-muted">{k}</dt>
                  <dd className="text-[22px] font-semibold leading-tight text-ink">{v}</dd>
                  <div className="truncate text-[10.5px] text-faint">{sub}</div>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap gap-1.5 text-[11.5px]">
              {Object.entries(s.byStatus).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <span key={k} className="num rounded-full border border-line bg-surface px-2 py-0.5 text-ink-2">{k} <b className="text-ink">{v}</b></span>
              ))}
            </div>
            {s.warnings.length > 0 && (
              <details className="mt-3 text-[11.5px] text-warn">
                <summary className="cursor-pointer">{s.warnings.length} warning{s.warnings.length === 1 ? "" : "s"}</summary>
                <ul className="mt-1 list-disc pl-4">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </details>
            )}
            <div className="mt-3 text-[11px] text-faint">Sheets found: {s.sheets.join(" · ")}</div>
          </section>
        )}
      </div>
    </div>
  );
}
