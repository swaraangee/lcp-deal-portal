"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Archive, Check, ExternalLink, Loader2, Mail, Sparkles } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { cx, fmtDateTime, fmtMoney } from "@/lib/format";
import { Chip, PageHeader, Segmented, toast } from "@/components/ui";
import { FRESH_BADGE_EVENT } from "@/components/Sidebar";

const FIT_RANK: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Out of Box": 2 };
const PASS_NOTE = "Passed — Fresh Dealflow triage";
const H48 = 48 * 3_600_000;

type Batch = { key: string; label: string; deals: DealDTO[] };
type Window = "run" | "48h" | "all";
type SourceInfo = Record<string, { name: string; url: string | null }>;
const EMAIL = "Email Dealflow";

/** One box per source: website sources by their directory entry, email-promoted deals under "Email Dealflow". */
function sourceOf(d: DealDTO, sources: SourceInfo): { key: string; name: string; url: string | null } {
  if (d.origin === "email" || /^email dealflow/i.test(d.sourcePlatform ?? "")) return { key: EMAIL, name: EMAIL, url: "/email" };
  const s = d.sourceId ? sources[d.sourceId] : undefined;
  if (s) return { key: d.sourceId!, name: s.name, url: s.url };
  const name = d.sourcePlatform ?? d.brokerFirm ?? (d.origin === "manual" || d.origin === "import" ? "Off-market / Manual" : "Other");
  return { key: `p:${name}`, name, url: null };
}

function batches(deals: DealDTO[], lastAutoRun: { startedAt: string } | null): Batch[] {
  const now = new Date();
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const auto = lastAutoRun ? new Date(lastAutoRun.startedAt) : null;
  const todayLabel = auto && auto.getTime() >= sod ? `Today's ${auto.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} Refresh` : "Today";
  const groups: Batch[] = [
    { key: "today", label: todayLabel, deals: [] },
    { key: "yesterday", label: "Yesterday", deals: [] },
    { key: "week", label: "Last 7 Days", deals: [] },
    { key: "older", label: "Older Backlog", deals: [] },
  ];
  for (const d of deals) {
    const t = new Date(d.dateAdded).getTime();
    groups[t >= sod ? 0 : t >= sod - 86_400_000 ? 1 : t >= sod - 6 * 86_400_000 ? 2 : 3].deals.push(d);
  }
  for (const g of groups) g.deals.sort((a, b) => (FIT_RANK[a.fitBadge] ?? 3) - (FIT_RANK[b.fitBadge] ?? 3) || b.dateAdded.localeCompare(a.dateAdded));
  return groups.filter((g) => g.deals.length);
}

