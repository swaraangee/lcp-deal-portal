"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ClipboardPaste, SlidersHorizontal, Search, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { CORE_STATES, EBITDA_MAX, EBITDA_MIN, ebitdaMargin, FEED_TIERS, LISTING_STATUSES, MARGIN_TARGET, SPOKEN_FOR, type Taxonomy, STATUSES, withinRadius } from "@/lib/criteria";
import { cx, fmtDate, fmtDateTime, fmtDrive, fmtMoney, fmtMultiple, fmtPct, multiple, relativeDay } from "@/lib/format";
import { Button, CimCheck, FitBadge, MultiSelect, PageHeader, Segmented, Toggle, toast, useClickOutside, type Option } from "../ui";
import { DealDrawer } from "./DealDrawer";
import { QuickImport } from "./QuickImport";
import { RefreshButton } from "./RefreshButton";
import { OriginControl, useOrigin, type DriveView } from "./Origin";

export interface SourceLite {
  id: string;
  name: string;
  feedTier: string;
  fitTier: string;
  isGated: boolean;
  url: string | null;
}
export interface ContactLite {
  id: string;
  name: string;
  firm: string;
  existingRelationship: boolean;
}

/** The team's CIM Tracker (Google Sheet) — deals are copied there by hand, then ticked off here. */
export const CIM_TRACKER_URL = "https://docs.google.com/spreadsheets/d/1mGSIG9G-25BnHN0QrFDqwrLgdAePKtvpYQv3moLk5ok/edit?usp=sharing";

type DateRange = "today" | "7d" | "30d" | "quarter" | "all" | "custom";
type FitView = "priority" | "strong" | "all" | "out";
type CimView = "active" | "moved" | "all";
type SortKey = "fit" | "date" | "revenue" | "ebitda" | "asking" | "drive" | "status";

const FIT_RANK: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Out of Box": 2 };
const DATE_LABEL: Record<DateRange, string> = { today: "Today", "7d": "Last 7 Days", "30d": "Last 30 Days", quarter: "This Quarter", all: "All Time", custom: "Custom Range" };
const LEAVE_MS = 380;

