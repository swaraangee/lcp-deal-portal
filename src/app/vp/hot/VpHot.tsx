"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Flame, Mail, Pencil } from "lucide-react";
import { cx, fmtDate, fmtMoney } from "@/lib/format";
import { PageHeader, toast } from "@/components/ui";
import { askPerUnit, daysQuiet, targetVsAsk, VP_STATUSES, type VpDealDTO } from "@/lib/vp/constants";
import { FitChip, InternalBadge, VpDealEditor, patchVpDeal } from "@/components/vp/VpUi";

type Item = { id: string; dealCode: string; title: string; section: string; owner: string | null };

/** HOT shortlist: live broker conversations, quietest first so nothing goes cold. */
export function VpHot({ initial, openItems }: { initial: VpDealDTO[]; openItems: Item[] }) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [editing, setEditing] = useState<VpDealDTO | null>(null);

  const changeStatus = async (d: VpDealDTO, status: string) => {
    const out = await patchVpDeal(d.id, { status });
    if (!out) return;
    setDeals((xs) => (status === "HOT" ? xs.map((x) => (x.id === d.id ? out : x)) : xs.filter((x) => x.id !== d.id)));
    toast(`${d.dealCode} → ${status}`, { tone: "success" });
    router.refresh();
  };
  const touch = async (d: VpDealDTO) => {
    const out = await patchVpDeal(d.id, { lastContact: new Date().toISOString() });
    if (out) setDeals((xs) => xs.map((x) => (x.id === d.id ? out : x)));
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Hot Deals" subtitle={<span className="num">{deals.length} HOT deals with open broker conversations · quietest first</span>} />
      <div className="flex-1 px-4 py-5 md:px-8 md:py-6">
        {deals.length === 0 && (
          <div className="rounded-xl border border-line bg-surface px-6 py-14 text-center">
            <Flame size={20} className="mx-auto text-neg" />
            <div className="mt-2 font-serif text-[18px] text-ink">No HOT deals right now</div>
            <div className="mt-1 text-[12px] text-muted">Mark a deal HOT from <Link href="/vp/fresh" className="text-accent-deep hover:underline">Fresh Dealflow</Link> or <Link href="/vp/deals" className="text-accent-deep hover:underline">All Deals</Link>.</div>
          </div>
        )}
        <div className="grid gap-3 xl:grid-cols-2">
          {deals.map((d) => {
            const quiet = daysQuiet(d) ?? 0;
            const ppu = askPerUnit(d);
            const tva = targetVsAsk(d);
            const items = openItems.filter((i) => i.dealCode === d.dealCode);
            return (
              <article key={d.id} className="rounded-xl border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="num text-[11px] font-semibold text-neg">{d.dealCode}</span>
                      <FitChip fit={d.mandateFit} />
                    </div>
                    <h2 className="mt-1 truncate font-serif text-[18px] text-ink" title={d.property}>{d.property}</h2>
                    <div className="text-[11.5px] text-muted">{[d.asset, d.submarket, d.region].filter(Boolean).join(" · ")}{d.unitsOrSf != null && ` · ${d.unitsOrSf.toLocaleString()} ${ppu?.unit === "SF" ? "SF" : "units"}`}</div>
                  </div>
                  <div className={cx("num shrink-0 rounded-lg border px-2.5 py-1.5 text-center", quiet >= 14 ? "border-neg-line bg-neg-soft text-neg" : quiet >= 7 ? "border-accent-line bg-accent-soft text-accent-deep" : "border-line text-ink")}>
                    <div className="text-[18px] font-semibold leading-none">{quiet}</div>
                    <div className="mt-0.5 text-[9.5px] uppercase tracking-[0.08em]">days quiet</div>
                  </div>
                </div>
                <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px] sm:grid-cols-4">
                  <div><dt className="text-[10.5px] text-faint">Ask</dt><dd className="font-medium text-ink">{fmtMoney(d.askPrice)}{ppu && <span className="ml-1 font-normal text-muted">({fmtMoney(ppu.value)}/{ppu.unit})</span>}</dd></div>
                  <div><dt className="flex items-center gap-1 text-[10.5px] text-faint">Target <InternalBadge compact /></dt><dd className="font-medium text-neg">{fmtMoney(d.targetPrice)}{tva != null && <span className="ml-1 font-normal text-muted">({(tva * 100).toFixed(0)}%)</span>}</dd></div>
                  <div><dt className="flex items-center gap-1 text-[10.5px] text-faint">Walk-Away <InternalBadge compact /></dt><dd className="font-medium text-neg">{fmtMoney(d.walkAwayPrice)}</dd></div>
                  <div><dt className="text-[10.5px] text-faint">Cap / NOI</dt><dd className="text-ink">{d.capAtAsk != null ? `${d.capAtAsk}%` : "—"} · {fmtMoney(d.noi)}</dd></div>
                </dl>
                <div className="mt-3 rounded-lg bg-alabaster px-3 py-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-x-2 text-ink-2">
                    <span className="font-medium text-ink">{d.brokerFirm ?? "Broker —"}</span>
                    {d.brokerContact && <span>· {d.brokerContact}</span>}
                    {d.brokerEmail && (
                      <a href={`mailto:${d.brokerEmail}?subject=${encodeURIComponent(d.property)}`} className="inline-flex items-center gap-1 text-accent-deep hover:underline">
                        <Mail size={11} /> {d.brokerEmail}
                      </a>
                    )}
                    <span className="ml-auto text-[11px] text-faint">Last contact {d.lastContact ? fmtDate(d.lastContact) : "—"}</span>
                  </div>
                  {d.latestNote && <p className="mt-1.5 text-ink-2"><span className="text-faint">Latest:</span> {d.latestNote}</p>}
                  {d.nextStep && <p className="mt-1 font-medium text-ink"><span className="font-normal text-faint">Next:</span> {d.nextStep}</p>}
                  {items.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-[11.5px] text-muted">
                      {items.map((i) => (
                        <li key={i.id}>☐ {i.title} <span className="text-faint">· {i.section}{i.owner ? ` · ${i.owner}` : ""}</span></li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <button onClick={() => touch(d)} className="rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">Contacted today</button>
                  <select value={d.status} onChange={(e) => changeStatus(d, e.target.value)} aria-label="Status" className="h-[26px] rounded-md border border-line bg-surface px-1.5 text-[11.5px] text-ink-2 outline-none">
                    {VP_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  {d.listingUrl && (
                    <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">
                      Listing <ExternalLink size={11} />
                    </a>
                  )}
                  <button onClick={() => setEditing(d)} className="ml-auto inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">
                    <Pencil size={11} /> Edit
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
      {editing && (
        <VpDealEditor
          deal={editing}
          onClose={() => setEditing(null)}
          onSaved={(d) => {
            setEditing(null);
            setDeals((xs) => (d.status === "HOT" ? xs.map((x) => (x.id === d.id ? d : x)) : xs.filter((x) => x.id !== d.id)));
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
