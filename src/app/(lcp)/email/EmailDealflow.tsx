"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpRight, ExternalLink, Check, ChevronDown, Eye, Inbox, Layers, Newspaper, Repeat2, Lock, Mail, MailX, MapPin, Paperclip, RefreshCw, RotateCcw, Search, SlidersHorizontal, Undo2, X } from "lucide-react";
import type { Taxonomy } from "@/lib/criteria";
import type { EmailDealDTO, EmailDealflowData } from "@/lib/email-deals";
import type { ScanStatus } from "@/lib/email-scan";
import { cx, fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, FitBadge, LocationText, MultiSelect, PageHeader, Segmented, Toggle, toast, type Option } from "@/components/ui";
import { DateRangeInputs, isExcluded, sectorFilterOptions, SectorModeFilter, SavedSearches, stateOfLocation, type SavedView } from "@/components/SearchTools";
import { searchLinks } from "@/lib/marketplaces";
import { EMAIL_BADGE_EVENT } from "@/components/Sidebar";

type View = "relevant" | "all" | "Promoted" | "Dismissed";
type FitView = "all" | "priority" | "strong" | "partial" | "low";
type SortKey = "received" | "fit" | "revenue" | "ebitda" | "asking";
const FIT_ORDER: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Low Fit": 2 };
const REVIEW_STATUSES = ["New", "Under Review", "NDA Requested", "Pass"] as const;
type Received = "all" | "7" | "30" | "90";
type TypeView = "all" | "INDIVIDUAL" | "BULK_DEALBOOK" | "NEWSLETTER";
const isRelevant = (e: EmailDealDTO) => e.isDeal && e.fitScore !== "Low Fit";
/** Same vocabulary as the Deal Pipeline: a deal email outside the mandate reads "Out of Box". */
const fitLabel = (e: EmailDealDTO) => (e.fitScore === "Low Fit" ? "Out of Box" : e.fitScore);
const FILTERS_KEY = "lcp.email.filtersOpen";
const DAY = 86_400_000;
/** Cards rendered per batch — long lists grow with "Show more" instead of mounting hundreds of cards at once. */
const RENDER_STEP = 100;
/** Only the first cards get the staggered entrance; the rest appear instantly. */
const STAGGER_MAX = 15;


/** Broker firm when the scanner extracted one, otherwise the sender's email domain. */
const brokerOf = (e: EmailDealDTO): string | null => e.brokerFirm?.trim() || e.senderEmail?.split("@")[1]?.toLowerCase() || null;
const sectorOf = (e: EmailDealDTO): string | null => e.sector?.trim() || null;

function optionsFrom(items: EmailDealDTO[], key: (e: EmailDealDTO) => string | null): Option[] {
  const n = new Map<string, number>();
  for (const e of items) {
    const k = key(e);
    if (k) n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, label: value, count }));
}