export function FreshDealflow({ initial, sources, emailWaiting, lastAutoRun }: { initial: DealDTO[]; sources: SourceInfo; emailWaiting: number; lastAutoRun: { startedAt: string; status: string } | null }) {
  const [deals, setDeals] = useState(initial);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [showOut, setShowOut] = useState(false);
  const [win, setWin] = useState<Window>("48h");
  const [source, setSource] = useState<string | null>(null);

  // time window → fit filter → source boxes (from the window) → table (window + selected source)
  const inWindow = useMemo(() => {
    const now = new Date();
    const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const auto = lastAutoRun ? new Date(lastAutoRun.startedAt).getTime() : 0;
    const lo = win === "run" ? (auto >= sod ? auto - 60_000 : sod) : win === "48h" ? now.getTime() - H48 : -Infinity;
    return deals.filter((d) => new Date(d.dateAdded).getTime() >= lo && (showOut || d.fitBadge !== "Out of Box"));
  }, [deals, win, showOut, lastAutoRun]);
  const boxes = useMemo(() => {
    const m = new Map<string, { key: string; name: string; url: string | null; total: number; strong: number }>();
    for (const d of inWindow) {
      const s = sourceOf(d, sources);
      const b = m.get(s.key) ?? { ...s, total: 0, strong: 0 };
      b.total++;
      if (d.fitBadge === "Strong Fit") b.strong++;
      m.set(s.key, b);
    }
    return [...m.values()].sort((a, b) => b.strong - a.strong || b.total - a.total || a.name.localeCompare(b.name));
  }, [inWindow, sources]);
  const activeSource = source && boxes.some((b) => b.key === source) ? source : null;
  const visible = useMemo(() => (activeSource ? inWindow.filter((d) => sourceOf(d, sources).key === activeSource) : inWindow), [inWindow, activeSource, sources]);
  const groups = useMemo(() => batches(visible, lastAutoRun), [visible, lastAutoRun]);
  const outCount = deals.filter((d) => d.fitBadge === "Out of Box").length;

  const triage = async (d: DealDTO, pass: boolean) => {
    setBusy((s) => new Set(s).add(d.id));
    const res = await fetch(`/api/deals/${d.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pass ? { status: "Reviewed", passReason: PASS_NOTE } : { status: "Reviewed" }),
    }).catch(() => null);
    setBusy((s) => {
      const n = new Set(s);
      n.delete(d.id);
      return n;
    });
    if (!res?.ok) return toast("Couldn't update this deal", { tone: "error" });
    const rest = deals.filter((x) => x.id !== d.id);
    setDeals(rest);
    window.dispatchEvent(new CustomEvent(FRESH_BADGE_EVENT, { detail: rest.filter((x) => Date.now() - new Date(x.dateAdded).getTime() <= H48).length }));
    toast(pass ? `Passed: ${d.title.slice(0, 60)} — archived in Deal Pipeline` : `Reviewed: ${d.title.slice(0, 60)} — now in the Deal Pipeline backlog`, { tone: "success", ms: 2600 });
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Fresh Dealflow"
        subtitle={
          <span className="num">
            Unreviewed deals by source and refresh run, Strong Fit on top · {inWindow.length} in view · {deals.length} unreviewed in total
            {lastAutoRun && <> · last auto-run {fmtDateTime(lastAutoRun.startedAt)} ({lastAutoRun.status})</>}
            <br />
            Reviewed and passed deals stay in <Link href="/" className="text-accent-deep hover:underline">Deal Pipeline</Link>, the master list.
          </span>
        }
        right={
          <>
            <Segmented<Window> value={win} onChange={setWin} options={[["run", "Today's Run"], ["48h", "Last 48h"], ["all", "All Backlog"]]} />
            {outCount > 0 && (
              <button onClick={() => setShowOut((v) => !v)} className="rounded-md border border-line px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-line-2">
                {showOut ? "Hide" : "Show"} Out of Box <span className="num text-faint">({outCount})</span>
              </button>
            )}
          </>
        }
      />
      <div className="flex-1 space-y-6 px-4 py-5 md:px-8 md:py-6">
        {emailWaiting > 0 && (
          <Link href="/email" className="flex items-center gap-2 rounded-lg border border-accent-line bg-accent-soft px-4 py-2.5 text-[12.5px] text-ink hover:bg-accent-soft/70">
            <Mail size={14} className="text-accent-deep" /> <b className="font-medium">{emailWaiting}</b> new Strong / Partial Fit deal emails are waiting in Email Dealflow →
          </Link>
        )}
        {boxes.length > 0 && (
          <section aria-label="New deals by source">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">New Deals by Source</h2>
              <button
                onClick={() => setSource(null)}
                className={cx("rounded-full border px-2.5 py-0.5 text-[11.5px] transition-colors", !activeSource ? "border-accent bg-accent-soft font-medium text-accent-deep" : "border-line text-ink-2 hover:bg-line-2")}
              >
                All New Sources <span className="num text-faint">{inWindow.length}</span>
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
                    className={cx(
                      "group relative cursor-pointer rounded-xl border bg-surface px-3.5 py-3 text-left transition-colors",
                      on ? "border-accent bg-accent-soft shadow-[0_0_0_1px_var(--color-accent)]" : "border-line hover:border-line-strong hover:bg-alabaster",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className={cx("line-clamp-2 text-[12.5px] font-medium leading-snug", on ? "text-accent-deep" : "text-ink")}>{b.name}</div>
                      {b.url && (
                        <a
                          href={b.url}
                          target={b.url.startsWith("/") ? undefined : "_blank"}
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={b.url.startsWith("/") ? "Open Email Dealflow" : `Open ${b.name} listings`}
                          className="shrink-0 rounded p-0.5 text-faint hover:bg-line-2 hover:text-accent-deep"
                        >
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <div className="num mt-2 flex items-center gap-1.5 text-[12px]">
                      <span className="font-semibold text-ink">{b.total} new</span>
                      {b.strong > 0 && <Chip tone="pos">{b.strong} Strong</Chip>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {groups.length === 0 && (
          <div className="rounded-xl border border-line bg-surface px-6 py-14 text-center">
            <Sparkles size={20} className="mx-auto text-accent-deep" />
            <div className="mt-2 font-serif text-[18px] text-ink">All caught up</div>
            <div className="mt-1 text-[12px] text-muted">No unreviewed deals {win === "run" ? "from today's run" : win === "48h" ? "from the last 48 hours" : "left"}{outCount && !showOut ? " (Out of Box hidden)" : ""}. The next auto-refresh runs daily at 8:00 AM EST.</div>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.key}>
            <h2 className="mb-2 flex items-baseline gap-2 text-[13px] font-semibold text-ink">
              {g.label}
              <span className="num text-[11.5px] font-normal text-faint">
                {g.deals.length} deals · {g.deals.filter((d) => d.fitBadge === "Strong Fit").length} Strong Fit
              </span>
            </h2>
            <div className="divide-y divide-line-2 overflow-hidden rounded-xl border border-line bg-surface">
              {g.deals.map((d) => (
                <article key={d.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip tone={d.fitBadge === "Strong Fit" ? "pos" : d.fitBadge === "Partial Fit" ? "gold" : "faint"}>{d.fitBadge}</Chip>
                      <Link href={`/?deal=${d.id}`} className="truncate text-[13.5px] font-medium text-ink hover:text-accent-deep">{d.title}</Link>
                    </div>
                    <div className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted">
                      <span>{[d.subVertical ?? d.sector, d.locationText ?? [d.city, d.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "—"}</span>
                      {d.revenue != null && <span>Rev {fmtMoney(d.revenue)}</span>}
                      {d.ebitda != null && <span>EBITDA {fmtMoney(d.ebitda)}</span>}
                      {d.ebitda == null && d.cashFlow != null && <span>Cash flow {fmtMoney(d.cashFlow)}</span>}
                      {d.askingPrice != null && <span>Ask {fmtMoney(d.askingPrice)}</span>}
                      <span className="text-faint">{d.sourcePlatform ?? d.brokerFirm ?? d.origin} · {fmtDateTime(d.dateAdded)}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {d.listingUrl && (
                      <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2">
                        Open Exact Listing <ExternalLink size={11} />
                      </a>
                    )}
                    <button onClick={() => triage(d, true)} disabled={busy.has(d.id)} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-muted hover:border-neg-line hover:text-neg disabled:opacity-60">
                      <Archive size={11} /> Archive / Pass
                    </button>
                    <button onClick={() => triage(d, false)} disabled={busy.has(d.id)} className={cx("inline-flex items-center gap-1 rounded-md bg-accent-deep px-2.5 py-1 text-[11.5px] font-medium text-white hover:opacity-90 disabled:opacity-60")}>
                      {busy.has(d.id) ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Mark Reviewed
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
