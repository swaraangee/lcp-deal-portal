"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, Check, ChevronDown, ExternalLink, Flame, Loader2, Mail, Plus, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import { cx, fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, Chip, PageHeader, Segmented, toast } from "@/components/ui";
import { askPerUnit, dealDate, FIT_RANK, type VpDealDTO } from "@/lib/vp/constants";
import { quickYield } from "@/lib/vp/scoring";
import { FitChip, VpDealEditor, patchVpDeal } from "@/components/vp/VpUi";

type Run = { id: string; timestamp: string; sourcesScanned: number; newDealsAdded: number; autoKilled: number };
type FitView = "all" | "priority" | "strong";
type Window = "run" | "48h" | "7d" | "all";
type Batch = { key: string; label: string; meta?: string; ts: number; deals: VpDealDTO[] };
const NO_SOURCE = "Manual / Direct";
const EMAIL_SRC = "VP Email Dealflow";
const PASS_NOTE = "Passed — Fresh Dealflow triage";
const H48 = 48 * 3_600_000;

const sourceKey = (d: VpDealDTO) => d.sourceName?.trim() || d.brokerFirm?.trim() || NO_SOURCE;
const t = (d: VpDealDTO) => new Date(dealDate(d)).getTime();

/** Run batches (newest first); deals without a run fall into day buckets. Strong Fit first inside each. */
function batches(deals: VpDealDTO[], runs: Run[]): Batch[] {
  const runById = new Map(runs.map((r) => [r.id, r]));
  const m = new Map<string, Batch>();
  const now = new Date();
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const d of deals) {
    const run = d.refreshLogId ? runById.get(d.refreshLogId) : undefined;
    let b: Batch;
    if (run) {
      const at = new Date(run.timestamp);
      b = m.get(run.id) ?? { key: run.id, label: `${at.getTime() >= sod ? "Today's" : fmtDate(at)} ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} Refresh`, meta: `${run.sourcesScanned} sources scanned · ${run.autoKilled} auto-killed`, ts: at.getTime(), deals: [] };
      m.set(run.id, b);
    } else {
      const x = t(d);
      const [key, label, ts] = x >= sod ? ["today", "Today", sod] : x >= sod - 86_400_000 ? ["yesterday", "Yesterday", sod - 86_400_000] : x >= sod - 6 * 86_400_000 ? ["week", "Last 7 Days", sod - 6 * 86_400_000] : ["older", "Older Backlog", 0];
      b = m.get(key) ?? { key, label, ts, deals: [] };
      m.set(key, b);
    }
    b.deals.push(d);
  }
  const out = [...m.values()].sort((a, b) => b.ts - a.ts);
  for (const g of out) g.deals.sort((a, b) => (FIT_RANK[a.mandateFit] ?? 4) - (FIT_RANK[b.mandateFit] ?? 4) || t(b) - t(a));
  return out;
}