export function EmailDealflow({ initial, taxonomy }: { initial: EmailDealflowData; taxonomy: Taxonomy }) {
  const router = useRouter();
  const { mailbox } = initial;
  const [items, setItems] = useState(initial.deals);
  const [meta, setMeta] = useState({ totalScanned: initial.totalScanned, nonDealsShown: initial.nonDealsShown, nonDealsTotal: initial.nonDealsTotal });
  const [status, setStatus] = useState(initial.status);
  const [view, setView] = useState<View>("relevant");
  const [q, setQ] = useState("");
  // Filtering runs on the deferred value, so typing never waits on re-filtering hundreds of cards
  const dq = useDeferredValue(q);
  const [renderLimit, setRenderLimit] = useState(RENDER_STEP);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  // Filters — the panel is collapsed by default and its open / closed choice persisted (FILTERS_KEY)
  const [fit, setFit] = useState<FitView>("all");
  const [received, setReceived] = useState<Received>("all");
  const [brokers, setBrokers] = useState<string[]>([]);
  const [sectors, setSectors] = useState<string[]>([]);
  const [hasAttachment, setHasAttachment] = useState(false);
  const [etype, setEtype] = useState<TypeView>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "received", dir: -1 }); // Newest first
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [exclude, setExclude] = useState<string[]>([]);
  const [include, setInclude] = useState<string[]>([]);
  const [ebMin, setEbMin] = useState<number | null>(null);
  const [ebMax, setEbMax] = useState<number | null>(null);
  const [geoStates, setGeoStates] = useState<string[]>([]);
  const [notPromoted, setNotPromoted] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersSettled, setFiltersSettled] = useState(false); // reveal finished → let dropdowns overflow the panel

  useEffect(() => {
    try {
      if (localStorage.getItem(FILTERS_KEY) === "1") {
        setFiltersOpen(true);
        setFiltersSettled(true);
      }
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggleFilters = () => {
    setFiltersSettled(false);
    setFiltersOpen((o) => {
      try {
        localStorage.setItem(FILTERS_KEY, o ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !o;
    });
  };

  const filterCount = [exclude.length > 0, include.length > 0, ebMin != null || ebMax != null, geoStates.length > 0, from !== "" || to !== "", etype !== "all", fit !== "all", received !== "all", brokers.length > 0, sectors.length > 0, hasAttachment, notPromoted].filter(Boolean).length;
  const anyFilter = filterCount > 0 || dq.trim() !== "";
  const resetFilters = () => {
    setEtype("all"); setFit("all"); setReceived("all"); setFrom(""); setTo(""); setExclude([]); setInclude([]); setEbMin(null); setEbMax(null); setGeoStates([]); setBrokers([]); setSectors([]); setHasAttachment(false); setNotPromoted(false); setQ("");
  };
  const brokerOptions = useMemo(() => optionsFrom(items, brokerOf), [items]);
  const sectorOptions = useMemo(() => optionsFrom(items, sectorOf), [items]);
  const excludeOpts = useMemo(() => sectorFilterOptions(taxonomy.sectors.flatMap((s) => [s.name, ...s.segments.map((g) => g.name)]), items.map((e) => e.sector ?? "")), [items, taxonomy]);

  const counts = useMemo(
    () => ({
      relevant: items.filter((e) => e.status === "New" && isRelevant(e)).length,
      all: meta.totalScanned,
      Promoted: items.filter((e) => e.status === "Promoted").length,
      Dismissed: items.filter((e) => e.status === "Dismissed").length,
    }),
    [items],
  );

  const typeCounts = useMemo(() => {
    const n = { INDIVIDUAL: 0, BULK_DEALBOOK: 0, NEWSLETTER: 0 };
    for (const e of items) if (e.emailType) n[e.emailType]++;
    return n;
  }, [items]);
  /** Newsletters are never "Relevant Fits" — picking that type widens the view so the filter isn't empty. */
  const pickType = (t: TypeView) => {
    setEtype(t);
    if (t === "NEWSLETTER" && view === "relevant") setView("all");
  };

  /** Whether an email belongs in the current view + filters + search. */
  const matches = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    const since = received === "all" ? null : Date.now() - Number(received) * DAY;
    const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toMs = to ? new Date(`${to}T23:59:59`).getTime() : null;
    const brokerSet = new Set(brokers);
    const sectorSet = new Set(sectors);
    return (e: EmailDealDTO) => {
      if (view === "relevant" && !(e.status === "New" && isRelevant(e))) return false;
      if (etype !== "all" && e.emailType !== etype) return false;
      if ((view === "Promoted" || view === "Dismissed") && e.status !== view) return false;
      if (fit === "priority" && !isRelevant(e)) return false;
      if (fit === "strong" && !(e.isDeal && e.fitScore === "Strong Fit")) return false;
      if (fit === "partial" && !(e.isDeal && e.fitScore === "Partial Fit")) return false;
      if (exclude.length && isExcluded(exclude, { sector: e.sector, subVertical: e.subVertical, title: e.extractedTitle ?? e.subject })) return false;
      if (include.length && !isExcluded(include, { sector: e.sector, subVertical: e.subVertical, title: e.extractedTitle ?? e.subject })) return false;
      const eb = e.ebitda ?? e.cashFlow;
      if (ebMin != null && !(eb != null && eb >= ebMin)) return false;
      if (ebMax != null && !(eb != null && eb <= ebMax)) return false;
      if (geoStates.length && !geoStates.includes(stateOfLocation(e.geography) ?? "")) return false;
      if (fromMs != null && new Date(e.receivedAt).getTime() < fromMs) return false;
      if (toMs != null && new Date(e.receivedAt).getTime() > toMs) return false;
      if (fit === "low" && !(e.isDeal && e.fitScore === "Low Fit")) return false;
      if (since != null && new Date(e.receivedAt).getTime() < since) return false;
      if (brokerSet.size && !brokerSet.has(brokerOf(e) ?? "")) return false;
      if (sectorSet.size && !sectorSet.has(sectorOf(e) ?? "")) return false;
      if (hasAttachment && e.attachments.length === 0) return false;
      if (notPromoted && e.status === "Promoted") return false;
      if (!needle) return true;
      return [e.subject, e.extractedTitle, e.senderName, e.senderEmail, e.brokerFirm, e.geography, e.sector, e.subVertical, e.typeSummary].some((v) => v?.toLowerCase().includes(needle));
    };
  }, [view, etype, dq, fit, received, brokers, sectors, hasAttachment, notPromoted, exclude, include, ebMin, ebMax, geoStates, from, to]);
  const shown = useMemo(() => {
    const val = (e: EmailDealDTO): number | null => {
      switch (sort.key) {
        case "fit": return e.isDeal ? (FIT_ORDER[e.fitScore] ?? 3) : null;
        case "revenue": return e.revenue;
        case "ebitda": return e.ebitda ?? e.cashFlow;
        case "asking": return e.askingPrice;
        default: return new Date(e.receivedAt).getTime();
      }
    };
    return items.filter(matches).sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null && vb == null) return +new Date(b.receivedAt) - +new Date(a.receivedAt);
      if (va == null) return 1; // nulls at the bottom in either direction
      if (vb == null) return -1;
      return va === vb ? +new Date(b.receivedAt) - +new Date(a.receivedAt) : (va - vb) * sort.dir;
    });
  }, [items, matches, sort]);
  const sortBy = (key: SortKey, defDir: 1 | -1 = -1) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: defDir }));
  const currentView: SavedView = { fit: fit === "low" ? "out" : fit, ebitdaMin: ebMin, ebitdaMax: ebMax, states: geoStates, exclude, sectors: [], from, to };
  const applyView = (v: SavedView) => {
    setFit(v.fit === "out" ? "low" : v.fit === "review" ? "priority" : v.fit); setEbMin(v.ebitdaMin); setEbMax(v.ebitdaMax); setGeoStates(v.states); setExclude(v.exclude); setFrom(v.from); setTo(v.to);
    setView("all"); setEtype("all"); setFiltersOpen(true); setFiltersSettled(true);
  };
  // Re-key the list on view / filter changes (not search keystrokes) so the quick card stagger replays
  const listKey = [sort.key, sort.dir, exclude.join("|"), include.join("|"), ebMin, ebMax, geoStates.join("|"), from, to, view, etype, fit, received, brokers.join("|"), sectors.join("|"), hasAttachment, notPromoted].join("~");
  useEffect(() => setRenderLimit(RENDER_STEP), [listKey, dq]);
  const visible = shown.length > renderLimit ? shown.slice(0, renderLimit) : shown;

  // keep the sidebar badge in step with promotes / dismisses / scans without re-rendering the server layout
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(EMAIL_BADGE_EVENT, { detail: counts.relevant }));
  }, [counts.relevant]);

  /** Older non-deal emails, one page at a time (deal emails are always loaded in full). */
  const loadMore = async () => {
    const oldest = items.filter((e) => !e.isDeal && e.status === "New").reduce<string | null>((m, e) => (m == null || e.receivedAt < m ? e.receivedAt : m), null);
    if (!oldest) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/email-deals?before=${encodeURIComponent(oldest)}`);
      const body = (await res.json()) as { items?: EmailDealDTO[]; error?: string };
      if (!res.ok || !body.items) { toast(body.error ?? "Couldn't load more", { tone: "error" }); return; }
      const page = body.items;
      setItems((xs) => {
        const have = new Set(xs.map((x) => x.id));
        return [...xs, ...page.filter((x) => !have.has(x.id))].sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
      });
      setMeta((m) => ({ ...m, nonDealsShown: m.nonDealsShown + page.length }));
      setRenderLimit((n) => n + page.length);
    } catch {
      toast("Couldn't reach the server", { tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  };

  const upsert = (row: EmailDealDTO) => setItems((xs) => xs.map((x) => (x.id === row.id ? row : x)));
  const mark = (set: typeof setBusy, id: string, on: boolean) => set((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  /** Fade the card out when the change takes it out of the current view / filters, then commit. */
  const commit = (row: EmailDealDTO) => {
    if (matches(row)) return upsert(row);
    mark(setLeaving, row.id, true);
    setTimeout(() => { upsert(row); mark(setLeaving, row.id, false); }, 380);
  };

  const stopRef = useRef(false);
  const [run, setRun] = useState<{ scanned: number; deals: number; remaining: number | null; total: number; batches: number; stopping: boolean; note?: string } | null>(null);

  /** Scan Full Inbox: runs 100-email batches back to back until nothing is left (or Stop). The cursor lives in the DB. */
  const scan = async () => {
    stopRef.current = false;
    setScanning(true);
    const acc = { scanned: 0, deals: 0, remaining: null as number | null, total: status?.totalInMailbox ?? 0, batches: 0, stopping: false };
    setRun({ ...acc });
    let error: string | null = null;
    let hasMore = true;
    let idle = 0;
    try {
      while (hasMore && !stopRef.current) {
        const res = await fetch("/api/email-scan", { method: "POST" });
        const s = (await res.json().catch(() => ({ ok: false, error: `Scan failed (${res.status})` }))) as ScanStatus & { error?: string; hasMore?: boolean; processedCount?: number; dealsAdded?: number; estimatedTotal?: number };
        if (res.status === 409) { await new Promise((r) => setTimeout(r, 5000)); if (++idle > 12) { error = s.error ?? "Another scan is running"; break; } continue; }
        if (s.at) setStatus(s);
        if (!res.ok || !s.ok) { error = s.error ?? "Scan failed"; break; }
        acc.scanned += s.processedCount ?? s.processed;
        acc.deals += s.dealsAdded ?? s.newDeals;
        acc.remaining = s.remaining;
        acc.total = s.estimatedTotal ?? s.totalInMailbox;
        acc.batches++;
        hasMore = Boolean(s.hasMore) && (s.processedCount ?? s.processed) > 0;
        const list = (await fetch("/api/email-deals").then((r) => r.json())) as EmailDealflowData;
        setItems(list.deals);
        setMeta({ totalScanned: list.totalScanned, nonDealsShown: list.nonDealsShown, nonDealsTotal: list.nonDealsTotal });
        setRun({ ...acc, stopping: stopRef.current });
      }
      const n = (v: number) => v.toLocaleString("en-US");
      if (error) toast(error, { tone: "error", ms: 6000 });
      else toast(stopRef.current && hasMore ? `Paused — ${n(acc.scanned)} scanned, ${n(acc.deals)} deals. Click Scan Full Inbox to resume.` : acc.scanned ? `Inbox fully synced — ${n(acc.scanned)} scanned, ${n(acc.deals)} deals extracted` : "Inbox is up to date — no new emails", { tone: "success", ms: 5000 });
    } catch {
      toast("Couldn't reach the server", { tone: "error" });
    } finally {
      setScanning(false);
      setRun(null);
    }
  };
  const stopScan = () => { stopRef.current = true; setRun((r) => (r ? { ...r, stopping: true } : r)); };

  const promote = async (e: EmailDealDTO, force = false): Promise<void> => {
    mark(setBusy, e.id, true);
    try {
      const res = await fetch(`/api/email-deals/${e.id}/promote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force }) });
      const body = await res.json();
      if (res.status === 409 && body.cimTracker) {
        toast("This deal was already added to the CIM Tracker", { ms: 8000, action: { label: "Add anyway", run: () => void promote(e, true) } });
        return;
      }
      if (res.status === 409 && body.duplicateId) {
        toast(`Looks like it's already in the pipeline: “${body.duplicateTitle}”`, { ms: 8000, action: { label: "Add anyway", run: () => void promote(e, true) } });
        return;
      }
      if (!res.ok) { toast(body.error ?? "Couldn't promote", { tone: "error" }); return; }
      commit(body.email as EmailDealDTO);
      toast("Added to the Deal Pipeline", { tone: "success", ms: 5000, action: { label: "Open", run: () => router.push(`/?deal=${body.dealId}`) } });
    } finally {
      mark(setBusy, e.id, false);
    }
  };

  const setEmailStatus = async (e: EmailDealDTO, next: "Dismissed" | "New") => {
    mark(setBusy, e.id, true);
    try {
      const res = await fetch(`/api/email-deals/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
      const body = await res.json();
      if (!res.ok) { toast(body.error ?? "Couldn't update", { tone: "error" }); return; }
      commit(body as EmailDealDTO);
      if (next === "Dismissed") toast("Dismissed", { action: { label: "Undo", run: () => void setEmailStatus(body as EmailDealDTO, "New") } });
    } finally {
      mark(setBusy, e.id, false);
    }
  };

  /** "Lock Inbox": drop the passcode cookie and re-render the page server-side as the lock screen. */
  const [locking, setLocking] = useState(false);
  const lock = async () => {
    setLocking(true);
    await fetch("/api/email/authorize", { method: "DELETE" }).catch(() => null);
    setOpenId(null);
    router.refresh();
  };

  const open = items.find((e) => e.id === openId) ?? null;
  const connected = Boolean(mailbox);
  const backlog = status?.ok ? status.remaining : 0;
  const progress = status?.totalInMailbox ? Math.max(1, Math.round(((status.totalInMailbox - status.remaining) / status.totalInMailbox) * 100)) : 0;

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Email Dealflow"
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cx("inline-flex items-center gap-1.5", connected ? "text-ink-2" : "text-neg")}>
              <span className={cx("h-1.5 w-1.5 rounded-full", connected ? (status?.ok === false ? "bg-warn" : "bg-pos") : "bg-neg")} />
              {connected ? mailbox : "Mailbox not connected"}
            </span>
            <span className="text-faint">·</span>
            <span className="num">{status?.at ? `Last synced ${fmtDateTime(status.at)}${status.trigger === "cron" ? " (daily auto-scan)" : ""}` : "Never synced"}</span>
            {status?.ok && status.totalInMailbox > 0 && (
              <>
                <span className="text-faint">·</span>
                {status.remaining > 0 ? (
                  <span className="num text-accent-deep">{status.remaining.toLocaleString("en-US")} of {status.totalInMailbox.toLocaleString("en-US")} emails left to scan</span>
                ) : (
                  <span className="num">All {status.totalInMailbox.toLocaleString("en-US")} emails scanned</span>
                )}
              </>
            )}
            {status?.ignoredAddresses && status.ignoredAddresses.count > 0 && (
              <details className="w-full">
                <summary className="num cursor-pointer select-none text-faint hover:text-ink-2">{status.ignoredAddresses.count} broker signature {status.ignoredAddresses.count === 1 ? "address" : "addresses"} ignored in the last scan</summary>
                <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-[11.5px]">
                  {status.ignoredAddresses.samples.map((x, i) => (
                    <li key={i}><span className="text-ink-2">{x.address}</span> · {x.sender}{x.why === "repeated" ? " · repeated in this sender's emails" : ""} · “{x.subject}”</li>
                  ))}
                </ul>
              </details>
            )}
            {status && !status.ok && status.error && <span className="w-full text-neg">{status.error}</span>}
          </span>
        }
        right={
          <div className="flex w-full flex-col items-stretch gap-1.5 md:w-auto md:items-end">
            <div className="flex items-stretch gap-2">
            <Button onClick={lock} disabled={locking} className="h-9 justify-center px-3 text-[12.5px]" title="Re-lock the acquisitions inbox on this browser">
              <Lock size={13} /> Lock Inbox
            </Button>
            {scanning ? (
              <Button onClick={stopScan} disabled={run?.stopping} className="h-9 flex-1 justify-center px-4 text-[12.5px]">
                <X size={14} /> {run?.stopping ? "Stopping after this batch…" : "Stop"}
              </Button>
            ) : (
              <Button variant="primary" onClick={scan} className="h-9 flex-1 justify-center px-4 text-[12.5px]">
                <RefreshCw size={14} /> Scan Full Inbox{backlog > 0 ? ` · ${backlog.toLocaleString("en-US")} left` : ""}
              </Button>
            )}
            </div>
            {status?.ok && status.totalInMailbox > 0 && backlog > 0 && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-line md:w-[220px]" title={`${progress}% of the mailbox scanned`}>
                <div className="ease-spring h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        }
      />

      {/* ── Toolbar: search + view tabs + Filters toggle; the filter panel collapses beneath it ── */}
      {/* solid, not backdrop-blurred: a blurred sticky bar over a scrolling list re-composites every frame */}
      <div className="z-30 border-b border-line bg-surface px-4 py-3 md:sticky md:top-0 md:px-8">
        <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
          <label className="relative w-full sm:w-auto">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, broker, location…" className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-7 text-[12.5px] outline-none transition-colors placeholder:text-faint focus:border-accent sm:w-[240px] lg:w-[280px]" />
            {q && (
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink" onClick={() => setQ("")} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </label>
          <Segmented<View>
            value={view}
            onChange={setView}
            options={[
              ["relevant", <>Relevant<span className="hidden sm:inline"> Fits</span> <span className="num ml-1 text-faint">{counts.relevant}</span></>],
              ["all", <>All<span className="hidden sm:inline"> Scanned</span> <span className="num ml-1 text-faint">{counts.all}</span></>],
              ["Promoted", <>Promoted <span className="num ml-1 text-faint">{counts.Promoted}</span></>],
              ["Dismissed", <>Dismissed <span className="num ml-1 text-faint">{counts.Dismissed}</span></>],
            ]}
            className="max-w-full overflow-x-auto [&_button]:px-2 sm:[&_button]:px-2.5"
          />
          <SectorModeFilter options={excludeOpts} include={include} exclude={exclude} setInclude={setInclude} setExclude={setExclude} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {anyFilter ? (
              <button type="button" onClick={resetFilters} className="fade-in px-1 text-[12px] font-medium text-muted underline-offset-2 transition-colors hover:text-ink hover:underline">
                Reset
              </button>
            ) : null}
            <button
              type="button"
              onClick={toggleFilters}
              aria-expanded={filtersOpen}
              aria-controls="email-filters"
              className={cx(
                "press flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors",
                filtersOpen || filterCount ? "border-accent-line bg-accent-soft text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
              )}
            >
              <SlidersHorizontal size={13} className={filterCount ? "text-accent-deep" : "text-muted"} />
              Filters
              {filterCount > 0 && (
                <span className="num inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10.5px] font-semibold leading-none text-on-accent" aria-label={`${filterCount} active`}>
                  {filterCount}
                </span>
              )}
              <ChevronDown size={13} className={cx("text-muted transition-transform duration-300 ease-spring", filtersOpen && "rotate-180")} />
            </button>
          </div>
        </div>

        {/* grid-rows 0fr → 1fr animates to the panel's natural height */}
        <div
          id="email-filters"
          className={cx("grid transition-[grid-template-rows,opacity] duration-300 ease-spring", filtersOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
          onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "grid-template-rows" && setFiltersSettled(filtersOpen)}
        >
          <div className={cx("min-h-0", !(filtersOpen && filtersSettled) && "overflow-hidden")} inert={!filtersOpen}>
            <div className="mt-3 grid gap-x-3 gap-y-2.5 rounded-lg border border-line bg-alabaster/60 p-3 md:grid-cols-[92px_minmax(0,1fr)] md:items-center">
              <FilterLabel>Email type</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<TypeView>
                  value={etype}
                  onChange={pickType}
                  options={[
                    ["all", "All Types"],
                    ["INDIVIDUAL", <>Individual Deals <span className="num ml-1 text-faint">{typeCounts.INDIVIDUAL}</span></>],
                    ["BULK_DEALBOOK", <>Dealbooks &amp; Bulk <span className="num ml-1 text-faint">{typeCounts.BULK_DEALBOOK}</span></>],
                    ["NEWSLETTER", <>Newsletters <span className="num ml-1 text-faint">{typeCounts.NEWSLETTER}</span></>],
                  ]}
                  className="max-w-full overflow-x-auto"
                />
              </div>
              <span className="h-px bg-line md:col-span-2" aria-hidden />
              <FilterLabel>Mandate fit</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<FitView>
                  value={fit}
                  onChange={setFit}
                  options={[
                    ["priority", "Strong + Partial"],
                    ["strong", "Strong Only"],
                    ["partial", "Partial Fit"],
                    ["all", "All"],
                    ["low", "Low Fit / Out of Box"],
                  ]}
                  className="max-w-full overflow-x-auto"
                />
              </div>
              <span className="h-px bg-line md:col-span-2" aria-hidden />
              <FilterLabel>Refine</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<Received>
                  value={received}
                  onChange={setReceived}
                  options={[
                    ["7", "Last 7 days"],
                    ["30", "Last 30 days"],
                    ["90", "Last 90 days"],
                    ["all", "All time"],
                  ]}
                  className="max-w-full overflow-x-auto"
                />
                <DateRangeInputs from={from} to={to} setFrom={setFrom} setTo={setTo} onReset={() => { setFrom(""); setTo(""); }} />
                <SavedSearches storageKey="lcp.email.savedSearches" current={currentView} onApply={applyView} />
                {(ebMin != null || ebMax != null || geoStates.length > 0) && (
                  <button onClick={() => { setEbMin(null); setEbMax(null); setGeoStates([]); }} className="flex h-8 items-center gap-1 rounded-md border border-accent-line bg-accent-soft px-2 text-[12px] text-ink" title="Clear saved-search EBITDA / state filters">
                    {ebMin != null || ebMax != null ? `EBITDA ${ebMin != null ? fmtMoney(ebMin) : "…"}–${ebMax != null ? fmtMoney(ebMax) : "+"}` : ""}{geoStates.length ? ` · ${geoStates.join("/")}` : ""} <X size={12} />
                  </button>
                )}
                <MultiSelect label="Broker / Firm" options={brokerOptions} value={brokers} onChange={setBrokers} width={300} />
                {sectorOptions.length > 0 && <MultiSelect label="Sector" options={sectorOptions} value={sectors} onChange={setSectors} width={280} />}
              </div>
              <span className="h-px bg-line md:col-span-2" aria-hidden />
              <FilterLabel>Teasers</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Toggle on={hasAttachment} onChange={setHasAttachment}><Paperclip size={12} className="-ml-0.5" />Has Attachment / Teaser</Toggle>
                <Toggle on={notPromoted} onChange={setNotPromoted}>Not Yet Promoted</Toggle>
              </div>
            </div>
          </div>
        </div>
      </div>

      {run && (
        <div className="border-b border-accent-line bg-accent-soft px-4 py-2.5 text-[12.5px] text-ink md:px-8" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <RefreshCw size={13} className="animate-spin text-accent-deep" />
            <span className="font-medium">Scanning full inbox{run.stopping ? " — stopping…" : "…"}</span>
            <span className="num">{run.scanned.toLocaleString("en-US")} emails scanned</span>
            <span className="num">{run.deals.toLocaleString("en-US")} deals extracted</span>
            <span className="num text-muted">{run.remaining == null ? "starting…" : run.remaining > 0 ? `${run.remaining.toLocaleString("en-US")} remaining` : "finishing up"}</span>
          </div>
          {run.total > 0 && run.remaining != null && (
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.min(100, Math.max(1, Math.round(((run.total - run.remaining) / run.total) * 100)))}%` }} /></div>
          )}
        </div>
      )}

      {/* keyed by view + filters so switching tabs or filters re-plays the quick row stagger */}
      <div key={listKey} className="flex-1 space-y-3 px-4 py-5 md:px-8 md:py-6">
        {/* Mobile: stacked cards */}
        {visible.length > 0 && (
          <div className="space-y-2.5 md:hidden">
            {visible.map((e, i) => (
              <EmailCard key={e.id} e={e} i={i} busy={busy.has(e.id)} leaving={leaving.has(e.id)} onOpen={() => setOpenId(e.id)} onPromote={() => promote(e)} onDismiss={() => setEmailStatus(e, "Dismissed")} onRestore={() => setEmailStatus(e, "New")} />
            ))}
          </div>
        )}
        {/* Tablet / desktop: the Deal Pipeline's table rhythm — one fact per column, financials right-aligned */}
        {visible.length > 0 && (
          <div className="rise scroll-thin hidden overflow-x-auto rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)] md:block" style={{ "--i": 1 } as React.CSSProperties}>
            <table className="w-full min-w-[1040px] table-fixed border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                  <SortTh k="received" sort={sort} onSort={sortBy} className="w-[108px]">Received{sort.key === "received" && <span className="ml-0.5 normal-case tracking-normal text-faint">{sort.dir === -1 ? "Newest" : "Oldest"}</span>}</SortTh>
                  <SortTh k="fit" def={1} sort={sort} onSort={sortBy} className="w-[112px]">Fit</SortTh>
                  <th className="px-3 py-3 font-semibold">Subject / Deal &amp; Sector</th>
                  <th className="w-[160px] whitespace-nowrap px-3 py-3 font-semibold">Broker / Sender</th>
                  <SortTh k="revenue" right sort={sort} onSort={sortBy} className="w-[88px]">Revenue</SortTh>
                  <SortTh k="ebitda" right sort={sort} onSort={sortBy} className="w-[88px]">EBITDA</SortTh>
                  <SortTh k="asking" right sort={sort} onSort={sortBy} className="w-[88px]">Asking</SortTh>
                  <th className="w-[200px] whitespace-nowrap px-3 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((e, i) => (
                  <EmailRow key={e.id} e={e} i={i} selected={e.id === openId} busy={busy.has(e.id)} leaving={leaving.has(e.id)} onOpen={() => setOpenId(e.id)} onPromote={() => promote(e)} onDismiss={() => setEmailStatus(e, "Dismissed")} onRestore={() => setEmailStatus(e, "New")} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length === 0 && <Empty view={view} connected={connected} scanned={meta.totalScanned > 0} filtered={anyFilter} />}
        {shown.length > visible.length && (
          <div className="flex justify-center pt-1">
            <Button onClick={() => setRenderLimit((n) => n + RENDER_STEP)}>
              Show more <span className="num text-faint">· {(shown.length - visible.length).toLocaleString("en-US")} more</span>
            </Button>
          </div>
        )}
        {view === "all" && shown.length <= visible.length && meta.nonDealsTotal > meta.nonDealsShown && (
          <div className="flex flex-col items-center gap-2 pt-1">
            <p className="text-center text-[11.5px] text-faint">
              Showing every deal email and the latest {meta.nonDealsShown.toLocaleString("en-US")} of {meta.nonDealsTotal.toLocaleString("en-US")} non-deal emails (newsletters, notifications).
            </p>
            <Button onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? <RefreshCw size={13} className="animate-spin" /> : null} Load older emails
            </Button>
          </div>
        )}
      </div>

      {open && (
        <Preview
          e={open}
          busy={busy.has(open.id)}
          onClose={() => setOpenId(null)}
          onReview={(id, r) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, review: r } : x)))}
          onPromote={() => promote(open)}
          onDismiss={async () => { await setEmailStatus(open, "Dismissed"); setOpenId(null); }}
          onRestore={() => setEmailStatus(open, "New")}
        />
      )}
    </div>
  );
}

