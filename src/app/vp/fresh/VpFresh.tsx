"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, Eye, ExternalLink, Flame, Loader2, Plus, Sparkles, Zap } from "lucide-react";
import { cx, fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { Chip, PageHeader, Segmented, toast } from "@/components/ui";
import { askPerUnit, FIT_RANK, type VpDealDTO } from "@/lib/vp/constants";
import { FitChip, VpDealEditor, patchVpDeal } from "@/components/vp/VpUi";

type Run = { id: string; timestamp: string; emailsImported: number; sourcesScanned: number; newDealsAdded: number };
type FitView = "all" | "priority" | "strong";
type Batch = { key: string; label: string; meta?: string; ts: number; deals: VpDealDTO[] };
const NO_SOURCE = "Manual / Direct";

const sourceKey = (d: VpDealDTO) => d.sourceName?.trim() || d.brokerFirm?.trim() || NO_SOURCE;

const ACTIONS: { status: string; label: string; icon: typeof Flame; cls: string }[] = [
  { status: "HOT", label: "HOT", icon: Flame, cls: "border-neg-line text-neg hover:bg-neg-soft" },
  { status: "Active", label: "Active", icon: Zap, cls: "border-pos-line text-pos hover:bg-pos-soft" },
  { status: "Watch", label: "Watch", icon: Eye, cls: "border-line text-ink-2 hover:bg-line-2" },
  { status: "Killed / Passed", label: "Kill / Pass", icon: Ban, cls: "border-line text-muted hover:border-neg-line hover:text-neg" },
];

/** Run batches (newest first); deals without a run fall into day buckets by Date In. Strong Fit first inside each. */
function batches(deals: VpDealDTO[], runs: Run[]): Batch[] {
  const runById = new Map(runs.map((r) => [r.id, r]));
  const m = new Map<string, Batch>();
  const now = new Date();
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const d of deals) {
    const run = d.refreshLogId ? runById.get(d.refreshLogId) : undefined;
    let b: Batch;
    if (run) {
      b = m.get(run.id) ?? { key: run.id, label: `Refresh run · ${fmtDateTime(run.timestamp)}`, meta: `${run.emailsImported} emails · ${run.sourcesScanned} sources scanned`, ts: new Date(run.timestamp).getTime(), deals: [] };
      m.set(run.id, b);
    } else {
      const t = new Date(d.dateIn).getTime();
      const [key, label, ts] = t >= sod ? ["today", "Added Today", sod] : t >= sod - 86_400_000 ? ["yesterday", "Added Yesterday", sod - 86_400_000] : t >= sod - 6 * 86_400_000 ? ["week", "Earlier This Week", sod - 6 * 86_400_000] : ["older", "Older Backlog", 0];
      b = m.get(key) ?? { key, label, ts, deals: [] };
      m.set(key, b);
    }
    b.deals.push(d);
  }
  const out = [...m.values()].sort((a, b) => b.ts - a.ts);
  for (const g of out) g.deals.sort((a, b) => (FIT_RANK[a.mandateFit] ?? 4) - (FIT_RANK[b.mandateFit] ?? 4) || b.dateIn.localeCompare(a.dateIn));
  return out;
}

