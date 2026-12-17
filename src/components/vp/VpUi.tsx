"use client";

import { useEffect, useState } from "react";
import { Loader2, Lock, X } from "lucide-react";
import { cx } from "@/lib/format";
import { toast } from "@/components/ui";
import { INTERNAL_WARNING, VP_ASSETS, VP_FITS, VP_LIVE, VP_PRICE_BASIS, VP_REGIONS, VP_STATUSES, type VpDealDTO } from "@/lib/vp/constants";

const STATUS_TONE: Record<string, string> = {
  HOT: "border-neg-line bg-neg-soft text-neg",
  Active: "border-pos-line bg-pos-soft text-pos",
  Screening: "border-accent-line bg-accent-soft text-accent-deep",
  Confirm: "border-accent-line bg-accent-soft text-accent-deep",
  Watch: "border-line-strong bg-surface text-ink-2",
};

export function StatusChip({ status }: { status: string }) {
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium leading-4", STATUS_TONE[status] ?? "border-line bg-line-2 text-muted")}>{status}</span>;
}

export function FitChip({ fit }: { fit: string }) {
  const cls = fit === "Strong Fit" ? "border-pos-line bg-pos-soft text-pos" : fit === "Partial Fit" ? "border-accent-line bg-accent-soft text-accent-deep" : fit === "Needs Info" ? "border-line-strong bg-surface text-ink-2" : "border-line bg-line-2 text-muted";
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-px text-[11px] font-medium", cls)}>{fit}</span>;
}

/** Marks Target / Walk-Away figures: internal pricing, never shared with brokers. */
export function InternalBadge({ compact }: { compact?: boolean }) {
  return (
    <span title={INTERNAL_WARNING} className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-neg-line bg-neg-soft px-1 py-px text-[9.5px] font-semibold uppercase tracking-[0.06em] text-neg">
      <Lock size={9} strokeWidth={2.5} />
      {compact ? "Internal" : INTERNAL_WARNING}
    </span>
  );
}