function SortTh({ k, def = -1, right, sort, onSort, className, children }: { k: SortKey; def?: 1 | -1; right?: boolean; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey, d?: 1 | -1) => void; className?: string; children: React.ReactNode }) {
  const active = sort.key === k;
  return (
    <th className={cx("whitespace-nowrap px-3 py-3 font-semibold", right && "text-right", className)}>
      <button onClick={() => onSort(k, def)} className={cx("inline-flex items-center gap-1 uppercase tracking-[0.08em] transition-colors hover:text-ink", right && "flex-row-reverse", active && "text-ink")}>
        {children}
        {active ? sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : <span className="w-[11px]" aria-hidden />}
      </button>
    </th>
  );
}

/** "Also Listed On: BizBuySell" — a scraped public listing matches this deal (±5% revenue / EBITDA, same state & sector). */
function AlsoListed({ e }: { e: EmailDealDTO }) {
  if (!e.alsoListedOn?.length) return null;
  return <span className="inline-flex shrink-0 items-center rounded border border-pos-line bg-pos-soft px-1.5 py-px text-[10.5px] font-medium leading-4 text-pos" title="A scraped public listing matches this deal">Also Listed On: {e.alsoListedOn.join(", ")}</span>;
}
function ReviewTag({ e }: { e: EmailDealDTO }) {
  const st = e.review?.status;
  if (!st || st === "New") return null;
  return <span className={cx("inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10.5px] font-medium leading-4", st === "Pass" ? "border-line bg-line-2 text-muted" : "border-accent-line bg-accent-soft text-accent-deep")}>{st}</span>;
}