export function VpFresh({ initial, runs, sourceUrls }: { initial: VpDealDTO[]; runs: Run[]; sourceUrls: Record<string, string | null> }) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [fit, setFit] = useState<FitView>("all");
  const [source, setSource] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const boxes = useMemo(() => {
    const m = new Map<string, { key: string; total: number; strong: number; partial: number; url: string | null }>();
    for (const d of deals) {
      const k = sourceKey(d);
      const b = m.get(k) ?? { key: k, total: 0, strong: 0, partial: 0, url: sourceUrls[k.toLowerCase()] ?? null };
      b.total++;
      if (d.mandateFit === "Strong Fit") b.strong++;
      if (d.mandateFit === "Partial Fit") b.partial++;
      m.set(k, b);
    }
    return [...m.values()].sort((a, b) => b.strong - a.strong || b.total - a.total || a.key.localeCompare(b.key));
  }, [deals, sourceUrls]);
  const activeSource = source && boxes.some((b) => b.key === source) ? source : null;
  const bySource = useMemo(() => (activeSource ? deals.filter((d) => sourceKey(d) === activeSource) : deals), [deals, activeSource]);
  const counts = { all: bySource.length, priority: bySource.filter((d) => d.mandateFit === "Strong Fit" || d.mandateFit === "Partial Fit").length, strong: bySource.filter((d) => d.mandateFit === "Strong Fit").length };
  const visible = bySource.filter((d) => (fit === "strong" ? d.mandateFit === "Strong Fit" : fit === "priority" ? d.mandateFit === "Strong Fit" || d.mandateFit === "Partial Fit" : true));
  const groups = useMemo(() => batches(visible, runs), [visible, runs]);

  const triage = async (d: VpDealDTO, status: string) => {
    setBusy(d.id);
    const out = await patchVpDeal(d.id, { status });
    setBusy(null);
    if (!out) return;
    setDeals((xs) => xs.filter((x) => x.id !== d.id));
    toast(`${d.dealCode} → ${status}`, { tone: "success", ms: 2400 });
    router.refresh(); // sidebar badges
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Fresh Dealflow"
        subtitle={
          <span className="num">
            Brand-new Screening listings by refresh run, Strong Fit on top · {deals.length} unreviewed
            <br />
            Triaged deals move to <Link href="/vp/deals" className="text-accent-deep hover:underline">All Deals</Link>.
          </span>
        }
        right={
          <button onClick={() => setAdding(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-deep">
            <Plus size={13} /> Add Deal
          </button>
        }
      />
      <div className="flex-1 space-y-6 px-4 py-5 md:px-8 md:py-6">
        {boxes.length > 0 && (
          <section aria-label="New deals by source">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">New Deals by Source</h2>
              <button onClick={() => setSource(null)} className={cx("rounded-full border px-2.5 py-0.5 text-[11.5px] transition-colors", !activeSource ? "border-accent bg-accent-soft font-medium text-accent-deep" : "border-line text-ink-2 hover:bg-line-2")}>
                All Sources <span className="num text-faint">{deals.length}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {boxes.map((b) => {
                const on = activeSource === b.key;
                return (
                  <div
                    key={b.key}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    onClick={() => setSource(on ? null : b.key)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSource(on ? null : b.key))}
                    className={cx("cursor-pointer rounded-xl border bg-surface px-3.5 py-3 text-left transition-colors", on ? "border-accent bg-accent-soft shadow-[0_0_0_1px_var(--color-accent)]" : "border-line hover:border-line-strong hover:bg-alabaster")}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className={cx("line-clamp-2 text-[12.5px] font-medium leading-snug", on ? "text-accent-deep" : "text-ink")}>{b.key}</div>
                      {b.url && (
                        <a href={b.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={`Open ${b.key} listings`} className="shrink-0 rounded p-0.5 text-faint hover:bg-line-2 hover:text-accent-deep">
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <div className="num mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
                      <span className="font-semibold text-ink">{b.total} new</span>
                      {b.strong > 0 && <Chip tone="pos">{b.strong} Strong</Chip>}
                      {b.partial > 0 && <Chip tone="gold">{b.partial} Partial</Chip>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {bySource.length > 0 && (
          <Segmented<FitView>
            value={fit}
            onChange={setFit}
            options={[
              ["all", <>All Fits <span className="num text-faint">({counts.all})</span></>],
              ["priority", <>Strong + Partial <span className="num text-faint">({counts.priority})</span></>],
              ["strong", <>Strong Only <span className="num text-faint">({counts.strong})</span></>],
            ]}
          />
        )}
        {groups.length === 0 && (
          <div className="rounded-xl border border-line bg-surface px-6 py-14 text-center">
            <Sparkles size={20} className="mx-auto text-accent-deep" />
            <div className="mt-2 font-serif text-[18px] text-ink">All caught up</div>
            <div className="mt-1 text-[12px] text-muted">No Screening deals{fit !== "all" && counts.all ? ` match this fit filter (${counts.all} with All Fits)` : ""}. New listings land here as they come in.</div>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.key}>
            <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-[13px] font-semibold text-ink">
              {g.label}
              <span className="num text-[11.5px] font-normal text-faint">
                {g.deals.length} deals · {g.deals.filter((d) => d.mandateFit === "Strong Fit").length} Strong Fit{g.meta ? ` · ${g.meta}` : ""}
              </span>
            </h2>
            <div className="divide-y divide-line-2 overflow-hidden rounded-xl border border-line bg-surface">
              {g.deals.map((d) => {
                const ppu = askPerUnit(d);
                return (
                  <article key={d.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <FitChip fit={d.mandateFit} />
                        <span className="num text-[11px] font-medium text-faint">{d.dealCode}</span>
                        <Link href={`/vp/deals?q=${encodeURIComponent(d.dealCode)}`} className="truncate text-[13.5px] font-medium text-ink hover:text-accent-deep">{d.property}</Link>
                      </div>
                      <div className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted">
                        <span>{[d.asset, d.submarket ? `${d.submarket}, ${d.region}` : d.region].join(" · ")}</span>
                        {d.unitsOrSf != null && <span>{d.unitsOrSf.toLocaleString()} {d.asset === "Retail" || d.asset === "Industrial" ? "SF" : "units"}</span>}
                        {d.askPrice != null && <span>Ask {fmtMoney(d.askPrice)}</span>}
                        {ppu && <span>{fmtMoney(ppu.value)}/{ppu.unit}</span>}
                        {d.capAtAsk != null && <span>{d.capAtAsk}% cap</span>}
                        {d.gateReason && <span className="text-warn">{d.gateReason}</span>}
                        <span className="text-faint">{sourceKey(d)} · {fmtDate(d.dateIn)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {d.listingUrl && (
                        <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">
                          Listing <ExternalLink size={11} />
                        </a>
                      )}
                      {ACTIONS.map((a) => (
                        <button key={a.status} onClick={() => triage(d, a.status)} disabled={busy === d.id} className={cx("inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-60", a.cls)}>
                          {busy === d.id ? <Loader2 size={11} className="animate-spin" /> : <a.icon size={11} />} {a.label}
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {adding && (
        <VpDealEditor
          deal={null}
          onClose={() => setAdding(false)}
          onSaved={(d) => {
            setAdding(false);
            if (d.status === "Screening") setDeals((xs) => [d, ...xs]);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
