"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ClipboardPaste, ExternalLink, MapPin, SlidersHorizontal, Search, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { CIM_STATUS, CORE_STATES, EBITDA_MAX, EBITDA_MIN, ebitdaMargin, FEED_TIERS, LISTING_STATUSES, MARGIN_TARGET, SPOKEN_FOR, type Taxonomy, STATUSES, withinRadius } from "@/lib/criteria";
import { cx, fmtDate, fmtDateTime, fmtDrive, fmtMoney, fmtMultiple, fmtPct, multiple, relativeDay } from "@/lib/format";
import { Button, FitBadge, LocationText, MultiSelect, PageHeader, Segmented, Toggle, toast, useClickOutside, type Option, MissedRunNote } from "../ui";
import { DealDrawer } from "./DealDrawer";
import { QuickImport } from "./QuickImport";
import { RefreshButton } from "./RefreshButton";
import { DateRangeInputs, isExcluded, sectorFilterOptions, SectorModeFilter, SavedSearches, type SavedView } from "../SearchTools";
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

/** The team's CIM Tracker (Google Sheet) — deals are copied there by hand, then set to "Added to CIM Tracker" here. */
export const CIM_TRACKER_URL = "https://docs.google.com/spreadsheets/d/1mGSIG9G-25BnHN0QrFDqwrLgdAePKtvpYQv3moLk5ok/edit?usp=sharing";

type DateRange = "today" | "7d" | "30d" | "quarter" | "all" | "custom";
type FitView = "priority" | "strong" | "partial" | "review" | "all" | "out";
type SortKey = "fit" | "date" | "deal" | "broker" | "revenue" | "ebitda" | "asking" | "drive" | "status";

const FIT_RANK: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Needs Review": 2, "Out of Box": 3 };
const DATE_LABEL: Record<DateRange, string> = { today: "Today", "7d": "Last 7 Days", "30d": "Last 30 Days", quarter: "This Quarter", all: "All Time", custom: "Custom Range" };
const LEAVE_MS = 380;
/** Rows rendered per batch — the rest arrive with "Show more" so a long pipeline never mounts hundreds of rows at once. */
const RENDER_STEP = 150;
/** Only the first rows / cards get the staggered entrance; later ones render instantly (no queued CSS animations). */
const STAGGER_MAX = 15;

