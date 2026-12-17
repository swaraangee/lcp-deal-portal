"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, X } from "lucide-react";
import { cx } from "@/lib/format";
import { BRONX_APPROVED, BUY_BOX, DEBT, DEBT_SERVICE_PCT, MAX_DRIVE_MIN, MAX_MILES, YIELD_HURDLE_CAP } from "@/lib/vp/scoring";

const GOLDEN = [
  { n: "1", title: "No VP number to a broker", body: "Target, walk-away, strike, cap or return never leaves the building. Internal prices are DIRECTIONAL." },
  { n: "2", title: "Moses signs off first", body: "Every offer, counter, LOI or price conversation waits for Moses's ruling." },
  { n: "3", title: "Location first", body: `NY / NJ / CT only, within ${MAX_MILES} miles (≈ ${MAX_DRIVE_MIN} min) of Great Neck. Wrong location ends the screen.` },
  { n: "4", title: "Verify via DHCR / ACRIS", body: "Rent-stabilization status from DHCR, ownership / deed / basis from ACRIS — never take the pitch's word." },
];

/** "VP Playbook" button + Quick Reference drawer (sidebar footer). */
export function VpPlaybookButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cx("flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-[11.5px] font-medium text-accent-deep transition-colors hover:bg-accent-soft", className)}>
        <BookOpen size={14} strokeWidth={1.75} className="shrink-0" /> <span className="truncate">VP Playbook Quick Ref</span>
      </button>
      {open &&
        createPortal(
        <div className="fixed inset-0 z-[65]" role="dialog" aria-modal="true" aria-label="VP Playbook Quick Reference">
          <div className="fade-in absolute inset-0 bg-scrim" onClick={() => setOpen(false)} />
          <aside className="drawer-in absolute inset-y-0 right-0 flex w-[min(100vw,520px)] flex-col border-l border-line bg-surface shadow-[0_24px_64px_-16px_rgb(0_0_0/0.45)]">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-accent-deep">VP Acquisitions Playbook v2</div>
                <div className="font-serif text-[20px] text-ink">Quick Reference</div>
              </div>
              <button onClick={() => setOpen(false)} className="rounded-md p-2 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="scroll-thin flex-1 space-y-6 overflow-y-auto px-5 py-5 text-[12.5px] leading-relaxed">
              <section>
                <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">The 4 golden rules</h3>
                <ol className="space-y-2">
                  {GOLDEN.map((g) => (
                    <li key={g.n} className="flex gap-3 rounded-lg border border-accent-line bg-accent-soft px-3 py-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent font-serif text-[13px] text-on-accent">{g.n}</span>
                      <div>
                        <div className="font-semibold text-ink">{g.title}</div>
                        <div className="text-ink-2">{g.body}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Buy box</h3>
                <p className="text-ink-2">${(BUY_BOX.min / 1e6).toFixed(1)}M – ${BUY_BOX.max / 1e6}M ask · NY / NJ / CT · ≤ {MAX_MILES} mi / {MAX_DRIVE_MIN} min from Great Neck · Multifamily (≥ 70% free-market), Mixed-Use, Necessity Retail, Industrial (≥ 5,000 SF, ≤ $500/SF).</p>
              </section>
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-neg">Hard kills → Out of Box / Killed / Passed</h3>
                <ul className="list-disc space-y-1 pl-4 text-ink-2">
                  <li>Outside NY / NJ / CT, or &gt; {MAX_MILES} mi straight-line / &gt; {MAX_DRIVE_MIN} min drive</li>
                  <li>Office, medical office, land, development without income, affordable housing, lease listings</li>
                  <li>Multifamily: verified free-market &lt; 70%, J-51 in benefit, NYC under $150K/unit, pitch sells &quot;upside to legal rents&quot;</li>
                  <li>Bronx multifamily / mixed-use outside: {BRONX_APPROVED.join(", ")} — Belmont is a hard kill</li>
                  <li>Industrial under 5,000 SF or over $500/SF</li>
                </ul>
              </section>
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Information hold → Needs Info (never kill on missing data)</h3>
                <ul className="list-disc space-y-1 pl-4 text-ink-2">
                  <li>Pre-1974, 6+ units, no free-market count → &quot;Presumed stabilized — verify DHCR&quot;</li>
                  <li>Missing NOI, address, ask, or free-market %</li>
                  <li>Occupancy not listed is a note only — it never holds a deal back from Strong / Partial Fit</li>
                </ul>
              </section>
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Quick yield check — standard base debt test</h3>
                <p className="text-ink-2">
                  {DEBT.ltv * 100}% LTV · {DEBT.years}-yr amortizing · {(DEBT.rate * 100).toFixed(1)}% · {DEBT.dscr.toFixed(2)}x DSCR → annual debt service ≈ <b className="num text-ink">{DEBT_SERVICE_PCT.toFixed(2)}%</b> of price.
                  A going-in cap of <b className="num text-ink">{YIELD_HURDLE_CAP.toFixed(2)}%+</b> clears the {(DEBT.cocFloor * 100).toFixed(1)}% stabilized cash-on-cash floor; below that the deal is labelled <b className="text-ink">Price Gap / Reprice</b> (with the price at which it would clear).
                </p>
              </section>
            </div>
          </aside>
        </div>,
          // portal out of the sticky sidebar (its stacking context sat under page controls), into the VP theme wrapper
          document.querySelector(".vp-theme") ?? document.body,
        )}
    </>
  );
}
