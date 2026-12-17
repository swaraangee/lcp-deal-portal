"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ExternalLink, FileUp, Loader2, Pencil, Plus, Search, Wand2 } from "lucide-react";
import { cx, fmtDate, fmtMoney } from "@/lib/format";
import { Button, MultiSelect, PageHeader, Segmented, toast } from "@/components/ui";
import { askPerUnit, daysQuiet, dealDate, INTERNAL_WARNING, targetVsAsk, VP_ASSETS, VP_FITS, VP_REGIONS, VP_STATUSES, type VpDealDTO } from "@/lib/vp/constants";
import { quickYield } from "@/lib/vp/scoring";
import { FitChip, InternalBadge, VpDealEditor, patchVpDeal } from "@/components/vp/VpUi";

type LiveView = "live" | "archive" | "all";
type SortKey = "dateIn" | "quiet" | "ask" | "tva" | "code";
type Filters = { q: string; status: string[]; region: string[]; fit: string[] };
const srcOf = (d: VpDealDTO) => d.sourceName ?? d.brokerFirm ?? "Manual / Direct";

const opts = (xs: readonly string[], deals: VpDealDTO[], key: keyof VpDealDTO) => xs.map((x) => ({ value: x, label: x, count: deals.filter((d) => d[key] === x).length }));