export function Pipeline(props: {
  initialDeals: DealDTO[];
  sources: SourceLite[];
  contacts: ContactLite[];
  lastRefreshed: string | null;
  lastAutoRun?: { startedAt: string; status: string } | null;
  missedRun?: { due: string; lastRun: string | null } | null;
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
  /** Rows playing their exit animation after "Added to CIM Tracker" — still rendered until it finishes. */
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const [q, setQ] = useState(props.initialQuery);
  // Filtering runs on the deferred value, so keystrokes never wait on re-filtering the whole pipeline
  const dq = useDeferredValue(q);
  const [renderLimit, setRenderLimit] = useState(RENDER_STEP);
  const [date, setDate] = useState<DateRange>("all");
  /** Quick pill: Today's Run / Last 48h / All Backlog (stacks with the date filter) */
  const [recency, setRecency] = useState<"run" | "48h" | "all">("all");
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
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "date", dir: -1 }); // Newest first
  const [exclude, setExclude] = useState<string[]>([]);
  const [include, setInclude] = useState<string[]>([]);
  const [ebMin, setEbMin] = useState<number | null>(null);
  const [ebMax, setEbMax] = useState<number | null>(null);
  const [geoStates, setGeoStates] = useState<string[]>([]);
  const origin = useOrigin(deals);
  const drive = origin.driveFor;

  const reload = useCallback(async () => {
    const res = await fetch("/api/deals", { cache: "no-store" });
    if (res.ok) setDeals(await res.json());
  }, []);

  // Remote team: pick up teammates' status changes and discards without a manual reload.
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

  const statusOptions: Option[] = useMemo(() => STATUSES.map((s) => ({ value: s, label: s, count: deals.filter((d) => d.status === s).length })), [deals]);
  const listingOptions: Option[] = useMemo(() => LISTING_STATUSES.map((s) => ({ value: s, label: s, count: deals.filter((d) => d.listingStatus === s).length })), [deals]);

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
    // Today's Run = since the latest auto-run started today (else since midnight)
    const auto = props.lastAutoRun ? new Date(props.lastAutoRun.startedAt).getTime() : 0;
    if (recency === "run") lo = Math.max(lo, auto >= sod ? auto - 60_000 : sod);
    if (recency === "48h") lo = Math.max(lo, now.getTime() - 48 * 3_600_000);
    return deals.filter((d) => {
      const t = new Date(d.dateAdded).getTime();
      return t >= lo && t <= hi;
    });
  }, [deals, date, from, to, recency, props.lastAutoRun]);

  const filtered = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    return dateFiltered.filter((d) => {
      if (fitView === "priority" && d.fitBadge !== "Strong Fit" && d.fitBadge !== "Partial Fit") return false;
      if (fitView === "strong" && d.fitBadge !== "Strong Fit") return false;
      if (fitView === "partial" && d.fitBadge !== "Partial Fit") return false;
      if (exclude.length && isExcluded(exclude, d)) return false;
      if (include.length && !isExcluded(include, d)) return false;
      if (ebMin != null && !(d.ebitda != null && d.ebitda >= ebMin)) return false;
      if (ebMax != null && !(d.ebitda != null && d.ebitda <= ebMax)) return false;
      if (geoStates.length && !geoStates.includes(d.state ?? "")) return false;
      if (fitView === "review" && d.fitBadge !== "Needs Review") return false;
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
  }, [dateFiltered, dq, fitView, exclude, include, ebMin, ebMax, geoStates, firms, sectors, srcSel, statuses, tEbitda, tMargin, t60, tRadius, tOutside, tStates, hideSpoken, listingSel, drive]);

  const sorted = useMemo(() => {
    const val = (d: DealDTO): number | string | null => {
      switch (sort.key) {
        case "date": return new Date(d.dateAdded).getTime();
        case "deal": return d.title.trim().toLowerCase() || null;
        case "broker": return (d.brokerFirm ?? d.sourcePlatform)?.trim().toLowerCase() || null;
        case "revenue": return d.revenue;
        case "ebitda": return d.ebitda ?? d.cashFlow; // as shown
        case "asking": return d.askingPrice;
        case "drive": return drive(d).minutes;
        case "status": return STATUSES.indexOf(d.status as (typeof STATUSES)[number]);
        default: return FIT_RANK[d.fitBadge] ?? 4;
      }
    };
    return [...filtered].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va == null && vb == null) return +new Date(b.dateAdded) - +new Date(a.dateAdded);
      if (va == null) return 1; // nulls last regardless of direction
      if (vb == null) return -1;
      if (va !== vb) return (typeof va === "string" || typeof vb === "string" ? String(va).localeCompare(String(vb)) : va - vb) * sort.dir;
      return +new Date(b.dateAdded) - +new Date(a.dateAdded);
    });
  }, [filtered, sort, drive]);

  // back to the first batch whenever the result set changes shape (not on background reloads)
  useEffect(() => setRenderLimit(RENDER_STEP), [dq, date, from, to, firms, sectors, srcSel, statuses, fitView, tEbitda, tMargin, t60, tRadius, tOutside, tStates, hideSpoken, listingSel, sort, exclude, include, ebMin, ebMax, geoStates]);
  const visibleRows = sorted.length > renderLimit ? sorted.slice(0, renderLimit) : sorted;

  const stats = useMemo(() => {
    const visible = sorted.filter((d) => !leaving.has(d.id));
    return {
      inView: visible.length,
      strong: visible.filter((d) => d.fitBadge === "Strong Fit").length,
      fresh: visible.filter((d) => d.status === "New").length,
      reviewed: visible.filter((d) => d.status === "Reviewed").length,
      within60: visible.filter((d) => (drive(d).minutes ?? Infinity) <= 60).length,
      hidden: dateFiltered.filter((d) => d.fitBadge === "Out of Box").length,
      review: dateFiltered.filter((d) => d.fitBadge === "Needs Review").length,
      spoken: dateFiltered.filter((d) => SPOKEN_FOR.includes(d.listingStatus) && (fitView === "all" || d.fitBadge !== "Out of Box")).length,
    };
  }, [sorted, leaving, dateFiltered, fitView, drive]);

  const searchExtras = exclude.length + include.length + (ebMin != null || ebMax != null ? 1 : 0) + (geoStates.length ? 1 : 0);
  const criteriaCount = [tEbitda, tMargin, t60, tRadius, tOutside, tStates].filter(Boolean).length;
  const secondaryCount = (date !== "all" ? 1 : 0) + firms.length + sectors.length + srcSel.length + statuses.length + listingSel.length + criteriaCount + (fitView !== "priority" ? 1 : 0) + (hideSpoken ? 0 : 1) + searchExtras;
  const anyFilter = q || secondaryCount > 0 || recency !== "all";
  const clearAll = () => {
    setQ(""); setDate("all"); setRecency("all"); setFrom(""); setTo(""); setFirms([]); setSectors([]); setSrcSel([]); setStatuses([]);
    setTEbitda(false); setTMargin(false); setT60(false); setTRadius(false); setTOutside(false); setTStates(false); setHideSpoken(true); setListingSel([]); setFitView("priority"); setExclude([]); setInclude([]); setEbMin(null); setEbMax(null); setGeoStates([]);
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

  const markLeaving = (id: string, on: boolean) =>
    setLeaving((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  /**
   * "Added to CIM Tracker": the server tombstones the listing (so scans never re-import it) and deletes the deal.
   * The row fades out while the request runs and is dropped once both have finished.
   */
  const addToCimTracker = useCallback(async (d: DealDTO) => {
    markLeaving(d.id, true);
    const minFade = new Promise((r) => setTimeout(r, LEAVE_MS));
    const res = await fetch(`/api/deals/${d.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: CIM_STATUS }) }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    if (!res?.ok && res?.status !== 404) {
      markLeaving(d.id, false);
      toast(body?.error ?? "Couldn't reach the server", { tone: "error" });
      return;
    }
    await minFade;
    setDeals((ds) => ds.filter((x) => x.id !== d.id));
    setOpenId((o) => (o === d.id ? null : o));
    markLeaving(d.id, false);
    toast("Added to CIM Tracker and removed from portal", { tone: "success", ms: 4500 });
  }, []);

  const setStatus = useCallback(
    async (d: DealDTO, s: string) => {
      if (s === CIM_STATUS) return addToCimTracker(d);
      const r = await patchDeal(d.id, { status: s });
      if (typeof r !== "string") toast(`Status → ${s}`, { tone: "success", ms: 2200 });
    },
    [patchDeal, addToCimTracker],
  );

  const currentView: SavedView = { fit: fitView, ebitdaMin: ebMin, ebitdaMax: ebMax, states: geoStates, exclude, sectors, from, to };
  const applyView = (v: SavedView) => {
    setFitView(v.fit); setEbMin(v.ebitdaMin); setEbMax(v.ebitdaMax); setGeoStates(v.states); setExclude(v.exclude); setSectors(v.sectors);
    setFrom(v.from); setTo(v.to); setDate(v.from || v.to ? "custom" : "all");
    setFiltersOpen(true); setFiltersSettled(true);
  };
  const excludeOpts = useMemo(() => sectorFilterOptions(props.taxonomy.sectors.flatMap((s) => [s.name, ...s.segments.map((g) => g.name)]), deals.map((d) => d.sector ?? "")), [props.taxonomy, deals]);
  const open = deals.find((d) => d.id === openId) ?? null;
  const headerSort = (key: SortKey, defDir: 1 | -1 = -1) => () => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: defDir }));
  const sortProps = (key: SortKey, defDir: 1 | -1 = -1) => ({ onClick: headerSort(key, defDir), active: sort.key === key, dir: sort.dir });
  const driveLabel = origin.isCustom ? `Drive · ${origin.label}` : "Location · Drive";

  return (
    <div className="flex min-h-screen flex-col pt-4 md:pt-5">
      <PageHeader
        title="Deal Pipeline"
        subtitle={
          <span className="num">
            Lower-middle-market opportunities scored against the LCP 2026 mandate
            <span className="hidden sm:inline"> · </span>
            <br className="sm:hidden" />
            Last refreshed <span className="font-medium text-ink-2">{lastRefreshed ? fmtDateTime(lastRefreshed) : "never — click Refresh Deal Feed"}</span>
            <span className="hidden sm:inline"> · </span>
            <br className="sm:hidden" />
            Next auto-refresh <span className="font-medium text-ink-2">daily 8:00 AM EST</span>
            {props.lastAutoRun && (
              <>
                {" "}· Last auto-run <span className="font-medium text-ink-2">{fmtDateTime(props.lastAutoRun.startedAt)} ({props.lastAutoRun.status})</span>
              </>
            )}
            <MissedRunNote missed={props.missedRun} />
          </span>
        }
        right={
          <>
            <Button onClick={() => setImportOpen(true)}>
              <ClipboardPaste size={14} /> + Add Off-Market Deal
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
        <Stat i={0} label="Deals in view" value={stats.inView} />
        <Stat i={1} label="Strong Fit" value={stats.strong} accent />
        <Stat i={2} label="New · to review" value={stats.fresh} />
        <Stat i={3} label="Reviewed" value={stats.reviewed} />
        <Stat i={4} label={`Within 60 min of ${origin.isCustom ? origin.label : "HQ"}`} value={stats.within60} />
      </div>

      {/* ── Toolbar: search + Filters toggle; the full filter panel collapses beneath it ── */}
      {/* solid, not backdrop-blurred: a blurred sticky bar over the scrolling table re-composites every frame */}
      <div className="rise z-30 border-b border-line bg-surface px-4 py-3 md:sticky md:top-0 md:px-8" style={{ "--i": 3 } as React.CSSProperties}>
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
          <Segmented<"run" | "48h" | "all">
            value={recency}
            onChange={setRecency}
            options={[
              ["run", "Today's Run"],
              ["48h", "Last 48h"],
              ["all", "All Backlog"],
            ]}
          />
          <SectorModeFilter options={excludeOpts} include={include} exclude={exclude} setInclude={setInclude} setExclude={setExclude} />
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
                <DateRangeInputs
                  from={from}
                  to={to}
                  setFrom={(v) => { setFrom(v); setDate("custom"); }}
                  setTo={(v) => { setTo(v); setDate("custom"); }}
                  onReset={() => { setFrom(""); setTo(""); setDate("all"); }}
                />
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
                    ["partial", "Partial Fit"],
                    ["review", "Needs Review"],
                    ["all", "All fits"],
                    ["out", "Out of Box"],
                  ]}
                />
                <CriteriaMenu
                  count={criteriaCount}
                  items={[
                    ["Target EBITDA ($700K–$20M)", tEbitda, setTEbitda],
                    ["10%+ margin", tMargin, setTMargin],
                    [`Within 60 min of ${origin.isCustom ? origin.label : "Great Neck"}`, t60, setT60],
                    ["Within 70 mi (Tier 1)", tRadius, setTRadius],
                    ["⚑ Outside radius only", tOutside, setTOutside],
                    ["NY / NJ / CT / MA / RI / PA only", tStates, setTStates],
                  ]}
                />
                <SavedSearches storageKey="lcp.pipeline.savedSearches" current={currentView} onApply={applyView} />
                {(ebMin != null || ebMax != null || geoStates.length > 0) && (
                  <button onClick={() => { setEbMin(null); setEbMax(null); setGeoStates([]); }} className="flex h-8 items-center gap-1 rounded-md border border-accent-line bg-accent-soft px-2 text-[12px] text-ink" title="Clear saved-search EBITDA / state filters">
                    {ebMin != null || ebMax != null ? `EBITDA ${ebMin != null ? fmtMoney(ebMin) : "…"}–${ebMax != null ? fmtMoney(ebMax) : "+"}` : ""}{geoStates.length ? ` · ${geoStates.join("/")}` : ""} <X size={12} />
                  </button>
                )}
                <Toggle on={hideSpoken && !listingSel.length} onChange={(v) => { setHideSpoken(v); setListingSel([]); }}>Hide Under Contract</Toggle>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Deals ── */}
      <div className="flex-1 px-4 py-5 md:px-8 md:py-6">
        {/* Mobile: cards — Date Added · Fit, then deal info, then status */}
        {/* keyed by fit view: switching it re-plays the quick row stagger */}
        <div key={`m|${fitView}`} className="space-y-3 md:hidden">
          {visibleRows.map((d, i) => (
            <DealCard key={d.id} i={i} d={d} drive={drive(d)} customOrigin={origin.isCustom} leaving={leaving.has(d.id)} onOpen={() => setOpenId(d.id)} onStatus={(s) => setStatus(d, s)} />
          ))}
        </div>

        {/* Tablet / desktop: one fact per column — financials right-aligned under their own headers, never repeated per row */}
        <div className="rise scroll-thin hidden overflow-x-auto rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)] md:block" style={{ "--i": 4 } as React.CSSProperties}>
          <table className="w-full min-w-[1040px] table-fixed border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                <Th {...sortProps("date")} title={sort.key === "date" ? (sort.dir === -1 ? "Newest first — click for oldest first" : "Oldest first — click for newest first") : "Sort by date added"} className="w-[124px] min-w-[105px] whitespace-nowrap pr-5">Date Added</Th>
                <Th {...sortProps("fit", 1)} title="Sort by fit" className="w-[112px] min-w-[95px] whitespace-nowrap pl-4">Fit</Th>
                <Th {...sortProps("deal", 1)}>Deal &amp; Sector</Th>
                <Th {...sortProps("drive", 1)} className="w-[150px]">Location &amp; Drive</Th>
                <Th {...sortProps("broker", 1)} className="w-[150px]">Broker / Source</Th>
                <Th {...sortProps("revenue")} right className="w-[88px]">Revenue</Th>
                <Th {...sortProps("ebitda")} right className="w-[88px]" title="EBITDA, or the listing's cash flow (marked SDE) when no EBITDA is stated">EBITDA</Th>
                <Th {...sortProps("asking")} right className="w-[88px]">Asking</Th>
                <Th {...sortProps("status", 1)} className="w-[132px]">Status</Th>
              </tr>
            </thead>
            <tbody key={`t|${fitView}`}>
              {visibleRows.map((d, i) => (
                <DealRow key={d.id} i={i} d={d} drive={drive(d)} customOrigin={origin.isCustom} selected={d.id === openId} leaving={leaving.has(d.id)} onOpen={() => setOpenId(d.id)} onStatus={(s) => setStatus(d, s)} />
              ))}
            </tbody>
          </table>
          {sorted.length === 0 && <Empty hidden={stats.hidden} fitView={fitView} onReset={clearAll} />}
        </div>
        {sorted.length === 0 && (
          <div className="rounded-xl border border-line bg-surface md:hidden">
            <Empty hidden={stats.hidden} fitView={fitView} onReset={clearAll} />
          </div>
        )}

        {sorted.length > visibleRows.length && (
          <div className="mt-3 flex justify-center">
            <Button onClick={() => setRenderLimit((n) => n + RENDER_STEP)}>
              Show more <span className="num text-faint">· {sorted.length - visibleRows.length} more</span>
            </Button>
          </div>
        )}

        <div className="num mt-3 flex flex-col gap-1 text-[11px] text-faint lg:flex-row lg:justify-between">
          <span>
            Showing {stats.inView} of {deals.length} deals
            {fitView === "priority" && stats.review > 0 && (
              <>
                {" "}· {stats.review} waiting in{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setFitView("review")}>Needs Review</button>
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
          onStatus={(st) => setStatus(open, st)}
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

function Empty({ hidden, fitView, onReset }: { hidden: number; fitView: FitView; onReset: () => void }) {
  return (
    <div className="fade-in px-6 py-16 text-center">
      <div className="font-serif text-[18px] text-ink">No deals match these filters</div>
      <div className="mt-1 text-[12px] text-muted">
        {hidden > 0 && fitView === "priority" ? `${hidden} Out of Box deals are hidden by the default view. ` : ""}
        <button className="text-accent-deep underline underline-offset-2" onClick={onReset}>Reset filters</button>
      </div>
    </div>
  );
}

function Th({ children, onClick, active, dir, right, className, title }: { title?: string; children?: React.ReactNode; onClick?: () => void; active?: boolean; dir?: 1 | -1; right?: boolean; className?: string }) {
  return (
    <th className={cx("whitespace-nowrap px-3 py-3 font-semibold", right && "text-right", className)}>
      {onClick ? (
        <button onClick={onClick} title={title} className={cx("inline-flex items-center gap-1 whitespace-nowrap uppercase tracking-[0.08em] transition-colors hover:text-ink", right && "flex-row-reverse", active && "text-ink")}>
          {children}
          {active ? dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : <span className="w-[11px]" aria-hidden />}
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

function Location({ d, drive, customOrigin }: { d: DealDTO; drive: DriveView; customOrigin: boolean }) {
  const outside = withinRadius(d.driveMinutes, d.driveMiles) === false;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <MapPin size={11} className="shrink-0 text-faint" />
      <span className="truncate text-ink-2">{[d.city, d.state].filter(Boolean).join(", ") || d.locationText || "Location undisclosed"}</span>
      {outside && <span className="text-neg" title="Beyond the 70-mile Tier 1 radius of Great Neck">⚑</span>}
      <DriveBadge minutes={drive.minutes} miles={drive.miles} method={drive.method} radiusAware={!customOrigin} inline />
    </span>
  );
}

function Broker({ d }: { d: DealDTO }) {
  return (
    <span className="min-w-0 truncate" title={d.brokerFirm ?? undefined}>
      <span className="font-medium text-ink-2">{d.brokerFirm ?? "Broker n/a"}</span>
      {d.contactName && <span className="text-muted"> · {d.contactName}</span>}
      {d.contactExisting && <span className="font-medium text-accent-deep" title="Existing LCP broker relationship"> · LCP</span>}
    </span>
  );
}

/** No EBITDA stated: the listing's cash flow is shown instead, labelled SDE. */
const showsSde = (d: DealDTO) => d.ebitda == null && d.cashFlow != null;

/** Revenue · EBITDA (+ margin) · Asking (+ multiple) — shared by the table's Deal Info cell and the mobile card. */
function Financials({ d, className }: { d: DealDTO; className?: string }) {
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  return (
    <dl className={cx("num grid grid-cols-3 gap-3", className)}>
      <Mini label="Revenue" value={fmtMoney(d.revenue)} />
      <Mini label={showsSde(d) ? "SDE" : "EBITDA"} value={fmtMoney(d.ebitda ?? d.cashFlow)} sub={margin != null ? fmtPct(margin) : undefined} good={margin != null ? margin >= MARGIN_TARGET : undefined} />
      <Mini label="Asking" value={fmtMoney(d.askingPrice)} sub={mult != null ? fmtMultiple(mult) : undefined} />
    </dl>
  );
}

/** Sector · sub-sector as one quiet tag (no financials or broker detail in the deal column). */
function SectorTag({ d }: { d: DealDTO }) {
  const sector = d.sector && d.sector !== "Other" ? d.sector : null;
  const label = [sector, d.subVertical].filter(Boolean).join(" · ");
  return label ? (
    <span className="inline-flex max-w-full items-center truncate rounded border border-line bg-alabaster px-1.5 py-px text-[10.5px] font-medium leading-4 text-ink-2" title={label}>{label}</span>
  ) : (
    <span className="text-[11px] text-faint">Unclassified</span>
  );
}

/** The broker's listing page, opened in a new tab without opening the drawer. */
function ListingLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={url}
      className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded px-1 text-[11px] font-medium text-accent-deep hover:bg-accent-soft hover:underline"
    >
      Listing <ExternalLink size={10} />
    </a>
  );
}

/** Right-aligned figure with an optional quiet second line (margin / multiple). */
function Num({ value, sub, good }: { value: number | null; sub?: string; good?: boolean }) {
  return (
    <td className="num px-3 py-3 text-right align-middle">
      <div className={cx("text-[13px] font-medium", value == null ? "text-faint" : "text-ink")}>{value == null ? "—" : fmtMoney(value)}</div>
      {sub && <div className={cx("mt-0.5 text-[10.5px]", good === undefined ? "text-faint" : good ? "text-pos" : "text-neg")}>{sub}</div>}
    </td>
  );
}

function DealRow({ d, i, drive, customOrigin, selected, leaving, onOpen, onStatus }: { d: DealDTO; i: number; drive: DriveView; customOrigin: boolean; selected: boolean; leaving: boolean; onOpen: () => void; onStatus: (s: string) => void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const out = d.fitBadge === "Out of Box";
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  const outside = withinRadius(d.driveMinutes, d.driveMiles) === false;
  const tagged = d.locationText && /\((inferred|from doc)/i.test(d.locationText);
  const place = tagged ? d.locationText : [d.city, d.state].filter(Boolean).join(", ") || d.locationText;
  return (
    <tr
      onClick={onOpen}
      data-selected={selected}
      className={cx("deal-row group cursor-pointer border-b border-line-2 last:border-b-0", i < STAGGER_MAX && "rise", selected ? "bg-accent-soft" : "hover:bg-alabaster", leaving && "leaving", out && "text-muted")}
      style={i < STAGGER_MAX ? ({ "--i": Math.min(i, 12) + 5 } as React.CSSProperties) : undefined}
    >
      <td className="px-3 py-3 align-middle">
        <Added iso={d.dateAdded} />
      </td>
      <td className="px-3 py-3 align-middle" title={d.fitReason ?? undefined}>
        <FitBadge fit={d.fitBadge} />
      </td>
      <td className="max-w-0 px-3 py-3 align-middle">
        <div className={cx("line-clamp-2 font-serif text-[14.5px] font-medium leading-snug", out ? "text-ink-2" : "text-ink")} title={d.title}>{d.title}</div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5">
          <SectorTag d={d} />
          {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
          <ListingLink url={d.listingUrl} />
        </div>
      </td>
      <td className="max-w-0 px-3 py-3 align-middle">
        <div className="truncate text-[12.5px] text-ink-2" title={place ?? undefined}>
          {place ? <LocationText text={place} /> : <span className="text-faint">Undisclosed</span>}
          {outside && <span className="ml-1 text-neg" title="Beyond the 70-mile Tier 1 radius of Great Neck">⚑</span>}
        </div>
        <div className="mt-1">
          <DriveBadge minutes={drive.minutes} miles={drive.miles} method={drive.method} radiusAware={!customOrigin} inline />
        </div>
      </td>
      <td className="max-w-0 px-3 py-3 align-middle">
        <div className="truncate text-[12.5px] font-medium text-ink-2" title={[d.brokerFirm, d.contactName].filter(Boolean).join(" · ") || undefined}>
          {d.brokerFirm ?? <span className="font-normal text-faint">Broker n/a</span>}
          {d.contactExisting && <span className="ml-1 text-[11px] font-semibold text-accent-deep" title="Existing LCP broker relationship">LCP</span>}
        </div>
        {d.sourcePlatform && d.sourcePlatform !== d.brokerFirm && (
          <div className="mt-0.5 truncate text-[11px] text-faint" title={d.sourcePlatform}>{d.sourcePlatform}</div>
        )}
      </td>
      <Num value={d.revenue} />
      <Num value={d.ebitda ?? d.cashFlow} sub={showsSde(d) ? "SDE" : margin != null ? fmtPct(margin) : undefined} good={margin != null ? margin >= MARGIN_TARGET : undefined} />
      <Num value={d.askingPrice} sub={mult != null ? fmtMultiple(mult) : undefined} />
      <td className="px-3 py-3 align-middle" onClick={stop}>
        <StatusSelect value={d.status} onChange={onStatus} />
      </td>
    </tr>
  );
}

function DealCard({ d, i, drive, customOrigin, leaving, onOpen, onStatus }: { d: DealDTO; i: number; drive: DriveView; customOrigin: boolean; leaving: boolean; onOpen: () => void; onStatus: (s: string) => void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <article onClick={onOpen} className={cx("deal-card cursor-pointer rounded-xl border border-line bg-surface p-4", i < STAGGER_MAX && "rise", leaving && "leaving")} style={i < STAGGER_MAX ? ({ "--i": Math.min(i, 10) + 5 } as React.CSSProperties) : undefined}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <Added iso={d.dateAdded} />
        </div>
        <FitBadge fit={d.fitBadge} />
      </div>
      <div className="mt-2.5 font-serif text-[16px] font-medium leading-snug text-ink">{d.title}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
        <span className="truncate">{metaLine(d)}</span>
        {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
        <ListingLink url={d.listingUrl} />
      </div>
      <div className="mt-2 flex flex-col gap-1 text-[12px]">
        <Location d={d} drive={drive} customOrigin={customOrigin} />
        <Broker d={d} />
      </div>
      <Financials d={d} className="mt-3 rounded-lg bg-alabaster px-3 py-2.5" />
      <div className="mt-3 border-t border-line-2 pt-3" onClick={stop}>
        <StatusSelect value={d.status} onChange={onStatus} className="h-9" />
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
  const title = `${outside ? "Outside Tier 1 radius (70 mi). " : ""}${method === "estimate" ? "Straight-line estimate (routing unavailable)" : method === "google" ? "Google Maps (traffic-aware)" : "OSRM free-flow routing"}`;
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
    Reviewed: "border-accent-line bg-accent-soft text-accent-deep",
    [CIM_STATUS]: "border-accent bg-accent text-on-accent",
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