function Money({ label, v }: { label: string; v: number | null }) {
  if (v == null) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-alabaster px-2 py-px text-[11.5px]">
      <span className="text-faint">{label}</span>
      <span className="num font-medium text-ink">{fmtMoney(v)}</span>
    </span>
  );
}

function StatusTag({ e }: { e: EmailDealDTO }) {
  if (e.status === "Promoted")
    return <span className="inline-flex items-center gap-1 rounded-full border border-pos-line bg-pos-soft px-2 py-px text-[11px] font-medium text-pos"><Check size={11} /> {e.promotedDealId ? "In pipeline" : "Added to CIM Tracker"}</span>;
  if (e.status === "Dismissed") return <span className="rounded-full border border-line bg-line-2 px-2 py-px text-[11px] text-muted">Dismissed</span>;
  if (!e.isDeal) return <span className="rounded-full border border-line bg-line-2 px-2 py-px text-[11px] text-muted" title={e.flagReason ?? undefined}>Not a deal</span>;
  return null;
}

function Actions({ e, busy, onPromote, onDismiss, onRestore, large }: { e: EmailDealDTO; busy: boolean; onPromote: () => void; onDismiss: () => void; onRestore: () => void; large?: boolean }) {
  const stop = (fn: () => void) => (ev: React.MouseEvent) => { ev.stopPropagation(); fn(); };
  if (e.status === "Promoted")
    return e.promotedDealId ? (
      <Link href={`/?deal=${e.promotedDealId}`} onClick={(ev) => ev.stopPropagation()} className="press inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-alabaster">
        Open in pipeline <ArrowUpRight size={13} />
      </Link>
    ) : null;
  if (e.status === "Dismissed")
    return <Button onClick={stop(onRestore)} disabled={busy}><Undo2 size={13} /> Restore</Button>;
  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" onClick={stop(onDismiss)} disabled={busy} className={cx(large && "h-9")}><MailX size={13} /> Dismiss</Button>
      <Button variant={e.isDeal && e.fitScore !== "Low Fit" ? "primary" : "secondary"} onClick={stop(onPromote)} disabled={busy} className={cx(large && "h-9 px-4")}>
        {busy ? <RefreshCw size={13} className="animate-spin" /> : <ArrowUpRight size={13} />} Promote to Pipeline
      </Button>
    </div>
  );
}