export function Pipeline(props: {
  initialDeals: DealDTO[];
  sources: SourceLite[];
  contacts: ContactLite[];
  lastRefreshed: string | null;
  initialQuery: string;
  initialImportSource: string | null;
  initialOpenId: string | null;
  currentUser: string;
  taxonomy: Taxonomy;
}) {
  const [deals, setDeals] = useState(props.initialDeals);
  const [lastRefreshed, setLastRefreshed] = useState(props.lastRefreshed);
  const [openId, setOpenId] = useState<string | null>(props.initialOpenId);
  const [importOpen, setImportOpen] = useState(Boolean(props.initialImportSource));
  // Filter panel: collapsed by default, the user's open / closed choice persisted (see FILTERS_KEY)
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersSettled, setFiltersSettled] = useState(false); // reveal finished → let dropdowns overflow the panel
  /** Rows playing their exit animation after a CIM tick — still rendered until it finishes. */
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const [q, setQ] = useState(props.initialQuery);
  const [cimView, setCimView] = useState<CimView>("active");
  const [date, setDate] = useState<DateRange>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [firms, setFirms] = useState<string[]>([]);
  const [sectors, setSectors] = useState<string[]>([]);
  const [srcSel, setSrcSel] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [fitView, setFitView] = useState<FitView>("priority");
  const [tEbitda, setTEbitda] = useState(false);
  const [tMargin, setTMargin] = useState(false);
  const [t60, setT60] = useState(false);
  const [tRadius, setTRadius] = useState(false);
  const [tOutside, setTOutside] = useState(false);
  const [hideSpoken, setHideSpoken] = useState(true);
  const [listingSel, setListingSel] = useState<string[]>([]);
  const [tStates, setTStates] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "fit", dir: 1 });
  const origin = useOrigin(deals);
  const drive = origin.driveFor;

  const reload = useCallback(async () => {
    const res = await fetch("/api/deals", { cache: "no-store" });
    if (res.ok) setDeals(await res.json());
  }, []);

  // Remote team: pick up teammates' status / CIM changes without a manual reload.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void reload();
    };
    const t = setInterval(tick, 45_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload]);

  const upsert = useCallback((d: DealDTO) => setDeals((ds) => (ds.some((x) => x.id === d.id) ? ds.map((x) => (x.id === d.id ? d : x)) : [d, ...ds])), []);

  // ── Filter option lists (dynamic from DB) ────────────────────────────────
  const firmOptions: Option[] = useMemo(() => {
    const counts = new Map<string, number>();
    deals.forEach((d) => d.brokerFirm && counts.set(d.brokerFirm, (counts.get(d.brokerFirm) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([f, n]) => ({ value: f, label: f, count: n }));
  }, [deals]);

  const sectorOptions: Option[] = useMemo(
    () =>
      props.taxonomy.sectors.flatMap((s) => [
        { value: `S:${s.name}`, label: `All ${s.name}`, group: s.name, count: deals.filter((d) => d.sector === s.name).length },
        ...s.segments.map((v) => ({ value: `V:${v.name}`, label: v.name, group: s.name, indent: true, count: deals.filter((d) => d.subVertical === v.name).length })),
      ]),
    [deals, props.taxonomy],
  );

  const sourceOptions: Option[] = useMemo(() => {
    const used = new Map<string, number>();
    deals.forEach((d) => d.sourcePlatform && used.set(d.sourcePlatform, (used.get(d.sourcePlatform) ?? 0) + 1));
    return [
      ...FEED_TIERS.map((t) => ({ value: `T:${t}`, label: t, group: "LCP Fit Tier", count: deals.filter((d) => d.sourceFeedTier === t).length })),
      ...[...used.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([p, n]) => ({ value: `P:${p}`, label: p, group: "Platform", count: n })),
    ];
  }, [deals]);

  const statusOptions: Option[] = STATUSES.map((s) => ({ value: s, label: s, count: deals.filter((d) => d.status === s).length }));
  const listingOptions: Option[] = LISTING_STATUSES.map((s) => ({ value: s, label: s, count: deals.filter((d) => d.listingStatus === s).length }));

  // ── Filtering ────────────────────────────────────────────────────────────
  const dateFiltered = useMemo(() => {
    const now = new Date();
    const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let lo = -Infinity;
    let hi = Infinity;
    if (date === "today") lo = sod;
    if (date === "7d") lo = sod - 6 * 86_400_000;
    if (date === "30d") lo = sod - 29 * 86_400_000;
    if (date === "quarter") lo = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1).getTime();
    if (date === "custom") {
      if (from) lo = new Date(`${from}T00:00:00`).getTime();
      if (to) hi = new Date(`${to}T23:59:59`).getTime();
    }
    return deals.filter((d) => {
      const t = new Date(d.dateAdded).getTime();
      return t >= lo && t <= hi;
    });
  }, [deals, date, from, to]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return dateFiltered.filter((d) => {
      if (!leaving.has(d.id)) {
        if (cimView === "active" && d.movedToCimTracker) return false;
        if (cimView === "moved" && !d.movedToCimTracker) return false;
      }
      if (fitView === "priority" && d.fitBadge === "Out of Box") return false;
      if (fitView === "strong" && d.fitBadge !== "Strong Fit") return false;
      if (fitView === "out" && d.fitBadge !== "Out of Box") return false;
      if (firms.length && !firms.includes(d.brokerFirm ?? "")) return false;
      if (sectors.length && !sectors.some((s) => (s.startsWith("S:") ? d.sector === s.slice(2) : d.subVertical === s.slice(2)))) return false;
      if (srcSel.length && !srcSel.some((s) => (s.startsWith("T:") ? d.sourceFeedTier === s.slice(2) : d.sourcePlatform === s.slice(2)))) return false;
      if (statuses.length && !statuses.includes(d.status)) return false;
      if (listingSel.length) {
        if (!listingSel.includes(d.listingStatus)) return false;
      } else if (hideSpoken && SPOKEN_FOR.includes(d.listingStatus)) return false;
      if (tEbitda && !(d.ebitda != null && d.ebitda >= EBITDA_MIN && d.ebitda <= EBITDA_MAX)) return false;
      if (tMargin && !((ebitdaMargin(d.revenue, d.ebitda) ?? -1) >= MARGIN_TARGET)) return false;
      if (t60 && !((drive(d).minutes ?? Infinity) <= 60)) return false;
      if (tRadius && withinRadius(d.driveMinutes, d.driveMiles) !== true) return false;
      if (tOutside && withinRadius(d.driveMinutes, d.driveMiles) !== false) return false;
      if (tStates && !(CORE_STATES as readonly string[]).includes(d.state ?? "")) return false;
      if (needle) {
        const hay = [d.title, d.summary, d.brokerFirm, d.contactName, d.email, d.city, d.state, d.zip, d.locationText, d.sector, d.subVertical, d.sourcePlatform, d.notes].join(" ").toLowerCase();
        if (!needle.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }, [dateFiltered, q, cimView, leaving, fitView, firms, sectors, srcSel, statuses, tEbitda, tMargin, t60, tRadius, tOutside, tStates, hideSpoken, listingSel, drive]);

  const sorted = useMemo(() => {
    const val = (d: DealDTO): number | null => {
      switch (sort.key) {
        case "date": return new Date(d.dateAdded).getTime();
        case "revenue": return d.revenue;
        case "ebitda": return d.ebitda;
        case "asking": return d.askingPrice;
        case "drive": return drive(d).minutes;
        case "status": return STATUSES.indexOf(d.status as (typeof STATUSES)[number]);
        default: return FIT_RANK[d.fitBadge] ?? 3;
      }
    };
    return [...filtered].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va == null && vb == null) return +new Date(b.dateAdded) - +new Date(a.dateAdded);
      if (va == null) return 1; // nulls last regardless of direction
      if (vb == null) return -1;
      if (va !== vb) return (va - vb) * sort.dir;
      return +new Date(b.dateAdded) - +new Date(a.dateAdded);
    });
  }, [filtered, sort, drive]);

  const stats = useMemo(() => {
    const visible = sorted.filter((d) => !leaving.has(d.id));
    return {
      inView: visible.length,
      strong: visible.filter((d) => d.fitBadge === "Strong Fit").length,
      active: visible.filter((d) => d.status === "NDA Sent" || d.status === "CIM Received").length,
      within60: visible.filter((d) => (drive(d).minutes ?? Infinity) <= 60).length,
      moved: deals.filter((d) => d.movedToCimTracker).length,
      unmoved: deals.filter((d) => !d.movedToCimTracker).length,
      hidden: dateFiltered.filter((d) => d.fitBadge === "Out of Box").length,
      spoken: dateFiltered.filter((d) => SPOKEN_FOR.includes(d.listingStatus) && (fitView === "all" || d.fitBadge !== "Out of Box")).length,
      movedInRange: dateFiltered.filter((d) => d.movedToCimTracker).length,
    };
  }, [sorted, leaving, deals, dateFiltered, fitView, drive]);

  const criteriaCount = [tEbitda, tMargin, t60, tRadius, tOutside, tStates].filter(Boolean).length;
  const secondaryCount = (date !== "all" ? 1 : 0) + firms.length + sectors.length + srcSel.length + statuses.length + listingSel.length + criteriaCount + (fitView !== "priority" ? 1 : 0) + (hideSpoken ? 0 : 1);
  const anyFilter = q || cimView !== "active" || secondaryCount > 0;
  const clearAll = () => {
    setQ(""); setCimView("active"); setDate("all"); setFrom(""); setTo(""); setFirms([]); setSectors([]); setSrcSel([]); setStatuses([]);
    setTEbitda(false); setTMargin(false); setT60(false); setTRadius(false); setTOutside(false); setTStates(false); setHideSpoken(true); setListingSel([]); setFitView("priority");
  };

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

  const patchDeal = useCallback(
    async (id: string, patch: Record<string, unknown>): Promise<DealDTO | string> => {
      const res = await fetch(`/api/deals/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (body as { error?: string }).error ?? `Save failed (${res.status})`;
        toast(msg, { tone: "error" });
        return msg;
      }
      upsert(body as DealDTO);
      return body as DealDTO;
    },
    [upsert],
  );

  /** Ticks / unticks "Moved to CIM Tracker" with an optimistic update, exit animation and Undo. */
  const setMoved = useCallback(
    async (d: DealDTO, moved: boolean, opts: { silent?: boolean } = {}) => {
      const leavesView = (cimView === "active" && moved) || (cimView === "moved" && !moved);
      if (leavesView && d.id !== openId) {
        setLeaving((s) => new Set(s).add(d.id));
        setTimeout(() => setLeaving((s) => {
          const n = new Set(s);
          n.delete(d.id);
          return n;
        }), LEAVE_MS);
      }
      upsert({ ...d, movedToCimTracker: moved });
      const r = await patchDeal(d.id, { movedToCimTracker: moved });
      if (typeof r === "string") {
        upsert(d); // revert
        return;
      }
      if (!opts.silent)
        toast(moved ? `Moved to CIM Tracker · ${d.title}` : `Back in the active pipeline · ${d.title}`, {
          tone: "success",
          action: { label: "Undo", run: () => void setMoved({ ...d, movedToCimTracker: moved }, !moved, { silent: true }) },
        });
    },
    [cimView, openId, upsert, patchDeal],
  );

  const setStatus = useCallback(
    async (d: DealDTO, s: string) => {
      const r = await patchDeal(d.id, { status: s });
      if (typeof r !== "string") toast(`Status → ${s}`, { tone: "success", ms: 2200 });
    },
    [patchDeal],
  );

  const open = deals.find((d) => d.id === openId) ?? null;
  const headerSort = (key: SortKey, defDir: 1 | -1 = -1) => () => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: defDir }));
  const sortProps = (key: SortKey, defDir: 1 | -1 = -1) => ({ onClick: headerSort(key, defDir), active: sort.key === key, dir: sort.dir });
  const driveLabel = origin.isCustom ? `Drive · ${origin.label}` : "Location · Drive";

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Deal Pipeline"
        subtitle={
          <span className="num">
            Lower-middle-market opportunities scored against the LCP 2026 mandate
            <span className="hidden sm:inline"> · </span>
            <br className="sm:hidden" />
            Last refreshed <span className="font-medium text-ink-2">{lastRefreshed ? fmtDateTime(lastRefreshed) : "never — click Refresh Deal Feed"}</span>
          </span>
        }
        right={
          <>
            <Button onClick={() => setImportOpen(true)}>
              <ClipboardPaste size={14} /> Quick Import
            </Button>
            <RefreshButton
              onDone={async (finishedAt) => {
                setLastRefreshed(finishedAt);
                await reload();
              }}
            />
          </>
        }
      />

      {/* ── KPI cards ── */}
      <div className="grid grid-cols-2 gap-3 border-b border-line bg-alabaster px-4 py-4 sm:grid-cols-3 md:px-8 lg:grid-cols-5">
        <Stat i={0} label={cimView === "moved" ? "Moved deals in view" : "Deals in view"} value={stats.inView} />
        <Stat i={1} label="Strong Fit" value={stats.strong} accent />
        <Stat i={2} label="NDA / CIM in progress" value={stats.active} />
        <Stat i={3} label={`Within 60 min of ${origin.isCustom ? origin.label : "HQ"}`} value={stats.within60} />
        <Stat i={4} label="Moved to CIM Tracker" value={stats.moved} onClick={() => setCimView(cimView === "moved" ? "active" : "moved")} active={cimView === "moved"} />
      </div>

      {/* ── Toolbar: search + view + Filters toggle; the full filter panel collapses beneath it ── */}
      <div className="rise z-30 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:sticky md:top-0 md:px-8" style={{ "--i": 3 } as React.CSSProperties}>
        <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
          <div className="relative w-full sm:w-auto">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search deals, brokers, locations…"
              className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-7 text-[12px] outline-none transition-colors placeholder:text-faint focus:border-accent sm:w-[260px] lg:w-[300px]"
            />
            {q && (
              <button className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink" onClick={() => setQ("")} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>
          <Segmented<CimView>
            value={cimView}
            onChange={setCimView}
            options={[
              ["active", <>Active <Count n={stats.unmoved} /></>],
              ["moved", <>Moved to CIM <Count n={stats.moved} /></>],
              ["all", "All"],
            ]}
          />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {anyFilter ? (
              <button onClick={clearAll} className="fade-in px-1 text-[12px] font-medium text-muted underline-offset-2 transition-colors hover:text-ink hover:underline">
                Reset
              </button>
            ) : null}
            <button
              type="button"
              onClick={toggleFilters}
              aria-expanded={filtersOpen}
              aria-controls="pipeline-filters"
              className={cx(
                "press flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors",
                filtersOpen || secondaryCount ? "border-accent-line bg-accent-soft text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
              )}
            >
              <SlidersHorizontal size={13} className={secondaryCount ? "text-accent-deep" : "text-muted"} />
              Filters
              {secondaryCount > 0 && (
                <span className="num inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10.5px] font-semibold leading-none text-on-accent" aria-label={`${secondaryCount} active`}>
                  {secondaryCount}
                </span>
              )}
              <ChevronDown size={13} className={cx("text-muted transition-transform duration-300 ease-spring", filtersOpen && "rotate-180")} />
            </button>
          </div>
        </div>

        {/* grid-rows 0fr → 1fr animates to the panel's natural height */}
        <div
          id="pipeline-filters"
          className={cx("grid transition-[grid-template-rows,opacity] duration-300 ease-spring", filtersOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
          onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "grid-template-rows" && setFiltersSettled(filtersOpen)}
        >
          <div className={cx("min-h-0", !(filtersOpen && filtersSettled) && "overflow-hidden")} inert={!filtersOpen}>
            <div className="mt-3 grid gap-x-3 gap-y-2.5 rounded-lg border border-line bg-alabaster/60 p-3 md:grid-cols-[92px_minmax(0,1fr)] md:items-center">
              <FilterLabel>Refine</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <DateFilter value={date} onChange={setDate} from={from} to={to} setFrom={setFrom} setTo={setTo} />
                <MultiSelect label="Broker Firm" options={firmOptions} value={firms} onChange={setFirms} width={300} />
                <MultiSelect label="Sector" options={sectorOptions} value={sectors} onChange={setSectors} width={300} />
                <MultiSelect label="Source" options={sourceOptions} value={srcSel} onChange={setSrcSel} width={300} />
                <MultiSelect label="Status" options={statusOptions} value={statuses} onChange={setStatuses} searchable={false} width={220} />
                <MultiSelect label="Listing" options={listingOptions} value={listingSel} onChange={setListingSel} searchable={false} width={230} />
                <OriginControl o={origin} />
              </div>
              <span className="h-px bg-line md:col-span-2" aria-hidden />
              <FilterLabel>Mandate fit</FilterLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<FitView>
                  value={fitView}
                  onChange={setFitView}
                  options={[
                    ["priority", "Strong + Partial"],
                    ["strong", "Strong Fit"],
                    ["all", "All fits"],
                    ["out", "Out of Box"],
                  ]}
                />
                <CriteriaMenu
                  count={criteriaCount}
                  items={[
                    ["Target EBITDA ($1M–$15M)", tEbitda, setTEbitda],
                    ["10%+ margin", tMargin, setTMargin],
                    [`Within 60 min of ${origin.isCustom ? origin.label : "Great Neck"}`, t60, setT60],
                    ["Within 120 min / 60 mi", tRadius, setTRadius],
                    ["⚑ Outside radius only", tOutside, setTOutside],
                    ["NY / NJ / CT / PA / MA only", tStates, setTStates],
                  ]}
                />
                <Toggle on={hideSpoken && !listingSel.length} onChange={(v) => { setHideSpoken(v); setListingSel([]); }}>Hide Under Contract</Toggle>
                <Toggle on={cimView === "active"} onChange={(v) => setCimView(v ? "active" : "all")}>Hide Moved to CIM</Toggle>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Deals ── */}
      <div className="flex-1 px-4 py-5 md:px-8 md:py-6">
        {/* Mobile: cards */}
        {/* keyed by view: switching Active / Moved / fit view re-plays the quick row stagger */}
        <div key={`m|${cimView}|${fitView}`} className="space-y-3 md:hidden">
          {sorted.map((d, i) => (
            <DealCard key={d.id} i={i} d={d} drive={drive(d)} customOrigin={origin.isCustom} leaving={leaving.has(d.id)} onOpen={() => setOpenId(d.id)} onStatus={(s) => setStatus(d, s)} onMoved={(v) => setMoved(d, v)} />
          ))}
        </div>

        {/* Tablet / desktop: table with sticky first columns */}
        <div className="rise scroll-thin hidden overflow-x-auto rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)] md:block" style={{ "--i": 4 } as React.CSSProperties}>
          <table className="w-full min-w-[1160px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                <th className="sticky left-0 z-10 w-[56px] min-w-[56px] bg-alabaster px-4 py-3 text-center" title="Moved to CIM Tracker">CIM</th>
                <Th className="sticky left-[56px] z-10 w-[320px] min-w-[280px] bg-alabaster shadow-[1px_0_0_var(--color-line)]">Deal</Th>
                <Th {...sortProps("fit", 1)} className="w-[120px]">LCP Fit</Th>
                <Th {...sortProps("date")} className="w-[96px]">Added</Th>
                <Th {...sortProps("revenue")} right>Revenue</Th>
                <Th {...sortProps("ebitda")} right>EBITDA</Th>
                <Th {...sortProps("asking")} right>Asking</Th>
                <Th {...sortProps("drive", 1)} className="w-[170px]">{driveLabel}</Th>
                <Th className="min-w-[180px]">Broker</Th>
                <Th {...sortProps("status", 1)} className="w-[150px]">Status</Th>
              </tr>
            </thead>
            <tbody key={`t|${cimView}|${fitView}`}>
              {sorted.map((d, i) => (
                <DealRow key={d.id} i={i} d={d} drive={drive(d)} customOrigin={origin.isCustom} selected={d.id === openId} leaving={leaving.has(d.id)} onOpen={() => setOpenId(d.id)} onStatus={(s) => setStatus(d, s)} onMoved={(v) => setMoved(d, v)} />
              ))}
            </tbody>
          </table>
          {sorted.length === 0 && <Empty cimView={cimView} hidden={stats.hidden} fitView={fitView} onReset={clearAll} />}
        </div>
        {sorted.length === 0 && (
          <div className="rounded-xl border border-line bg-surface md:hidden">
            <Empty cimView={cimView} hidden={stats.hidden} fitView={fitView} onReset={clearAll} />
          </div>
        )}

        <div className="num mt-3 flex flex-col gap-1 text-[11px] text-faint lg:flex-row lg:justify-between">
          <span>
            Showing {stats.inView} of {deals.length} deals
            {cimView === "active" && stats.movedInRange > 0 && (
              <>
                {" "}· {stats.movedInRange} moved to CIM hidden ·{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setCimView("all")}>show</button>
              </>
            )}
            {fitView === "priority" && stats.hidden > 0 && (
              <>
                {" "}· {stats.hidden} Out of Box hidden ·{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setFitView("all")}>show</button>
              </>
            )}
            {hideSpoken && !listingSel.length && stats.spoken > 0 && (
              <>
                {" "}· {stats.spoken} under contract hidden ·{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setHideSpoken(false)}>show</button>
              </>
            )}
          </span>
          <span className="hidden md:inline">
            Drive times from {origin.isCustom ? `${origin.fullLabel} (your origin)` : "Great Neck HQ"} · ≤60 min navy · ≤90 min slate · ⚑ radius always from HQ
          </span>
        </div>
      </div>

      {open && (
        <DealDrawer
          key={open.id}
          deal={open}
          customDrive={origin.isCustom ? { ...drive(open), label: origin.fullLabel } : null}
          onClose={() => setOpenId(null)}
          onPatch={(p) => patchDeal(open.id, p)}
          onMoved={(v) => setMoved(open, v)}
          onDeleted={() => {
            setDeals((ds) => ds.filter((x) => x.id !== open.id));
            setOpenId(null);
            toast("Deal deleted");
          }}
        />
      )}
      {importOpen && (
        <QuickImport
          sources={props.sources}
          taxonomy={props.taxonomy}
          initialSourceId={props.initialImportSource}
          onClose={() => setImportOpen(false)}
          onCreated={(d) => {
            upsert(d);
            setImportOpen(false);
            setOpenId(d.id);
            toast("Deal imported", { tone: "success" });
          }}
          onOpenExisting={(id) => {
            setImportOpen(false);
            setOpenId(id);
          }}
        />
      )}
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="num ml-0.5 text-[11px] text-faint">{n}</span>;
}

function Stat({ label, value, accent, i, onClick, active }: { label: string; value: number; accent?: boolean; i: number; onClick?: () => void; active?: boolean }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      className={cx("rise lift rounded-xl border bg-surface px-4 py-3 text-left last:col-span-2 sm:last:col-span-1", active ? "border-accent-line ring-1 ring-accent-line" : "border-line", onClick && "cursor-pointer")}
      style={{ "--i": i } as React.CSSProperties}
    >
      <div className="text-[10px] font-semibold uppercase leading-tight tracking-[0.1em] text-muted">{label}</div>
      <div className={cx("num mt-1 font-serif text-[26px] leading-none", accent ? "text-accent-deep" : "text-ink")}>{value}</div>
    </Tag>
  );
}

function Empty({ cimView, hidden, fitView, onReset }: { cimView: CimView; hidden: number; fitView: FitView; onReset: () => void }) {
  return (
    <div className="fade-in px-6 py-16 text-center">
      <div className="font-serif text-[18px] text-ink">{cimView === "moved" ? "No deals moved to the CIM Tracker yet" : "No deals match these filters"}</div>
      <div className="mt-1 text-[12px] text-muted">
        {hidden > 0 && fitView === "priority" ? `${hidden} Out of Box deals are hidden by the default view. ` : ""}
        <button className="text-accent-deep underline underline-offset-2" onClick={onReset}>Reset filters</button>
      </div>
    </div>
  );
}

function Th({ children, onClick, active, dir, right, className }: { children?: React.ReactNode; onClick?: () => void; active?: boolean; dir?: 1 | -1; right?: boolean; className?: string }) {
  return (
    <th className={cx("whitespace-nowrap px-4 py-3 font-semibold", right && "text-right", className)}>
      {onClick ? (
        <button onClick={onClick} className={cx("inline-flex items-center gap-1 uppercase tracking-[0.08em] transition-colors hover:text-ink", active && "text-ink")}>
          {children}
          {active && (dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

/** Sector · sub-vertical · source, as one quiet line instead of a row of chips. */
function metaLine(d: DealDTO) {
  return [d.sector && d.sector !== "Other" ? d.sector : null, d.subVertical, d.sourcePlatform].filter(Boolean).join(" · ") || "Unclassified";
}

function Added({ iso }: { iso: string }) {
  const rel = relativeDay(iso);
  return (
    <>
      <div className="num text-[12.5px] text-ink-2">{fmtDate(iso).replace(/, \d{4}$/, "")}</div>
      <div className={cx("mt-0.5 whitespace-nowrap text-[11px]", rel === "New Today" ? "font-medium text-accent-deep" : "text-faint")}>{rel === "New Today" ? "● New today" : rel}</div>
    </>
  );
}

function DealRow({ d, i, drive, customOrigin, selected, leaving, onOpen, onStatus, onMoved }: { d: DealDTO; i: number; drive: DriveView; customOrigin: boolean; selected: boolean; leaving: boolean; onOpen: () => void; onStatus: (s: string) => void; onMoved: (v: boolean) => void }) {
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  const outside = withinRadius(d.driveMinutes, d.driveMiles) === false;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  // sticky cells need an opaque background that follows the row's hover / selected state
  const stickyBg = selected ? "bg-accent-soft" : "bg-surface group-hover:bg-alabaster";
  return (
    <tr
      onClick={onOpen}
      data-selected={selected}
      className={cx("deal-row rise group cursor-pointer border-b border-line-2 align-top last:border-b-0", selected ? "bg-accent-soft" : "hover:bg-alabaster", leaving && "leaving", d.fitBadge === "Out of Box" && "text-muted")}
      style={{ "--i": Math.min(i, 12) + 5 } as React.CSSProperties}
    >
      <td className={cx("sticky left-0 z-[1] px-4 py-4 text-center transition-colors", stickyBg)} onClick={stop}>
        <CimCheck checked={d.movedToCimTracker} onChange={onMoved} />
      </td>
      <td className={cx("sticky left-[56px] z-[1] w-[320px] max-w-[360px] px-4 py-4 shadow-[1px_0_0_var(--color-line-2)] transition-colors", stickyBg)}>
        <div className={cx("font-serif text-[15px] font-medium leading-snug", d.fitBadge === "Out of Box" ? "text-ink-2" : "text-ink")}>{d.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted">
          <span className="max-w-[300px] truncate">{metaLine(d)}</span>
          {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
        </div>
      </td>
      <td className="px-4 py-4">
        <FitBadge fit={d.fitBadge} />
      </td>
      <td className="px-4 py-4">
        <Added iso={d.dateAdded} />
      </td>
      <td className="num px-4 py-4 text-right text-[13px] text-ink">{fmtMoney(d.revenue)}</td>
      <td className="num px-4 py-4 text-right">
        <div className="text-[13px] font-medium text-ink">{fmtMoney(d.ebitda)}</div>
        {margin != null && <div className={cx("mt-0.5 whitespace-nowrap text-[11px]", margin >= MARGIN_TARGET ? "text-pos" : "text-neg")}>{fmtPct(margin)} margin</div>}
      </td>
      <td className="num px-4 py-4 text-right">
        <div className="text-[13px] text-ink">{fmtMoney(d.askingPrice)}</div>
        {mult != null && <div className="mt-0.5 whitespace-nowrap text-[11px] text-faint">{fmtMultiple(mult)} EBITDA</div>}
      </td>
      <td className="px-4 py-4 text-[12.5px]">
        <div className="whitespace-nowrap text-ink-2">
          {[d.city, d.state].filter(Boolean).join(", ") || d.locationText || "—"}
          {outside && <span className="ml-1 text-neg" title="Beyond 120 min / 60 mi of Great Neck — kept because financials meet the size mandate">⚑</span>}
        </div>
        <div className="mt-1">
          <DriveBadge minutes={drive.minutes} miles={drive.miles} method={drive.method} radiusAware={!customOrigin} inline />
        </div>
      </td>
      <td className="px-4 py-4 text-[12.5px]">
        <div className="max-w-[220px] truncate font-medium text-ink-2" title={d.brokerFirm ?? undefined}>{d.brokerFirm ?? "—"}</div>
        <div className="mt-0.5 text-[11.5px] text-muted">
          {d.contactName ?? "—"}
          {d.contactExisting && <span className="ml-1 font-medium text-accent-deep" title="Existing LCP broker relationship">· LCP</span>}
        </div>
      </td>
      <td className="px-4 py-4" onClick={stop}>
        <StatusSelect value={d.status} onChange={onStatus} />
        {d.status === "Passed" && d.passReason && <div className="mt-1 text-[10.5px] leading-tight text-faint">{d.passReason}</div>}
      </td>
    </tr>
  );
}

function DealCard({ d, i, drive, customOrigin, leaving, onOpen, onStatus, onMoved }: { d: DealDTO; i: number; drive: DriveView; customOrigin: boolean; leaving: boolean; onOpen: () => void; onStatus: (s: string) => void; onMoved: (v: boolean) => void }) {
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <article onClick={onOpen} className={cx("deal-card rise cursor-pointer rounded-xl border border-line bg-surface p-4", leaving && "leaving")} style={{ "--i": Math.min(i, 10) + 5 } as React.CSSProperties}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-serif text-[16px] font-medium leading-snug text-ink">{d.title}</div>
          <div className="mt-1 truncate text-[11.5px] text-muted">{metaLine(d)}</div>
        </div>
        <FitBadge fit={d.fitBadge} />
      </div>
      <dl className="num mt-3 grid grid-cols-3 gap-2 rounded-lg bg-alabaster px-3 py-2.5">
        <Mini label="Revenue" value={fmtMoney(d.revenue)} />
        <Mini label="EBITDA" value={fmtMoney(d.ebitda)} sub={margin != null ? fmtPct(margin) : undefined} good={margin != null ? margin >= MARGIN_TARGET : undefined} />
        <Mini label="Asking" value={fmtMoney(d.askingPrice)} sub={mult != null ? fmtMultiple(mult) : undefined} />
      </dl>
      <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-ink-2">
        <span className="truncate">{[d.city, d.state].filter(Boolean).join(", ") || d.locationText || "Location undisclosed"}</span>
        <DriveBadge minutes={drive.minutes} miles={drive.miles} method={drive.method} radiusAware={!customOrigin} inline />
      </div>
      <div className="mt-3 flex items-center gap-3 border-t border-line-2 pt-3" onClick={stop}>
        <StatusSelect value={d.status} onChange={onStatus} className="h-9 flex-1" />
        <label className="flex shrink-0 items-center gap-2 text-[12px] text-ink-2">
          <CimCheck checked={d.movedToCimTracker} onChange={onMoved} size={22} />
          Moved to CIM
        </label>
      </div>
    </article>
  );
}

function Mini({ label, value, sub, good }: { label: string; value: string; sub?: string; good?: boolean }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-[0.08em] text-faint">{label}</dt>
      <dd className="mt-0.5 text-[13px] font-medium text-ink">
        {value}
        {sub && <span className={cx("ml-1 text-[10.5px] font-normal", good === undefined ? "text-faint" : good ? "text-pos" : "text-neg")}>{sub}</span>}
      </dd>
    </div>
  );
}

/** Mandate criteria toggles, folded into one dropdown to keep the filter bar calm. */
function CriteriaMenu({ count, items }: { count: number; items: [string, boolean, (v: boolean) => void][] }) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", count ? "border-accent-line bg-accent-soft text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong")}
      >
        <span className="text-muted">Mandate:</span>
        <span className="font-medium">{count ? `${count} active` : "Any"}</span>
        <ChevronDown size={13} className={cx("text-faint transition-transform duration-300 ease-spring", open && "rotate-180")} />
      </button>
      {open && (
        <div className="toast-in absolute left-0 top-9 z-40 w-[270px] rounded-lg border border-line bg-surface py-1 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]">
          {items.map(([label, on, set]) => (
            <button key={label} type="button" onClick={() => set(!on)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-line-2">
              <span className={cx("flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors", on ? "border-accent bg-accent" : "border-line-strong bg-surface")}>{on && <Check size={10} className="text-on-accent" strokeWidth={3} />}</span>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ListingBadge({ status }: { status: string }) {
  const tone = status === "Sold" ? "border-line bg-line-2 text-muted" : status === "Under Contract" ? "border-neg-line bg-neg-soft text-neg" : "border-accent-line bg-accent-soft text-accent-deep";
  return (
    <span title="Broker's listing status — the seller has committed to another buyer" className={cx("inline-flex items-center whitespace-nowrap rounded border px-1.5 py-px text-[10.5px] font-medium leading-4", tone)}>
      {status === "Accepted Offer" ? "Accepted offer" : status === "Under Contract" ? "Under contract" : status}
    </span>
  );
}

export function DriveBadge({ minutes, miles, method, large, inline, radiusAware = true }: { minutes: number | null; miles: number | null; method: string | null; large?: boolean; inline?: boolean; radiusAware?: boolean }) {
  if (minutes == null) return <span className="text-[12px] text-faint">—</span>;
  const outside = radiusAware && withinRadius(minutes, miles) === false;
  const tone = minutes <= 60 ? "border-accent bg-accent-soft text-accent-deep" : minutes <= 90 ? "border-line-strong bg-line-2 text-ink-2" : outside ? "border-neg-line bg-neg-soft text-neg" : "border-line text-ink-2";
  const title = `${outside ? "Outside LCP radius (120 min / 60 mi). " : ""}${method === "estimate" ? "Straight-line estimate (routing unavailable)" : method === "google" ? "Google Maps (traffic-aware)" : "OSRM free-flow routing"}`;
  return (
    <div className={cx("inline-flex", inline ? "items-center gap-1.5" : "flex-col items-end")}>
      <span className={cx("num inline-flex items-center rounded border px-1.5 font-medium", large ? "py-0.5 text-[13px]" : "py-px text-[11.5px]", tone)} title={title}>
        {method === "estimate" ? "~" : ""}
        {fmtDrive(minutes)}
      </span>
      {miles != null && <span className={cx("num text-[10.5px] text-faint", !inline && "mt-0.5")}>{Math.round(miles)} mi</span>}
    </div>
  );
}

export function StatusSelect({ value, onChange, className }: { value: string; onChange: (s: string) => void; className?: string }) {
  const tone: Record<string, string> = {
    New: "border-line text-ink-2",
    Reviewing: "border-line-strong bg-line-2 text-ink",
    "NDA Sent": "border-accent-line bg-accent-soft text-accent-deep",
    "CIM Received": "border-accent bg-accent text-on-accent",
    Passed: "border-line bg-alabaster text-faint",
  };
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Status"
      className={cx("h-8 w-full cursor-pointer rounded-md border bg-surface px-2 text-[12px] font-medium outline-none transition-colors duration-200 focus:border-accent", tone[value], className)}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>{s}</option>
      ))}
    </select>
  );
}

const FILTERS_KEY = "lcp.pipeline.filtersOpen";

function FilterLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">{children}</div>;
}

function DateFilter({ value, onChange, from, to, setFrom, setTo }: { value: DateRange; onChange: (v: DateRange) => void; from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  const label = value === "custom" && (from || to) ? `${from || "…"} → ${to || "…"}` : DATE_LABEL[value];
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", value !== "all" ? "border-accent-line bg-accent-soft" : "border-line bg-surface text-ink-2 hover:border-line-strong")}>
        <span className="text-muted">Added:</span>
        <span className="num font-medium">{label}</span>
      </button>
      {open && (
        <div className="toast-in absolute left-0 top-9 z-40 w-[250px] rounded-lg border border-line bg-surface py-1 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]">
          {(Object.keys(DATE_LABEL) as DateRange[]).map((k) => (
            <button
              key={k}
              onClick={() => {
                onChange(k);
                if (k !== "custom") setOpen(false);
              }}
              className={cx("flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px] hover:bg-line-2", value === k && "font-medium text-accent-deep")}
            >
              {DATE_LABEL[k]}
              {value === k && <span className="text-accent">◆</span>}
            </button>
          ))}
          {value === "custom" && (
            <div className="space-y-1.5 border-t border-line px-3 py-2.5">
              <label className="flex items-center justify-between text-[11px] text-muted">
                From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="num h-7 rounded border border-line px-1.5 text-[12px] text-ink" />
              </label>
              <label className="flex items-center justify-between text-[11px] text-muted">
                To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="num h-7 rounded border border-line px-1.5 text-[12px] text-ink" />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