export function VpFresh({ initial, autoKilled: initialKilled, runs, sourceUrls, emailWaiting, lastRun }: { initial: VpDealDTO[]; autoKilled: VpDealDTO[]; runs: Run[]; sourceUrls: Record<string, string | null>; emailWaiting: number; lastRun: { at: string; status: string } | null }) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [killed, setKilled] = useState(initialKilled);
  const [showKilled, setShowKilled] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [fit, setFit] = useState<FitView>("all");
  const [win, setWin] = useState<Window>("all");
  const [source, setSource] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [running, setRunning] = useState(false);

  const inWindow = useMemo(() => {
    const now = new Date();
    const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const lo = win === "run" ? sod : win === "48h" ? now.getTime() - H48 : win === "7d" ? sod - 6 * 86_400_000 : -Infinity;
    return deals.filter((d) => t(d) >= lo);
  }, [deals, win]);
  const boxes = useMemo(() => {
    const m = new Map<string, { key: string; total: number; strong: number; partial: number; url: string | null }>();
    for (const d of inWindow) {
      const k = sourceKey(d);
      const b = m.get(k) ?? { key: k, total: 0, strong: 0, partial: 0, url: k === EMAIL_SRC ? "/vp/email" : sourceUrls[k.toLowerCase()] ?? null };
      b.total++;
      if (d.mandateFit === "Strong Fit") b.strong++;
      if (d.mandateFit === "Partial Fit") b.partial++;
      m.set(k, b);
    }
    return [...m.values()].sort((a, b) => b.strong - a.strong || b.total - a.total || a.key.localeCompare(b.key));
  }, [inWindow, sourceUrls]);
  const activeSource = source && boxes.some((b) => b.key === source) ? source : null;
  const bySource = useMemo(() => (activeSource ? inWindow.filter((d) => sourceKey(d) === activeSource) : inWindow), [inWindow, activeSource]);
  const isGood = (d: VpDealDTO) => d.mandateFit === "Strong Fit" || d.mandateFit === "Partial Fit";
  const counts = { all: bySource.length, priority: bySource.filter(isGood).length, strong: bySource.filter((d) => d.mandateFit === "Strong Fit").length };
  const visible = bySource.filter((d) => (fit === "strong" ? d.mandateFit === "Strong Fit" : fit === "priority" ? isGood(d) : true));
  const groups = useMemo(() => batches(visible, runs), [visible, runs]);

  const triage = async (d: VpDealDTO, status: "Reviewed" | "HOT" | "Killed / Passed") => {
    setBusy(d.id);
    const out = await patchVpDeal(d.id, status === "Killed / Passed" ? { status, whyKilledOrIssue: d.whyKilledOrIssue ?? PASS_NOTE } : { status });
    setBusy(null);
    if (!out) return;
    setDeals((xs) => xs.filter((x) => x.id !== d.id));
    toast(status === "Killed / Passed" ? `Passed: ${d.dealCode} — archived in Deal Pipeline` : status === "HOT" ? `${d.dealCode} is HOT — on the Hot Deals board` : `Reviewed: ${d.dealCode} — now in the Deal Pipeline`, { tone: "success", ms: 2600 });
    router.refresh(); // sidebar badges
  };
  const reopen = async (d: VpDealDTO) => {
    const out = await patchVpDeal(d.id, { status: "New", whyKilledOrIssue: null });
    if (!out) return;
    setKilled((xs) => xs.filter((x) => x.id !== d.id));
    setDeals((xs) => [out, ...xs]);
    router.refresh();
  };
  const runNow = async () => {
    setRunning(true);
    toast("VP refresh started — inbox + broker sites (can take a few minutes)…", { ms: 4000 });
    const res = await fetch("/api/vp/refresh", { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setRunning(false);
    if (!res?.ok || !body) return toast("VP refresh failed to start", { tone: "error" });
    if (body.skipped) return toast(body.skipped, { tone: "error" });
    toast(`VP refresh done · ${body.web?.newDeals ?? 0} new listings (${body.web?.autoKilled ?? 0} auto-killed) · ${body.email?.deals ?? 0} deal emails`, { tone: "success", ms: 5000 });
    router.refresh();
    setTimeout(() => window.location.reload(), 600);
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Fresh Dealflow"
        subtitle={
          <span className="num">
            Unreviewed VP listings by source and refresh run, Strong Fit on top · {inWindow.length} in view · {deals.length} unreviewed in total
            {lastRun && <> · last refresh {fmtDateTime(lastRun.at)} ({lastRun.status})</>}
            <br />
            Reviewed and passed deals stay in <Link href="/vp/deals" className="text-accent-deep hover:underline">Deal Pipeline</Link>, the master list. Auto-refresh daily at 8:00 AM EST.
          </span>
        }
        right={
          <>
            <Segmented<Window> value={win} onChange={setWin} options={[["run", "Today"], ["48h", "Last 48h"], ["7d", "Last 7 Days"], ["all", "All Backlog"]]} />
            <Button onClick={() => setAdding(true)}><Plus size={13} /> Add Deal</Button>
            <Button variant="primary" onClick={runNow} disabled={running}>{running ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Run VP Refresh</Button>
          </>
        }
      />
      <div className="flex-1 space-y-6 px-4 py-5 md:px-8 md:py-6">
        <section aria-label="New deals by source">
          <div className="mb-2 flex items-center gap-2">
            <h2 className="text-[13px] font-semibold text-ink">New Deals by Source</h2>
            <button onClick={() => setSource(null)} className={cx("rounded-full border px-2.5 py-0.5 text-[11.5px] transition-colors", !activeSource ? "border-accent bg-accent-soft font-medium text-accent-deep" : "border-line text-ink-2 hover:bg-line-2")}>
              All New Sources <span className="num text-faint">{inWindow.length}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            <button onClick={() => router.push("/vp/email")} title="Open new deal emails in VP Email Dealflow" className="rounded-xl border border-accent-line bg-surface px-3.5 py-3 text-left transition-colors hover:border-accent hover:bg-accent-soft">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium leading-snug text-ink"><Mail size={13} className="text-accent-deep" /> Email Dealflow</div>
                <span className="text-[12px] text-faint">→</span>
              </div>
              <div className="num mt-2 flex items-center gap-1.5 text-[12px]">
                <span className="font-semibold text-ink">{emailWaiting.toLocaleString()} waiting</span>
                <Chip tone="gold">Not Out of Box</Chip>
              </div>
            </button>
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
                      <a href={b.url} target={b.url.startsWith("/") ? undefined : "_blank"} rel="noreferrer" onClick={(e) => e.stopPropagation()} title={`Open ${b.key} listings`} className="shrink-0 rounded p-0.5 text-faint hover:bg-line-2 hover:text-accent-deep">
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
            <div className="mt-1 text-[12px] text-muted">No unreviewed deals {win === "run" ? "from today" : win === "48h" ? "from the last 48 hours" : win === "7d" ? "from the last 7 days" : "left"}{fit !== "all" && counts.all ? ` match this fit filter (${counts.all} with All Fits)` : ""}. The next auto-refresh runs daily at 8:00 AM EST.</div>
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
                const y = quickYield(d);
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
                        {d.unitsOrSf != null && <span>{d.unitsOrSf.toLocaleString()} {ppu?.unit === "SF" ? "SF" : "units"}</span>}
                        {d.askPrice != null && <span>Ask {fmtMoney(d.askPrice)}</span>}
                        {ppu && <span>{fmtMoney(ppu.value)}/{ppu.unit}</span>}
                        {y && <span className={y.clears ? "text-pos" : "text-warn"}>{y.capPct.toFixed(2)}% cap · {y.label}</span>}
                        <span className="text-faint">{sourceKey(d)} · {fmtDate(dealDate(d))}</span>
                      </div>
                      {d.gateReason && <div className="mt-0.5 line-clamp-1 text-[11px] text-faint" title={d.gateReason}>{d.gateReason}</div>}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {d.listingUrl && (
                        <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">
                          Open Exact Listing <ExternalLink size={11} />
                        </a>
                      )}
                      <button onClick={() => triage(d, "HOT")} disabled={busy === d.id} className="inline-flex items-center gap-1 rounded-md border border-neg-line px-2 py-1 text-[11.5px] font-medium text-neg hover:bg-neg-soft disabled:opacity-60">
                        <Flame size={11} /> HOT
                      </button>
                      <button onClick={() => triage(d, "Killed / Passed")} disabled={busy === d.id} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-muted hover:border-neg-line hover:text-neg disabled:opacity-60">
                        <Archive size={11} /> Pass / Archive
                      </button>
                      <button onClick={() => triage(d, "Reviewed")} disabled={busy === d.id} className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11.5px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-60">
                        {busy === d.id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Mark Reviewed
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
        {killed.length > 0 && (
          <section className="rounded-xl border border-dashed border-line-strong bg-surface">
            <button onClick={() => setShowKilled((v) => !v)} className="flex w-full items-center gap-2 px-4 py-3 text-left text-[12.5px] text-ink-2">
              <ChevronDown size={14} className={cx("transition-transform", !showKilled && "-rotate-90")} />
              <span className="font-medium text-ink">Auto-killed by the playbook</span>
              <span className="num text-faint">{killed.length} in the last 7 days — archived as Killed / Passed; reopen any the rules got wrong</span>
            </button>
            {showKilled && (
              <div className="divide-y divide-line-2 border-t border-line">
                {killed.map((d) => (
                  <div key={d.id} className="flex flex-col gap-1 px-4 py-2.5 md:flex-row md:items-center md:gap-3">
                    <span className="num text-[11px] text-faint">{d.dealCode}</span>
                    <span className="truncate text-[12.5px] font-medium text-ink">{d.property}</span>
                    <span className="flex-1 truncate text-[11.5px] text-neg" title={d.whyKilledOrIssue ?? undefined}>{d.whyKilledOrIssue?.replace(/^Auto-kill \(playbook\):\s*/, "")}</span>
                    {d.listingUrl && (
                      <a href={d.listingUrl} target="_blank" rel="noreferrer" className="text-faint hover:text-accent-deep" aria-label="Open listing"><ExternalLink size={12} /></a>
                    )}
                    <button onClick={() => reopen(d)} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2"><RotateCcw size={11} /> Reopen</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      {adding && (
        <VpDealEditor
          deal={null}
          onClose={() => setAdding(false)}
          onSaved={(d) => {
            setAdding(false);
            if (d.status === "New" || d.status === "Screening") setDeals((xs) => [d, ...xs]);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