function EmailCard({ e, i, busy, leaving, onOpen, onPromote, onDismiss, onRestore }: { e: EmailDealDTO; i: number; busy: boolean; leaving: boolean; onOpen: () => void; onPromote: () => void; onDismiss: () => void; onRestore: () => void }) {
  const muted = !e.isDeal || e.status === "Dismissed";
  return (
    <article
      onClick={onOpen}
      className={cx("deal-card cursor-pointer rounded-xl border border-line bg-surface p-4 md:px-5", i < STAGGER_MAX && "rise", leaving && "leaving", muted && "bg-alabaster")}
      style={i < STAGGER_MAX ? ({ "--i": Math.min(i, 10) + 2 } as React.CSSProperties) : undefined}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {e.isDeal && <FitBadge fit={fitLabel(e)} />}
            <TypeBadge e={e} />
            <RepeatBadge e={e} />
            <StatusTag e={e} />
            {e.emailType === "INDIVIDUAL" && e.sector && e.sector !== "Other" && <span className="text-[11.5px] text-muted">{e.subVertical ?? e.sector}</span>}
          </div>
          <h3 className={cx("mt-1.5 text-[14.5px] font-medium leading-snug", muted ? "text-ink-2" : "text-ink")}>{e.extractedTitle ?? e.subject}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            <span className="font-medium text-ink-2">{e.brokerFirm ?? e.senderName ?? e.senderEmail}</span>
            <AlsoListed e={e} />
            <ReviewTag e={e} />
            {e.brokerFirm && e.senderName && <span>· {e.senderName}</span>}
            <span className="num">· {fmtDateTime(e.receivedAt)}</span>
            {e.attachments.length > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip size={11} />{e.attachments.length}</span>}
          </div>
          {e.emailType === "BULK_DEALBOOK" ? (
            <p className="mt-2 text-[12px] text-ink-2">
              <span className="num font-medium">{e.listingCount ? `${e.listingCount} listings` : "Multiple listings"}</span>
              {e.typeSummary && <span className="text-muted"> · {e.typeSummary}</span>}
            </p>
          ) : e.emailType === "NEWSLETTER" ? (
            e.typeSummary && <p className="mt-1.5 line-clamp-2 text-[12px] italic text-muted">{e.typeSummary}</p>
          ) : e.isDeal ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Money label="Revenue" v={e.revenue} />
              <Money label="EBITDA" v={e.ebitda} />
              {e.ebitda == null && <Money label="Cash flow" v={e.cashFlow} />}
              <Money label="Asking" v={e.askingPrice} />
              {e.geography && <span className="inline-flex items-center gap-1 text-[11.5px] text-muted"><MapPin size={11} /><LocationText text={e.geography} /></span>}
            </div>
          ) : (
            e.snippet && <p className="mt-1.5 line-clamp-1 text-[12px] text-faint">{e.snippet}</p>
          )}
        </div>
        <div className="shrink-0 md:pt-0.5">
          <Actions e={e} busy={busy} onPromote={onPromote} onDismiss={onDismiss} onRestore={onRestore} />
        </div>
      </div>
    </article>
  );
}