/** PATCH a VP deal; returns the updated DTO or null (and toasts the error). */
export async function patchVpDeal(id: string, patch: Record<string, unknown>): Promise<VpDealDTO | null> {
  const res = await fetch(`/api/vp/deals/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null);
  const body = await res?.json().catch(() => ({}));
  if (!res?.ok) {
    toast(body?.error ?? "Couldn't update this deal", { tone: "error" });
    return null;
  }
  return body as VpDealDTO;
}

type FieldDef = { key: keyof VpDealDTO; label: string; kind: "text" | "num" | "date" | "select" | "area"; options?: readonly string[]; internal?: boolean; wide?: boolean };

const SECTIONS: { title: string; fields: FieldDef[] }[] = [
  {
    title: "Property",
    fields: [
      { key: "property", label: "Property (address / name)", kind: "text", wide: true },
      { key: "asset", label: "Asset", kind: "select", options: VP_ASSETS },
      { key: "region", label: "Region", kind: "select", options: VP_REGIONS },
      { key: "submarket", label: "Submarket", kind: "text" },
      { key: "unitsOrSf", label: "Units or SF", kind: "num" },
      { key: "bbl", label: "BBL", kind: "text" },
      { key: "driveTimeMin", label: "Drive time (min)", kind: "num" },
      { key: "yearBuilt", label: "Year built", kind: "num" },
      { key: "listingUrl", label: "Listing URL", kind: "text", wide: true },
    ],
  },
  {
    title: "Status & Fit",
    fields: [
      { key: "status", label: "Status", kind: "select", options: VP_STATUSES },
      { key: "liveOrArchive", label: "Live / Archive", kind: "select", options: VP_LIVE },
      { key: "mandateFit", label: "Mandate fit (blank = score with playbook)", kind: "select", options: ["", ...VP_FITS] },
      { key: "gateReason", label: "Gate reason", kind: "text" },
      { key: "dateIn", label: "Date in", kind: "date" },
      { key: "lastContact", label: "Last contact", kind: "date" },
      { key: "sourceName", label: "Source", kind: "text" },
    ],
  },
  {
    title: "Broker",
    fields: [
      { key: "brokerFirm", label: "Broker firm", kind: "text" },
      { key: "brokerContact", label: "Broker contact", kind: "text" },
      { key: "brokerEmail", label: "Broker email", kind: "text" },
    ],
  },
  {
    title: "Pricing & Underwriting",
    fields: [
      { key: "askPrice", label: "Ask price ($)", kind: "num" },
      { key: "targetPrice", label: "Target price ($)", kind: "num", internal: true },
      { key: "walkAwayPrice", label: "Walk-away price ($)", kind: "num", internal: true },
      { key: "priceBasis", label: "Price basis", kind: "text", wide: true },
      { key: "noi", label: "NOI ($)", kind: "num" },
      { key: "capAtAsk", label: "Cap at ask (%)", kind: "num" },
      { key: "freeMarketPct", label: "Free market (%)", kind: "num" },
      { key: "occupancyPct", label: "Occupancy (%)", kind: "num" },
      { key: "j51Or421a", label: "J-51 / 421-a", kind: "text" },
      { key: "sellerBasis", label: "Seller basis", kind: "text" },
    ],
  },
  {
    title: "Notes",
    fields: [
      { key: "latestNote", label: "Latest note", kind: "area", wide: true },
      { key: "nextStep", label: "Next step", kind: "area", wide: true },
      { key: "whyKilledOrIssue", label: "Why killed / issue", kind: "area", wide: true },
    ],
  },
  {
    title: "Sale (comps)",
    fields: [
      { key: "soldPrice", label: "Sold price ($)", kind: "num" },
      { key: "soldDate", label: "Sold date", kind: "date" },
      { key: "buyer", label: "Buyer", kind: "text" },
      { key: "saleSource", label: "Sale source", kind: "text" },
    ],
  },
];

const toInput = (v: unknown, kind: FieldDef["kind"]) => (v == null ? "" : kind === "date" ? String(v).slice(0, 10) : String(v));

/** Right-hand drawer with every Pipeline Manual field — used for new deals and full edits. */
export function VpDealEditor({ deal, onClose, onSaved }: { deal: VpDealDTO | null; onClose: () => void; onSaved: (d: VpDealDTO, created: boolean) => void }) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const f: Record<string, string> = {};
    for (const s of SECTIONS) for (const fd of s.fields) f[fd.key] = toInput(deal?.[fd.key], fd.kind);
    if (!deal) Object.assign(f, { asset: "Multifamily", region: "Unknown", status: "New", liveOrArchive: "Live", mandateFit: "", dateIn: new Date().toISOString().slice(0, 10) });
    setForm(f);
  }, [deal]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body: Record<string, unknown> = {};
    for (const s of SECTIONS) for (const fd of s.fields) if (deal == null ? form[fd.key] !== "" : form[fd.key] !== toInput(deal[fd.key], fd.kind)) body[fd.key] = form[fd.key] === "" ? null : form[fd.key];
    if (deal && "status" in body && !("liveOrArchive" in body)) delete body.liveOrArchive;
    const res = await fetch(deal ? `/api/vp/deals/${deal.id}` : "/api/vp/deals", { method: deal ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) return toast(out?.error ?? "Save failed", { tone: "error" });
    toast(deal ? `Saved ${out.dealCode}` : `Added ${out.dealCode}`, { tone: "success" });
    onSaved(out as VpDealDTO, !deal);
  };

  const input = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-[12.5px] outline-none focus:border-accent";
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={deal ? `Edit ${deal.dealCode}` : "New deal"}>
      <div className="fade-in absolute inset-0 bg-scrim" onClick={onClose} />
      <form onSubmit={save} className="drawer-in absolute inset-y-0 right-0 flex w-[min(100vw,620px)] flex-col border-l border-line bg-surface shadow-[0_24px_64px_-16px_rgb(0_0_0/0.45)]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <div className="text-[11px] uppercase tracking-[0.12em] text-faint">{deal ? deal.dealCode : "New deal"}</div>
            <div className="font-serif text-[19px] text-ink">{deal ? deal.property : "Add a deal to the VP pipeline"}</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-2 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="scroll-thin flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {SECTIONS.map((s) => (
            <fieldset key={s.title}>
              <legend className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                {s.title}
                {s.title.startsWith("Pricing") && <InternalBadge />}
              </legend>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                {s.fields.map((fd) => (
                  <label key={fd.key} className={cx("block", fd.wide && "col-span-2")}>
                    <span className="mb-1 flex items-center gap-1.5 text-[11px] text-muted">
                      {fd.label}
                      {fd.internal && <InternalBadge compact />}
                    </span>
                    {fd.kind === "select" ? (
                      <select value={form[fd.key] ?? ""} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} className={input}>
                        {fd.options!.map((o) => (
                          <option key={o} value={o}>{o || "—"}</option>
                        ))}
                      </select>
                    ) : fd.kind === "area" ? (
                      <textarea value={form[fd.key] ?? ""} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} rows={2} className={cx(input, "h-auto py-1.5")} />
                    ) : (
                      <input
                        list={fd.key === "priceBasis" ? "vp-price-basis" : undefined}
                        type={fd.kind === "date" ? "date" : "text"}
                        inputMode={fd.kind === "num" ? "decimal" : undefined}
                        value={form[fd.key] ?? ""}
                        onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })}
                        required={fd.key === "property"}
                        className={cx(input, fd.internal && "border-neg-line")}
                      />
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <datalist id="vp-price-basis">
          {VP_PRICE_BASIS.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button type="button" onClick={onClose} className="h-8 rounded-md border border-line px-3 text-[12px] text-ink-2 hover:bg-line-2">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3.5 text-[12px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-60">
            {busy && <Loader2 size={12} className="animate-spin" />} {deal ? "Save changes" : "Add deal"}
          </button>
        </div>
      </form>
    </div>
  );
}
