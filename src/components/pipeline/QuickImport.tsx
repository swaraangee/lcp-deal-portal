"use client";

import { useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, Sparkles, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import type { ParsedListing } from "@/lib/parse";
import type { ScoreResult } from "@/lib/criteria";
import { DEFAULT_TAXONOMY, type Taxonomy } from "@/lib/criteria";
import { cx, fmtMoney, parseMoney } from "@/lib/format";
import { Button, FitBadge } from "../ui";
import type { SourceLite } from "./Pipeline";

type Form = Record<keyof ParsedListing, string>;

const FIELDS: { key: keyof ParsedListing; label: string; span?: number; money?: boolean }[] = [
  { key: "title", label: "Deal title", span: 6 },
  { key: "revenue", label: "Revenue", span: 3, money: true },
  { key: "ebitda", label: "EBITDA", span: 3, money: true },
  { key: "cashFlow", label: "Cash flow / SDE", span: 3, money: true },
  { key: "askingPrice", label: "Asking price", span: 3, money: true },
  { key: "address", label: "Street address", span: 6 },
  { key: "city", label: "City", span: 3 },
  { key: "state", label: "State", span: 1 },
  { key: "zip", label: "Zip", span: 2 },
  { key: "locationText", label: "Region / location note", span: 6 },
  { key: "brokerFirm", label: "Broker firm", span: 3 },
  { key: "contactName", label: "Contact name", span: 3 },
  { key: "workPhone", label: "Work phone", span: 3 },
  { key: "directPhone", label: "Direct / cell", span: 3 },
  { key: "email", label: "Email", span: 3 },
  { key: "listingUrl", label: "Listing URL", span: 3 },
];

const SAMPLE = `Subject: New Listing: Commercial HVAC Service Company – Long Island, NY

Confidential opportunity. Established commercial HVAC service and maintenance contractor headquartered in Hicksville, NY 11801, serving 350+ office, retail and healthcare facilities across Nassau and Suffolk. Roughly 65% of revenue comes from recurring preventive maintenance agreements and no customer accounts for more than 7% of sales. The founder is ready to retire; a general manager and two service managers run day-to-day operations.

Revenue: $11.8M | Adj. EBITDA: $1.9M | Asking Price: $10.5M

Best regards,
Jennifer Alvarez
Managing Director, Bayview M&A Partners
Office: (516) 555-0192
Cell: 631-555-0147
jalvarez@bayviewma.example.com`;

export function QuickImport({ sources, taxonomy = DEFAULT_TAXONOMY, initialSourceId, onClose, onCreated, onOpenExisting }: { sources: SourceLite[]; taxonomy?: Taxonomy; initialSourceId: string | null; onClose: () => void; onCreated: (d: DealDTO) => void; onOpenExisting: (id: string) => void }) {
  const SECTORS = taxonomy.sectors;
  const gated = sources.filter((s) => s.isGated);
  const [sourceId, setSourceId] = useState(initialSourceId ?? gated.find((s) => /axial/i.test(s.name))?.id ?? "");
  const [text, setText] = useState("");
  const [step, setStep] = useState<"paste" | "review">("paste");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [sector, setSector] = useState<{ sector: string; subVertical: string }>({ sector: "", subVertical: "" });
  const [summary, setSummary] = useState("");
  const [score, setScore] = useState<ScoreResult | null>(null);
  const [dup, setDup] = useState<{ id: string; title: string } | null>(null);

  const parse = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/parse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, sourceId }) });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(body.error ?? "Could not parse");
    const p = body.parsed as ParsedListing;
    const f = Object.fromEntries(FIELDS.map(({ key, money }) => [key, p[key] == null ? "" : money ? Number(p[key]).toLocaleString("en-US") : String(p[key])])) as Form;
    setForm(f);
    setSector({ sector: p.sector ?? "", subVertical: p.subVertical ?? "" });
    setSummary(p.summary ?? "");
    setScore(body.score);
    setDup(body.duplicate);
    setStep("review");
  };

  const create = async (force = false) => {
    if (!form) return;
    setBusy(true);
    setErr(null);
    const payload: Record<string, unknown> = { ...form, sector: sector.sector || null, subVertical: sector.subVertical || null, summary, sourceId: sourceId || null, rawText: text, origin: "import", force };
    for (const f of FIELDS) if (f.money) payload[f.key] = parseMoney(form[f.key]);
    const res = await fetch("/api/deals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await res.json();
    setBusy(false);
    if (res.status === 409) return setDup({ id: body.duplicateId, title: body.duplicateTitle });
    if (!res.ok) return setErr(body.error ?? "Could not save");
    onCreated(body as DealDTO);
  };

  const found = form ? FIELDS.filter((f) => form[f.key]).length : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim px-4 py-10">
      <div className="fade-in w-full max-w-[760px] rounded-xl border border-line bg-surface shadow-[0_24px_64px_-24px_rgba(15,23,42,0.35)]">
        <div className="flex items-start justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="font-serif text-[21px] font-medium text-ink">Add Off-Market Deal · Parse Listing</h2>
            <p className="mt-0.5 text-[12px] text-muted">For gated networks (Axial, DealStream, WithKumo, Raincatcher, Interexo, Paragon) — paste listing text or a teaser email to extract financials, location and broker contact.</p>
          </div>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close">
            <X size={17} />
          </button>
        </div>

        {step === "paste" ? (
          <div className="space-y-3 px-6 py-5">
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">Source platform</span>
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[12.5px] outline-none focus:border-accent">
                <option value="">— Other / direct broker email —</option>
                <optgroup label="Gated networks">
                  {gated.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </optgroup>
                <optgroup label="All sources">
                  {sources.filter((s) => !s.isGated).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 flex items-center justify-between text-[11px] text-muted">
                Listing text or teaser email
                <button type="button" className="text-accent-deep hover:underline" onClick={() => setText(SAMPLE)}>Insert example</button>
              </span>
              <textarea
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={14}
                placeholder="Paste the full listing page text or the broker's teaser email here…"
                className="num w-full rounded-md border border-line bg-surface px-3 py-2.5 font-mono text-[12px] leading-[1.55] outline-none placeholder:font-sans placeholder:text-faint focus:border-accent"
              />
            </label>
            {err && <div className="text-[12px] text-neg">{err}</div>}
            <div className="flex justify-end gap-2">
              <Button onClick={onClose} variant="ghost">Cancel</Button>
              <Button variant="primary" onClick={parse} disabled={busy || text.trim().length < 20}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Parse listing
              </Button>
            </div>
          </div>
        ) : (
          form && (
            <div className="px-6 py-5">
              <div className="mb-4 flex items-center justify-between rounded-md border border-line bg-alabaster px-3 py-2.5">
                <div className="text-[12px] text-muted">
                  Extracted <span className="num font-medium text-ink">{found}</span> of {FIELDS.length} fields — review and correct before adding.
                  {score && <div className="mt-0.5 text-[11px] text-faint">{score.reasons.slice(0, 3).join(" · ")}</div>}
                </div>
                {score && <FitBadge fit={score.fitBadge} size="md" />}
              </div>
              {dup && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-accent-line bg-accent-soft px-3 py-2 text-[12px] text-ink">
                  <span className="flex items-center gap-1.5"><AlertTriangle size={14} className="text-accent-deep" /> Possible duplicate of <b className="font-medium">{dup.title}</b></span>
                  <span className="flex gap-2">
                    <button className="text-accent-deep underline underline-offset-2" onClick={() => onOpenExisting(dup.id)}>Open existing</button>
                    <button className="text-muted underline underline-offset-2" onClick={() => create(true)}>Add anyway</button>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-6 gap-3">
                {FIELDS.map((f) => (
                  <label key={f.key} className={cx("block", `col-span-${f.span ?? 3}`)} style={{ gridColumn: `span ${f.span ?? 3} / span ${f.span ?? 3}` }}>
                    <span className="mb-1 flex justify-between text-[11px] text-muted">
                      {f.label}
                      {f.money && form[f.key] && <span className="num text-ink-2">{fmtMoney(parseMoney(form[f.key]))}</span>}
                    </span>
                    <input
                      value={form[f.key]}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                      placeholder="—"
                      className={cx("num h-8 w-full rounded-md border bg-surface px-2.5 text-[12.5px] outline-none focus:border-accent", form[f.key] ? "border-line" : "border-dashed border-line-strong", f.money && "text-right")}
                    />
                  </label>
                ))}
                <label className="col-span-3 block" style={{ gridColumn: "span 3 / span 3" }}>
                  <span className="mb-1 block text-[11px] text-muted">Sector</span>
                  <select value={sector.sector} onChange={(e) => setSector({ sector: e.target.value, subVertical: SECTORS.find((s) => s.name === e.target.value)?.segments[0]?.name ?? "" })} className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[12.5px] outline-none focus:border-accent">
                    <option value="">Unclassified</option>
                    {SECTORS.map((s) => <option key={s.name}>{s.name}</option>)}
                    <option value="Other">Other (out of mandate)</option>
                  </select>
                </label>
                <label className="col-span-3 block" style={{ gridColumn: "span 3 / span 3" }}>
                  <span className="mb-1 block text-[11px] text-muted">Sub-vertical</span>
                  <select value={sector.subVertical} onChange={(e) => setSector({ ...sector, subVertical: e.target.value })} className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[12.5px] outline-none focus:border-accent">
                    <option value="">—</option>
                    {(SECTORS.find((s) => s.name === sector.sector)?.segments ?? []).map((s) => <option key={s.name}>{s.name}</option>)}
                    {sector.sector === "Other" && sector.subVertical && <option>{sector.subVertical}</option>}
                  </select>
                </label>
                <label className="block" style={{ gridColumn: "span 6 / span 6" }}>
                  <span className="mb-1 block text-[11px] text-muted">Executive summary</span>
                  <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={4} className="w-full rounded-md border border-line bg-surface px-2.5 py-2 text-[12.5px] leading-[1.5] outline-none focus:border-accent" />
                </label>
              </div>
              {err && <div className="mt-3 text-[12px] text-neg">{err}</div>}
              <div className="mt-5 flex justify-between">
                <Button variant="ghost" onClick={() => setStep("paste")}><ArrowLeft size={14} /> Back to text</Button>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={onClose}>Cancel</Button>
                  <Button variant="primary" onClick={() => create(false)} disabled={busy || !form.title.trim()}>
                    {busy && <Loader2 size={14} className="animate-spin" />} Add to pipeline
                  </Button>
                </div>
              </div>
              <p className="mt-2 text-right text-[11px] text-faint">Drive time from Great Neck is computed on save.</p>
            </div>
          )
        )}
      </div>
    </div>
  );
}