/** Individual Deal / Dealbook · N / Newsletter */
function TypeBadge({ e }: { e: EmailDealDTO }) {
  if (e.emailType === "BULK_DEALBOOK")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-accent-line bg-accent-soft px-1.5 py-px text-[10.5px] font-medium leading-4 text-accent-deep" title="Multi-listing blast — open for the itemized listings">
        <Layers size={10} /> Dealbook{e.listingCount ? ` · ${e.listingCount}` : ""}
      </span>
    );
  if (e.emailType === "NEWSLETTER")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line bg-line-2 px-1.5 py-px text-[10.5px] font-medium leading-4 text-muted">
        <Newspaper size={10} /> Newsletter
      </span>
    );
  return null;
}

/** "Re-sent ×2 · Dec 07" — later copies of the same deal folded into this row. */
function RepeatBadge({ e }: { e: EmailDealDTO }) {
  if (!e.repeatCount) return null;
  const when = e.lastRepeatAt ? fmtDate(e.lastRepeatAt).replace(/, \d{4}$/, "") : null;
  const later = e.lastRepeatAt != null && e.lastRepeatAt > e.receivedAt;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-1.5 py-px text-[10.5px] font-medium leading-4 text-ink-2"
      title={`${e.repeatCount + 1} emails about this deal (reminders, re-blasts or forwards) — shown once`}
    >
      <Repeat2 size={10} /> {later ? "Re-sent" : "Also sent"}
      {e.repeatCount > 1 ? ` ×${e.repeatCount}` : ""}
      {when ? ` · ${when}` : ""}
    </span>
  );
}

/** Right-aligned financial cell — "—" when the scanner extracted nothing. */
function MoneyCell({ v, sub }: { v: number | null; sub?: string }) {
  return (
    <td className="num px-3 py-3 text-right align-middle">
      <div className={cx("text-[13px] font-medium", v == null ? "text-faint" : "text-ink")}>{v == null ? "—" : fmtMoney(v)}</div>
      {sub && <div className="mt-0.5 text-[10.5px] text-faint">{sub}</div>}
    </td>
  );
}