export function VpDealsTable({ initial, initialFilters }: { initial: VpDealDTO[]; initialFilters: Filters }) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [q, setQ] = useState(initialFilters.q);
  const [status, setStatus] = useState<string[]>(initialFilters.status);
  const [region, setRegion] = useState<string[]>(initialFilters.region);
  const [fit, setFit] = useState<string[]>(initialFilters.fit);
  const [asset, setAsset] = useState<string[]>([]);
  const [src, setSrc] = useState<string[]>([]);
  const [rescoring, setRescoring] = useState(false);
  // a status filter that is itself an archive status should not be hidden by the Live view
  const [live, setLive] = useState<LiveView>(initialFilters.status.length || initialFilters.q ? "all" : "live");
  const [sort, setSort] = useState<SortKey>("dateIn");
  const [editing, setEditing] = useState<VpDealDTO | "new" | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = deals.filter(
      (d) =>
        (live === "all" || (live === "live" ? d.liveOrArchive === "Live" : d.liveOrArchive === "Archive")) &&
        (!status.length || status.includes(d.status)) &&
        (!region.length || region.includes(d.region)) &&
        (!fit.length || fit.includes(d.mandateFit)) &&
        (!asset.length || asset.includes(d.asset)) &&
        (!src.length || src.includes(srcOf(d))) &&
        (!needle || [d.dealCode, d.property, d.submarket, d.brokerFirm, d.brokerContact, d.latestNote, d.nextStep, d.bbl, d.sourceName, d.gateReason].some((v) => v?.toLowerCase().includes(needle))),
    );
    const key = (d: VpDealDTO): number => (sort === "quiet" ? -(daysQuiet(d) ?? -1) : sort === "ask" ? -(d.askPrice ?? -1) : sort === "tva" ? targetVsAsk(d) ?? 9 : sort === "code" ? -Number(d.dealCode.replace(/\D/g, "")) : -new Date(dealDate(d)).getTime());
    return rows.sort((a, b) => key(a) - key(b));
  }, [deals, q, status, region, fit, asset, src, live, sort]);
  const sourceOpts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of deals) m.set(srcOf(d), (m.get(srcOf(d)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }));
  }, [deals]);

  const rescore = async () => {
    setRescoring(true);
    const res = await fetch("/api/vp/rescore", { method: "POST" }).catch(() => null);
    const out = await res?.json().catch(() => null);
    setRescoring(false);
    if (!res?.ok || !out) return toast("Re-score failed", { tone: "error" });
    toast(`Re-scored ${out.scored} deals: ${Object.entries(out.byFit as Record<string, number>).map(([k, v]) => `${v} ${k}`).join(" · ")}`, { tone: "success", ms: 5000 });
    window.location.reload();
  };

  const replace = (d: VpDealDTO) => setDeals((xs) => xs.map((x) => (x.id === d.id ? d : x)));

  const setDealStatus = async (d: VpDealDTO, s: string) => {
    const out = await patchVpDeal(d.id, { status: s });
    if (out) {
      replace(out);
      toast(`${d.dealCode} → ${s}`, { tone: "success", ms: 2000 });
      router.refresh();
    }
  };
  const saveNote = async (d: VpDealDTO) => {
    setNoteFor(null);
    if (noteDraft.trim() === (d.latestNote ?? "")) return;
    const out = await patchVpDeal(d.id, { latestNote: noteDraft });
    if (out) replace(out);
  };

  const th = "whitespace-nowrap px-3 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted";
  const td = "px-3 py-2 align-top";
  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Deal Pipeline"
        subtitle={<span className="num">Master VP list · {visible.length} shown · {deals.length} on the book · Target / Walk-Away are internal only</span>}
        right={
          <>
            <Link href="/vp/import" className="press inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:border-line-strong hover:bg-alabaster">
              <FileUp size={13} /> Import Master
            </Link>
            <Button onClick={rescore} disabled={rescoring} title="Re-apply the VP playbook to every deal's Mandate Fit + Gate Reason (status and notes untouched)">
              {rescoring ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} Re-score Fits
            </Button>
            <Button variant="primary" onClick={() => setEditing("new")}><Plus size={13} /> Add Deal</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 md:px-8">
        <label className="flex h-8 w-[260px] max-w-full items-center gap-2 rounded-md border border-line bg-surface px-2.5 focus-within:border-accent">
          <Search size={13} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code, property, broker, note, BBL…" className="w-full bg-transparent text-[12px] outline-none placeholder:text-faint" />
        </label>
        <Segmented<LiveView> value={live} onChange={setLive} options={[["live", "Live"], ["archive", "Archive"], ["all", "All"]]} />
        <MultiSelect label="Status" options={opts(VP_STATUSES, deals, "status")} value={status} onChange={setStatus} searchable={false} width={220} />
        <MultiSelect label="Region" options={opts(VP_REGIONS, deals, "region")} value={region} onChange={setRegion} width={260} />
        <MultiSelect label="Asset" options={opts(VP_ASSETS, deals, "asset")} value={asset} onChange={setAsset} searchable={false} width={200} />
        <MultiSelect label="Source" options={sourceOpts} value={src} onChange={setSrc} width={280} />
        <MultiSelect label="Fit" options={opts(VP_FITS, deals, "mandateFit")} value={fit} onChange={setFit} searchable={false} width={200} />
        <label className="ml-auto flex items-center gap-1.5 text-[12px] text-muted">
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-8 rounded-md border border-line bg-surface px-2 text-[12px] text-ink outline-none">
            <option value="dateIn">Newest in</option>
            <option value="quiet">Days quiet</option>
            <option value="ask">Ask price</option>
            <option value="tva">Target vs ask</option>
            <option value="code">Deal code</option>
          </select>
        </label>
      </div>
      <div className="flex-1 px-4 py-5 md:px-8">
        <div className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[1640px] border-collapse text-[12px]">
            <thead className="border-b border-line bg-alabaster">
              <tr>
                <th className={th}>Code</th>
                <th className={th}>Property</th>
                <th className={th}>Status</th>
                <th className={th}>Fit</th>
                <th className={cx(th, "text-right")}>Units / SF</th>
                <th className={cx(th, "text-right")}>Ask</th>
                <th className={cx(th, "text-right")}>Ask $/Unit or $/SF</th>
                <th className={cx(th, "text-right")} title={INTERNAL_WARNING}>Target <InternalBadge compact /></th>
                <th className={cx(th, "text-right")} title={INTERNAL_WARNING}>Walk-Away <InternalBadge compact /></th>
                <th className={cx(th, "text-right")}>Target vs Ask</th>
                <th className={cx(th, "text-right")}>Cap</th>
                <th className={th} title="Standard base debt test: 65% LTV · 30-yr · 6.0% · 1.25x DSCR — clears at ≈7.1% going-in cap">Yield Check</th>
                <th className={th}>Broker</th>
                <th className={cx(th, "text-right")}>Days Quiet</th>
                <th className={th}>Latest Note</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-2">
              {visible.length === 0 && (
                <tr>
                  <td colSpan={16} className="px-4 py-12 text-center text-[12.5px] text-muted">No deals match these filters.</td>
                </tr>
              )}
              {visible.map((d) => {
                const ppu = askPerUnit(d);
                const tva = targetVsAsk(d);
                const quiet = daysQuiet(d);
                const y = quickYield(d);
                return (
                  <tr key={d.id} className={cx("hover:bg-alabaster", d.liveOrArchive === "Archive" && "text-muted")}>
                    <td className={cx(td, "num whitespace-nowrap font-medium text-ink")}>{d.dealCode}</td>
                    <td className={cx(td, "max-w-[260px]")}>
                      <div className="flex items-center gap-1">
                        <span className="truncate font-medium text-ink" title={d.property}>{d.property}</span>
                        {d.listingUrl && (
                          <a href={d.listingUrl} target="_blank" rel="noreferrer" className="shrink-0 text-faint hover:text-accent-deep" aria-label="Open listing">
                            <ExternalLink size={11} />
                          </a>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-muted">{[d.asset, d.submarket, d.region].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className={td}>
                      <select
                        value={d.status}
                        onChange={(e) => setDealStatus(d, e.target.value)}
                        aria-label={`Status of ${d.dealCode}`}
                        className={cx("h-7 rounded border bg-surface px-1.5 text-[11.5px] font-medium outline-none focus:border-accent", d.status === "HOT" ? "border-neg-line text-neg" : d.status === "Active" ? "border-pos-line text-pos" : "border-line text-ink-2")}
                      >
                        {VP_STATUSES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td className={cx(td, "max-w-[200px]")}>
                      <FitChip fit={d.mandateFit} />
                      {d.gateReason && <div className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-faint" title={d.gateReason}>{d.gateReason}</div>}
                    </td>
                    <td className={cx(td, "num text-right")}>{d.unitsOrSf != null ? d.unitsOrSf.toLocaleString() : "—"}</td>
                    <td className={cx(td, "num text-right font-medium text-ink")}>{fmtMoney(d.askPrice)}</td>
                    <td className={cx(td, "num text-right")}>{ppu ? `${fmtMoney(ppu.value)}/${ppu.unit}` : "—"}</td>
                    <td className={cx(td, "num text-right text-neg")} title={INTERNAL_WARNING}>{fmtMoney(d.targetPrice)}</td>
                    <td className={cx(td, "num text-right text-neg")} title={INTERNAL_WARNING}>{fmtMoney(d.walkAwayPrice)}</td>
                    <td className={cx(td, "num text-right")} title={d.priceBasis ?? undefined}>
                      {tva != null ? <span className={tva <= 0.85 ? "text-warn" : "text-ink"}>{(tva * 100).toFixed(0)}%</span> : "—"}
                      {d.priceBasis && <div className="max-w-[120px] truncate text-[10px] text-faint">{d.priceBasis}</div>}
                    </td>
                    <td className={cx(td, "num text-right")}>{d.capAtAsk != null ? `${d.capAtAsk.toFixed(2)}%` : "—"}</td>
                    <td className={cx(td, "whitespace-nowrap")} title={y ? `DSCR ${y.dscr.toFixed(2)}x · cash-on-cash ${y.cashOnCashPct.toFixed(1)}%${y.repricePrice ? ` · clears at ${fmtMoney(y.repricePrice)}` : ""}` : "Needs NOI or cap"}>
                      {y ? <span className={cx("text-[11.5px] font-medium", y.clears ? "text-pos" : "text-warn")}>{y.label}</span> : <span className="text-faint">—</span>}
                      {y && !y.clears && y.repricePrice && <div className="num text-[10.5px] text-faint">at {fmtMoney(y.repricePrice)}</div>}
                    </td>
                    <td className={cx(td, "max-w-[170px]")}>
                      <div className="truncate">{d.brokerFirm ?? "—"}</div>
                      {d.brokerContact && <div className="truncate text-[11px] text-muted">{d.brokerContact}</div>}
                    </td>
                    <td className={cx(td, "num text-right")} title={d.lastContact ? `Last contact ${fmtDate(d.lastContact)}` : d.dateIn ? `In since ${fmtDate(d.dateIn)}` : "No contact or Date In on record"}>
                      {quiet == null ? <span className="text-faint">—</span> : <span className={cx(quiet >= 14 ? "font-semibold text-neg" : quiet >= 7 ? "text-warn" : "text-ink")}>{quiet}d</span>}
                    </td>
                    <td className={cx(td, "w-[280px] min-w-[220px]")}>
                      {noteFor === d.id ? (
                        <textarea
                          autoFocus
                          rows={3}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          onBlur={() => saveNote(d)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), saveNote(d));
                            if (e.key === "Escape") setNoteFor(null);
                          }}
                          className="w-full resize-none rounded border border-accent bg-surface px-1.5 py-1 text-[12px] outline-none"
                        />
                      ) : (
                        <button type="button" onClick={() => (setNoteFor(d.id), setNoteDraft(d.latestNote ?? ""))} title="Click to edit the latest note" className="line-clamp-2 w-full rounded px-1 py-0.5 text-left text-[12px] hover:bg-line-2">
                          {d.latestNote || <span className="text-faint">Add note…</span>}
                        </button>
                      )}
                    </td>
                    <td className={td}>
                      <button onClick={() => setEditing(d)} className="rounded p-1 text-faint hover:bg-line-2 hover:text-ink" aria-label={`Edit ${d.dealCode}`}>
                        <Pencil size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {editing && (
        <VpDealEditor
          deal={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(d, created) => {
            setEditing(null);
            setDeals((xs) => (created ? [d, ...xs] : xs.map((x) => (x.id === d.id ? d : x))));
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