function EmailRow({ e, i, selected, busy, leaving, onOpen, onPromote, onDismiss, onRestore }: { e: EmailDealDTO; i: number; selected: boolean; busy: boolean; leaving: boolean; onOpen: () => void; onPromote: () => void; onDismiss: () => void; onRestore: () => void }) {
  const muted = !e.isDeal || e.status === "Dismissed";
  const title = e.extractedTitle ?? e.subject;
  const sector = e.sector && e.sector !== "Other" ? [e.sector, e.subVertical].filter(Boolean).join(" · ") : e.subVertical;
  const domain = e.senderEmail?.split("@")[1]?.toLowerCase();
  const who = e.brokerFirm ?? e.senderName ?? domain ?? e.senderEmail ?? "Unknown sender";
  const whoSub = e.brokerFirm ? e.senderName ?? e.senderEmail : e.senderName ? domain ?? e.senderEmail : null;
  const ebitdaFromCashFlow = e.ebitda == null && e.cashFlow != null;
  const stop = (fn: () => void) => (ev: React.MouseEvent) => { ev.stopPropagation(); fn(); };
  return (
    <tr
      onClick={onOpen}
      data-selected={selected}
      className={cx("deal-row group cursor-pointer border-b border-line-2 last:border-b-0", i < STAGGER_MAX && "rise", selected ? "bg-accent-soft" : "hover:bg-alabaster", leaving && "leaving", muted && "text-muted")}
      style={i < STAGGER_MAX ? ({ "--i": Math.min(i, 12) + 2 } as React.CSSProperties) : undefined}
    >
      <td className="px-3 py-3 align-middle">
        <div className="num whitespace-nowrap text-[12.5px] text-ink-2">{fmtDate(e.receivedAt).replace(/, \d{4}$/, "")}</div>
        <div className="num mt-0.5 whitespace-nowrap text-[11px] text-faint">{new Date(e.receivedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</div>
      </td>
      <td className="px-3 py-3 align-middle">
        {e.isDeal ? <FitBadge fit={fitLabel(e)} /> : <span className="inline-flex whitespace-nowrap rounded-full border border-dashed border-line px-2 py-px text-[11px] text-faint" title={e.flagReason ?? undefined}>{e.emailType === "NEWSLETTER" ? "Newsletter" : "Non-deal"}</span>}
      </td>
      <td className="max-w-0 px-3 py-3 align-middle">
        <div className={cx("line-clamp-2 text-[13.5px] font-medium leading-snug", muted ? "text-ink-2" : "text-ink")} title={e.subject}>{title}</div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5">
          <TypeBadge e={e} />
          <RepeatBadge e={e} />
          <AlsoListed e={e} />
          <ReviewTag e={e} />
          {e.emailType === "BULK_DEALBOOK" || e.emailType === "NEWSLETTER" ? null : sector ? (
            <span className="inline-flex max-w-full items-center truncate rounded border border-line bg-alabaster px-1.5 py-px text-[10.5px] font-medium leading-4 text-ink-2" title={sector}>{sector}</span>
          ) : (
            !e.isDeal && e.snippet && <span className="truncate text-[11.5px] text-faint">{e.snippet}</span>
          )}
          {e.attachments.length > 0 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted" title={e.attachments.join(", ")}><Paperclip size={11} />{e.attachments.length}</span>
          )}
          {e.isDeal && e.geography && <span className="inline-flex min-w-0 items-center gap-0.5 truncate text-[11px] text-faint"><MapPin size={10} className="shrink-0" /><LocationText text={e.geography} /></span>}
        </div>
      </td>
      <td className="max-w-0 px-3 py-3 align-middle">
        <div className="truncate text-[12.5px] font-medium text-ink-2" title={who}>{who}</div>
        {whoSub && <div className="mt-0.5 truncate text-[11px] text-faint" title={e.senderEmail ?? undefined}>{whoSub}</div>}
      </td>
      {e.emailType === "BULK_DEALBOOK" ? (
        // a dealbook's figures belong to its listings (in the drawer) — not one row's Revenue / EBITDA / Asking
        <td colSpan={3} className="max-w-0 px-3 py-3 text-right align-middle">
          <div className="num text-[13px] font-medium text-ink">{e.listingCount ? `${e.listingCount} listings` : "Multiple listings"}</div>
          <div className="mt-0.5 truncate text-[10.5px] text-faint" title={e.typeSummary ?? undefined}>{e.typeSummary ?? "Open for the itemized list"}</div>
        </td>
      ) : e.emailType === "NEWSLETTER" ? (
        <td colSpan={3} className="max-w-0 px-3 py-3 text-right align-middle">
          <div className="truncate text-[11.5px] italic text-muted" title={e.typeSummary ?? undefined}>{e.typeSummary ?? "Market update"}</div>
        </td>
      ) : (
        <>
          <MoneyCell v={e.revenue} />
          <MoneyCell v={ebitdaFromCashFlow ? e.cashFlow : e.ebitda} sub={ebitdaFromCashFlow ? "cash flow" : undefined} />
          <MoneyCell v={e.askingPrice} />
        </>
      )}
      <td className="px-3 py-3 align-middle" onClick={(ev) => ev.stopPropagation()}>
        <div className="flex items-center justify-end gap-1.5">
          {e.status === "Promoted" ? (
            <>
              <StatusTag e={e} />
              {e.promotedDealId && (
                <Link href={`/?deal=${e.promotedDealId}`} className="press inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[11.5px] font-medium text-ink hover:bg-alabaster">
                  Open <ArrowUpRight size={12} />
                </Link>
              )}
            </>
          ) : e.status === "Dismissed" ? (
            <>
              <StatusTag e={e} />
              <Button onClick={stop(onRestore)} disabled={busy} className="h-7 px-2 text-[11.5px]"><Undo2 size={12} /> Restore</Button>
            </>
          ) : (
            <>
              <button type="button" onClick={stop(onOpen)} title="View email" aria-label="View email" className="press inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-line-2 hover:text-ink"><Eye size={14} /></button>
              <button type="button" onClick={stop(onDismiss)} disabled={busy} title="Dismiss" aria-label="Dismiss" className="press inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-line-2 hover:text-ink disabled:opacity-60"><MailX size={14} /></button>
              <Button variant={isRelevant(e) ? "primary" : "secondary"} onClick={stop(onPromote)} disabled={busy} className="h-7 px-2.5 text-[11.5px]">
                {busy ? <RefreshCw size={12} className="animate-spin" /> : <ArrowUpRight size={12} />} Promote
              </Button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function FilterLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">{children}</div>;
}

function Empty({ view, connected, scanned, filtered }: { view: View; connected: boolean; scanned: boolean; filtered: boolean }) {
  const text = !connected
    ? "Connect the acquisitions mailbox (IMAP_HOST, IMAP_USER, IMAP_PASS in Vercel) to start scanning broker emails."
    : !scanned
      ? "Nothing scanned yet — click Scan Inbox Now to pull the last 7 days of email."
      : filtered
        ? "No emails match these filters. Try widening the date range or clearing a filter."
        : view === "relevant"
        ? "No new Strong or Partial Fit teasers. Check All Scanned for everything the scanner read."
        : view === "Promoted"
          ? "Nothing promoted yet."
          : view === "Dismissed"
            ? "Nothing dismissed."
            : "No emails match this search.";
  return (
    <div className="rise flex flex-col items-center rounded-xl border border-dashed border-line bg-surface px-6 py-14 text-center">
      <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent-deep">{connected ? <Inbox size={18} /> : <Mail size={18} />}</span>
      <p className="max-w-[420px] text-[13px] text-muted">{text}</p>
    </div>
  );
}

function ReviewPanel({ e, onSaved }: { e: EmailDealDTO; onSaved: (id: string, r: NonNullable<EmailDealDTO["review"]>) => void }) {
  const [status, setStatus] = useState(e.review?.status ?? "New");
  const [notes, setNotes] = useState(e.review?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const save = async (patch: { reviewStatus?: string; teamNotes?: string }) => {
    setSaving(true);
    const res = await fetch(`/api/email-deals/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    setSaving(false);
    if (!res.ok) { toast("Couldn't save", { tone: "error" }); return; }
    onSaved(e.id, await res.json());
    toast(patch.reviewStatus ? `Status → ${patch.reviewStatus}` : "Notes saved", { tone: "success", ms: 1800 });
  };
  return (
    <section className="mb-5 rounded-lg border border-line bg-alabaster/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">Team review</h3>
        <select
          value={status}
          aria-label="Review status"
          onChange={(ev) => { setStatus(ev.target.value); void save({ reviewStatus: ev.target.value }); }}
          className="h-8 rounded-md border border-line bg-surface px-2 text-[12px] outline-none focus:border-accent"
        >
          {REVIEW_STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      <textarea
        value={notes}
        onChange={(ev) => setNotes(ev.target.value)}
        onBlur={() => notes !== (e.review?.notes ?? "") && save({ teamNotes: notes })}
        rows={3}
        placeholder="Team notes — visible to everyone, saved when you click away"
        className="mt-2.5 w-full resize-y rounded-md border border-line bg-surface px-2.5 py-2 text-[12.5px] outline-none focus:border-accent"
      />
      <div className="mt-1 flex items-center justify-between text-[11px] text-faint">
        <span>{e.review?.by ? `Last edit by ${e.review.by}${e.review.at ? ` · ${fmtDateTime(e.review.at)}` : ""}` : "No notes yet"}</span>
        {saving && <span className="inline-flex items-center gap-1"><RefreshCw size={10} className="animate-spin" /> Saving…</span>}
      </div>
    </section>
  );
}

function Preview({ e, busy, onClose, onReview, onPromote, onDismiss, onRestore }: { e: EmailDealDTO; busy: boolean; onClose: () => void; onReview: (id: string, r: NonNullable<EmailDealDTO["review"]>) => void; onPromote: () => void; onDismiss: () => void; onRestore: () => void }) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => { setClosing(true); setTimeout(onClose, 260); }, [onClose]);
  // The list payload leaves bodies out — fetch this one's full text when the drawer opens.
  type Detail = { id: string; text: string | null; digest: EmailDealDTO["digest"] };
  const [body, setBody] = useState<Detail | null>(e.bodyText !== undefined ? { id: e.id, text: e.bodyText, digest: e.digest ?? null } : null);
  useEffect(() => {
    if (e.bodyText !== undefined && e.digest !== undefined) { setBody({ id: e.id, text: e.bodyText, digest: e.digest }); return; }
    let live = true;
    fetch(`/api/email-deals/${e.id}`)
      .then((r) => (r.ok ? (r.json() as Promise<EmailDealDTO>) : null))
      .then((full) => live && setBody({ id: e.id, text: full?.bodyText ?? null, digest: full?.digest ?? null }))
      .catch(() => live && setBody({ id: e.id, text: null, digest: null }));
    return () => { live = false; };
  }, [e.id, e.bodyText, e.digest]);
  const bodyText = body?.id === e.id ? body.text : undefined;
  const digest = body?.id === e.id ? body.digest : null;
  useEffect(() => {
    const k = (ev: KeyboardEvent) => ev.key === "Escape" && close();
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [close]);

  const facts: [string, string | null][] = [
    ["Revenue", e.revenue != null ? fmtMoney(e.revenue) : null],
    ["EBITDA", e.ebitda != null ? fmtMoney(e.ebitda) : null],
    ["Cash flow", e.cashFlow != null ? fmtMoney(e.cashFlow) : null],
    ["Asking price", e.askingPrice != null ? fmtMoney(e.askingPrice) : null],
    ["Location", e.geography],
    ["Sector", e.sector && e.sector !== "Other" ? [e.sector, e.subVertical].filter(Boolean).join(" · ") : e.subVertical],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch">
      <div className={cx("absolute inset-0 bg-scrim backdrop-blur-[2px]", closing ? "fade-out" : "fade-in")} onClick={close} />
      <aside role="dialog" aria-modal="true" aria-label={e.subject} className={cx("relative flex h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-[0_-24px_64px_-24px_rgba(15,23,42,0.45)] md:h-full md:w-[680px] md:max-w-[94vw] md:rounded-none md:border-l md:border-line", closing ? "drawer-out" : "drawer-in")}>
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line md:hidden" aria-hidden />
        <div className="border-b border-line px-5 pb-4 pt-3 md:px-7 md:pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {e.isDeal && <FitBadge fit={fitLabel(e)} size="md" />}
                <TypeBadge e={e} />
                <RepeatBadge e={e} />
                <AlsoListed e={e} />
                <StatusTag e={e} />
              </div>
              <h2 className="mt-2 font-serif text-[21px] font-medium leading-tight text-ink">{e.extractedTitle ?? e.subject}</h2>
            </div>
            <button onClick={close} aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-line-2 hover:text-ink"><X size={18} /></button>
          </div>
          <div className="mt-4"><Actions e={e} busy={busy} onPromote={onPromote} onDismiss={onDismiss} onRestore={onRestore} large /></div>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-5 md:px-7">
          {e.emailType === "BULK_DEALBOOK" && (
            <section className="mb-5">
              <h3 className="mb-1.5 flex items-baseline justify-between text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">
                <span>{e.listingCount ? `${e.listingCount} listings in this dealbook` : "Listings in this dealbook"}</span>
                {e.typeSummary && <span className="font-medium normal-case tracking-normal text-faint">{e.typeSummary}</span>}
              </h3>
              {digest?.items?.length ? (
                <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
                  <table className="w-full min-w-[520px] border-collapse text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-line bg-alabaster text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
                        <th className="px-3 py-2 font-semibold">Listing</th>
                        <th className="w-[84px] px-3 py-2 text-right font-semibold">Revenue</th>
                        <th className="w-[84px] px-3 py-2 text-right font-semibold">EBITDA / CF</th>
                        <th className="w-[84px] px-3 py-2 text-right font-semibold">Asking</th>
                      </tr>
                    </thead>
                    <tbody>
                      {digest.items.map((it, k) => (
                        <tr key={k} className="border-b border-line-2 align-top last:border-b-0">
                          <td className="px-3 py-2">
                            <div className="font-medium leading-snug text-ink">{it.title}</div>
                            {(it.location || it.sector) && <div className="mt-0.5 text-[11px] text-faint">{[it.sector, it.location].filter(Boolean).join(" · ")}</div>}
                          </td>
                          <td className={cx("num px-3 py-2 text-right", it.revenue == null && "text-faint")}>{it.revenue == null ? "—" : fmtMoney(it.revenue)}</td>
                          <td className={cx("num px-3 py-2 text-right", it.ebitda == null && it.cashFlow == null && "text-faint")}>
                            {it.ebitda != null ? fmtMoney(it.ebitda) : it.cashFlow != null ? <>{fmtMoney(it.cashFlow)} <span className="text-[10px] text-faint">CF</span></> : "—"}
                          </td>
                          <td className={cx("num px-3 py-2 text-right", it.askingPrice == null && "text-faint")}>{it.askingPrice == null ? "—" : fmtMoney(it.askingPrice)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[12px] text-faint">{bodyText === undefined ? "Loading listings…" : "The listings couldn't be itemized automatically — see the email below."}</p>
              )}
            </section>
          )}

          {e.emailType === "NEWSLETTER" && (digest?.highlights?.length ?? 0) > 0 && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">Highlights</h3>
              <ul className="space-y-1 text-[12.5px] text-ink-2">
                {digest!.highlights!.map((h) => <li key={h} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />{h}</li>)}
              </ul>
            </section>
          )}

          {e.isDeal && e.emailType !== "BULK_DEALBOOK" && (
            <section className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
              {facts.map(([k, v]) => (
                <div key={k} className="bg-surface px-3.5 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.1em] text-faint">{k}</div>
                  <div className={cx("num mt-0.5 text-[13.5px]", v ? "font-medium text-ink" : "text-faint")}>{v ?? "—"}</div>
                </div>
              ))}
            </section>
          )}

          {e.isDeal && (
            <ReviewPanel e={e} onSaved={onReview} />
          )}

          {e.isDeal && e.emailType !== "BULK_DEALBOOK" && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">Check other marketplaces</h3>
              {e.alsoListedOn?.length ? <p className="mb-1.5 text-[12px] text-pos">Also listed on {e.alsoListedOn.join(", ")} (matched ±5% revenue / EBITDA, state, sector).</p> : null}
              <div className="flex flex-wrap gap-1.5">
                {searchLinks({ title: e.extractedTitle ?? e.subject, sector: e.sector, state: stateOfLocation(e.geography) }).map((l) => (
                  <a key={l.label} href={l.href} target="_blank" rel="noreferrer" className="press inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[11.5px] font-medium text-ink hover:bg-alabaster">{l.label} <ExternalLink size={11} /></a>
                ))}
              </div>
            </section>
          )}

          {e.isDeal && e.fitRationale.length > 0 && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">Why {e.fitScore}</h3>
              <ul className="space-y-1 text-[12.5px] text-ink-2">
                {e.fitRationale.map((r) => <li key={r} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />{r}</li>)}
              </ul>
            </section>
          )}

          <section className="rounded-lg border border-line">
            <div className="space-y-0.5 border-b border-line bg-alabaster px-4 py-3 text-[12px]">
              <div className="font-medium text-ink">{e.subject}</div>
              <div className="text-muted">
                From <span className="text-ink-2">{e.senderName ?? e.senderEmail}</span>
                {e.senderName && e.senderEmail && <> &lt;<a href={`mailto:${e.senderEmail}`} className="text-accent-deep hover:underline">{e.senderEmail}</a>&gt;</>}
              </div>
              <div className="num text-muted">{fmtDateTime(e.receivedAt)}</div>
              {e.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {e.attachments.map((a) => <span key={a} className="inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-px text-[11px] text-ink-2"><Paperclip size={10} />{a}</span>)}
                </div>
              )}
            </div>
            <div className="whitespace-pre-wrap break-words px-4 py-4 text-[13px] leading-[1.65] text-ink-2">
              {bodyText === undefined ? (
                <>
                  {e.snippet}
                  <div className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-faint"><RefreshCw size={11} className="animate-spin" /> Loading full email…</div>
                </>
              ) : (
                <>
                  {bodyText ?? e.snippet ?? <span className="text-faint">No readable text in this email.</span>}
                  {!bodyText && e.snippet && <div className="mt-3 text-[11.5px] text-faint">Only a snippet was kept for this email.</div>}
                </>
              )}
            </div>
          </section>

          {e.flagReason && <p className="mt-3 flex items-start gap-1.5 text-[11.5px] text-faint"><RotateCcw size={11} className="mt-[3px] shrink-0" />Scanner: {e.flagReason}</p>}
        </div>
      </aside>
    </div>
  );
}
