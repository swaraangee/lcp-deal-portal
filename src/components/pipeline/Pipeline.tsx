"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ClipboardPaste, ExternalLink, Mail, Phone, Search, UserRound, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { CORE_STATES, EBITDA_MAX, EBITDA_MIN, ebitdaMargin, FEED_TIERS, LISTING_STATUSES, MARGIN_TARGET, SECTORS, SPOKEN_FOR, STATUSES, withinRadius } from "@/lib/criteria";
import { cx, fmtDate, fmtDateTime, fmtDrive, fmtMoney, fmtMultiple, fmtPct, multiple, relativeDay, telHref } from "@/lib/format";
import { Button, Chip, FitBadge, MultiSelect, PageHeader, Toggle, useClickOutside, type Option } from "../ui";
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
export interface TeamMemberLite {
  id: string;
  name: string;
  timezone: string | null;
}
export interface ContactLite {
  id: string;
  name: string;
  firm: string;
  existingRelationship: boolean;
}

type DateRange = "today" | "7d" | "30d" | "quarter" | "all" | "custom";
type FitView = "priority" | "strong" | "all" | "out";
type SortKey = "fit" | "date" | "revenue" | "ebitda" | "margin" | "cashFlow" | "asking" | "multiple" | "drive" | "status";

const FIT_RANK: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Out of Box": 2 };
const DATE_LABEL: Record<DateRange, string> = { today: "Today", "7d": "Last 7 Days", "30d": "Last 30 Days", quarter: "This Quarter", all: "All Time", custom: "Custom Range" };

export function Pipeline(props: {
  initialDeals: DealDTO[];
  sources: SourceLite[];
  contacts: ContactLite[];
  lastRefreshed: string | null;
  initialQuery: string;
  initialImportSource: string | null;
  initialOpenId: string | null;
  currentUser: string;
  team: TeamMemberLite[];
}) {
  const [deals, setDeals] = useState(props.initialDeals);
  const [lastRefreshed, setLastRefreshed] = useState(props.lastRefreshed);
  const [openId, setOpenId] = useState<string | null>(props.initialOpenId);
  const [importOpen, setImportOpen] = useState(Boolean(props.initialImportSource));

  const [q, setQ] = useState(props.initialQuery);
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
  const [assignees, setAssignees] = useState<string[]>([]);
  const [team, setTeam] = useState(props.team);
  const origin = useOrigin(deals);
  const drive = origin.driveFor;

  const reload = useCallback(async () => {
    const res = await fetch("/api/deals", { cache: "no-store" });
    if (res.ok) setDeals(await res.json());
  }, []);

  // Remote team: pick up teammates' assignments / status changes without a manual reload.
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
      SECTORS.flatMap((s) => [
        { value: `S:${s.name}`, label: `All ${s.name}`, group: s.name, count: deals.filter((d) => d.sector === s.name).length },
        ...s.subs.map((v) => ({ value: `V:${v.name}`, label: v.name, group: s.name, indent: true, count: deals.filter((d) => d.subVertical === v.name).length })),
      ]),
    [deals],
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
  const assigneeOptions: Option[] = useMemo(() => {
    const names = new Set([...team.map((m) => m.name), ...deals.map((d) => d.assignedTo).filter((x): x is string => Boolean(x))]);
    return [
      { value: "__me", label: `Me (${props.currentUser})`, count: deals.filter((d) => d.assignedTo === props.currentUser).length },
      { value: "__none", label: "Unassigned", count: deals.filter((d) => !d.assignedTo).length },
      ...[...names].sort().map((n) => ({ value: n, label: n, group: "Team", count: deals.filter((d) => d.assignedTo === n).length })),
    ];
  }, [deals, team, props.currentUser]);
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
      if (fitView === "priority" && d.fitBadge === "Out of Box") return false;
      if (fitView === "strong" && d.fitBadge !== "Strong Fit") return false;
      if (fitView === "out" && d.fitBadge !== "Out of Box") return false;
      if (firms.length && !firms.includes(d.brokerFirm ?? "")) return false;
      if (sectors.length && !sectors.some((s) => (s.startsWith("S:") ? d.sector === s.slice(2) : d.subVertical === s.slice(2)))) return false;
      if (srcSel.length && !srcSel.some((s) => (s.startsWith("T:") ? d.sourceFeedTier === s.slice(2) : d.sourcePlatform === s.slice(2)))) return false;
      if (statuses.length && !statuses.includes(d.status)) return false;
      if (assignees.length && !assignees.some((a) => (a === "__me" ? d.assignedTo === props.currentUser : a === "__none" ? !d.assignedTo : d.assignedTo === a))) return false;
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
        const hay = [d.title, d.summary, d.brokerFirm, d.contactName, d.email, d.city, d.state, d.zip, d.locationText, d.sector, d.subVertical, d.sourcePlatform, d.notes, d.assignedTo].join(" ").toLowerCase();
        if (!needle.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }, [dateFiltered, q, fitView, firms, sectors, srcSel, statuses, tEbitda, tMargin, t60, tRadius, tOutside, tStates, hideSpoken, listingSel, assignees, props.currentUser, drive]);

  const sorted = useMemo(() => {
    const val = (d: DealDTO): number | null => {
      switch (sort.key) {
        case "date": return new Date(d.dateAdded).getTime();
        case "revenue": return d.revenue;
        case "ebitda": return d.ebitda;
        case "margin": return ebitdaMargin(d.revenue, d.ebitda);
        case "cashFlow": return d.cashFlow;
        case "asking": return d.askingPrice;
        case "multiple": return multiple(d.askingPrice, d.ebitda);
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
    const weekAgo = Date.now() - 7 * 86_400_000;
    return {
      inView: sorted.length,
      strong: sorted.filter((d) => d.fitBadge === "Strong Fit").length,
      newWeek: sorted.filter((d) => +new Date(d.dateAdded) >= weekAgo).length,
      active: sorted.filter((d) => d.status === "NDA Sent" || d.status === "CIM Received").length,
      within60: sorted.filter((d) => (drive(d).minutes ?? Infinity) <= 60).length,
      mine: sorted.filter((d) => d.assignedTo === props.currentUser).length,
      inRadius: sorted.filter((d) => withinRadius(d.driveMinutes, d.driveMiles) === true).length,
      hidden: dateFiltered.filter((d) => d.fitBadge === "Out of Box").length,
      spoken: dateFiltered.filter((d) => SPOKEN_FOR.includes(d.listingStatus) && (fitView === "all" || d.fitBadge !== "Out of Box")).length,
    };
  }, [sorted, dateFiltered, fitView, drive, props.currentUser]);

  const anyFilter = q || date !== "all" || firms.length || sectors.length || srcSel.length || statuses.length || tEbitda || tMargin || t60 || tRadius || tOutside || tStates || !hideSpoken || listingSel.length || assignees.length || fitView !== "priority";
  const clearAll = () => {
    setQ(""); setDate("all"); setFrom(""); setTo(""); setFirms([]); setSectors([]); setSrcSel([]); setStatuses([]);
    setTEbitda(false); setTMargin(false); setT60(false); setTRadius(false); setTOutside(false); setTStates(false); setHideSpoken(true); setListingSel([]); setAssignees([]); setFitView("priority");
  };

  const patchDeal = useCallback(
    async (id: string, patch: Record<string, unknown>): Promise<DealDTO | string> => {
      const res = await fetch(`/api/deals/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 && (body as { error?: string }).error === "conflict") {
        void reload(); // show the teammate's claim right away
        return (body as { message?: string }).message ?? "A teammate changed this deal — reloaded.";
      }
      if (!res.ok) return (body as { error?: string }).error ?? `Save failed (${res.status})`;
      upsert(body as DealDTO);
      return body as DealDTO;
    },
    [upsert, reload],
  );

  const open = deals.find((d) => d.id === openId) ?? null;
  const headerSort = (key: SortKey, defDir: 1 | -1 = -1) => () => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: defDir }));

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Deal Pipeline"
        subtitle={
          <span className="num">
            Lower-middle-market opportunities scored against the LCP 2026 mandate · Last refreshed{" "}
            <span className="font-medium text-ink-2">{lastRefreshed ? fmtDateTime(lastRefreshed) : "never — click Refresh Deal Feed"}</span>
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

      {/* ── Sticky filter bar ── */}
      <div className="sticky top-0 z-30 border-b border-line bg-white/95 px-7 py-2.5 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search deals, brokers, firms, locations…"
              className="h-8 w-[280px] rounded-md border border-line bg-white pl-8 pr-7 text-[12px] outline-none placeholder:text-faint focus:border-gold"
            />
            {q && (
              <button className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink" onClick={() => setQ("")} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>
          <DateFilter value={date} onChange={setDate} from={from} to={to} setFrom={setFrom} setTo={setTo} />
          <MultiSelect label="Broker Firm" options={firmOptions} value={firms} onChange={setFirms} width={300} />
          <MultiSelect label="Sector" options={sectorOptions} value={sectors} onChange={setSectors} width={300} />
          <MultiSelect label="Source" options={sourceOptions} value={srcSel} onChange={setSrcSel} width={300} />
          <MultiSelect label="Status" options={statusOptions} value={statuses} onChange={setStatuses} searchable={false} width={220} />
          <MultiSelect label="Listing" options={listingOptions} value={listingSel} onChange={setListingSel} searchable={false} width={230} />
          <MultiSelect label="Assigned" options={assigneeOptions} value={assignees} onChange={setAssignees} width={260} />
          <OriginControl o={origin} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="flex h-8 items-center rounded-md border border-line bg-alabaster p-0.5 text-[12px]">
            {(
              [
                ["priority", "Strong + Partial"],
                ["strong", "Strong Fit"],
                ["all", "All"],
                ["out", "Out of Box"],
              ] as [FitView, string][]
            ).map(([v, l]) => (
              <button key={v} onClick={() => setFitView(v)} className={cx("h-full rounded px-2.5 transition-colors", fitView === v ? "bg-white font-medium text-ink shadow-[0_0_0_1px_#E2E8F0]" : "text-muted hover:text-ink")}>
                {l}
              </button>
            ))}
          </div>
          <span className="mx-1 h-5 w-px bg-line" />
          <Toggle on={tEbitda} onChange={setTEbitda}>Target EBITDA ($1M–$15M)</Toggle>
          <Toggle on={tMargin} onChange={setTMargin}>10%+ Margin</Toggle>
          <Toggle on={t60} onChange={setT60}>Within 60m of {origin.isCustom ? origin.label : "Great Neck"}</Toggle>
          <Toggle on={tRadius} onChange={setTRadius}>Within 120 min / 60 mi</Toggle>
          <Toggle on={tOutside} onChange={setTOutside}>⚑ Outside radius only</Toggle>
          <Toggle on={tStates} onChange={setTStates}>NY/NJ/CT/PA/MA Only</Toggle>
          <Toggle on={hideSpoken && !listingSel.length} onChange={(v) => { setHideSpoken(v); setListingSel([]); }}>Hide Under Contract / Accepted Offer</Toggle>
          {anyFilter ? (
            <button onClick={clearAll} className="ml-1 text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline">
              Reset filters
            </button>
          ) : null}
        </div>
      </div>

      {/* ── Stats strip ── */}
      <div className="grid grid-cols-6 border-b border-line bg-white">
        <Stat label="Deals in view" value={stats.inView} />
        <Stat label="Strong Fit" value={stats.strong} accent />
        <Stat label="Assigned to me" value={stats.mine} />
        <Stat label="NDA / CIM in progress" value={stats.active} />
        <Stat label={`Within 60 min of ${origin.isCustom ? origin.label : "HQ"}`} value={stats.within60} />
        <Stat label="Within 120 min / 60 mi" value={stats.inRadius} />
      </div>

      {/* ── Table ── */}
      <div className="flex-1 px-7 py-5">
        <div className="scroll-thin overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[1480px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                <Th onClick={headerSort("date")} active={sort.key === "date"} dir={sort.dir} className="w-[104px]">Added</Th>
                <Th onClick={headerSort("fit", 1)} active={sort.key === "fit"} dir={sort.dir} className="w-[104px]">LCP Fit</Th>
                <Th className="min-w-[300px]">Deal</Th>
                <Th className="w-[150px]">Source</Th>
                <Th onClick={headerSort("revenue")} active={sort.key === "revenue"} dir={sort.dir} right>Revenue</Th>
                <Th onClick={headerSort("ebitda")} active={sort.key === "ebitda"} dir={sort.dir} right>EBITDA · Margin</Th>
                <Th onClick={headerSort("cashFlow")} active={sort.key === "cashFlow"} dir={sort.dir} right>CF / SDE</Th>
                <Th onClick={headerSort("asking")} active={sort.key === "asking"} dir={sort.dir} right>Asking · Multiple</Th>
                <Th className="w-[150px]">Location</Th>
                <Th onClick={headerSort("drive", 1)} active={sort.key === "drive"} dir={sort.dir} right>{origin.isCustom ? `Drive · ${origin.label}` : "Drive from HQ"}</Th>
                <Th className="w-[190px]">Broker</Th>
                <Th onClick={headerSort("status", 1)} active={sort.key === "status"} dir={sort.dir} className="w-[140px]">Status · Owner</Th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((d) => (
                <DealRow key={d.id} d={d} drive={drive(d)} customOrigin={origin.isCustom} me={props.currentUser} selected={d.id === openId} onOpen={() => setOpenId(d.id)} team={team} onStatus={(s) => patchDeal(d.id, { status: s })} onAssign={async (name) => { const r = await patchDeal(d.id, { assignedTo: name, ifAssignedTo: d.assignedTo }); if (typeof r === "string") window.alert(r); }} />
              ))}
            </tbody>
          </table>
          {sorted.length === 0 && (
            <div className="px-6 py-14 text-center">
              <div className="font-serif text-[18px] text-ink">No deals match these filters</div>
              <div className="mt-1 text-[12px] text-muted">
                {stats.hidden > 0 && fitView === "priority" ? `${stats.hidden} Out of Box deals are hidden by the default view. ` : ""}
                <button className="text-gold-deep underline underline-offset-2" onClick={clearAll}>Reset filters</button>
              </div>
            </div>
          )}
        </div>
        <div className="num mt-2.5 flex justify-between text-[11px] text-faint">
          <span>
            Showing {sorted.length} of {deals.length} deals
            {fitView === "priority" && stats.hidden > 0 && (
              <>
                {" "}· {stats.hidden} Out of Box hidden ·{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setFitView("all")}>show all</button>
              </>
            )}
            {hideSpoken && !listingSel.length && stats.spoken > 0 && (
              <>
                {" "}· {stats.spoken} under contract / accepted offer hidden ·{" "}
                <button className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setHideSpoken(false)}>show</button>
              </>
            )}
          </span>
          <span>
            Drive times from {origin.isCustom ? `${origin.fullLabel} (your origin)` : "16 Old Mill Road, Great Neck, NY 11023"} · ≤60 min gold · ≤90 min slate · ⚑ radius flag always measured from Great Neck HQ
          </span>
        </div>
      </div>

      {open && <DealDrawer key={open.id} deal={open} sources={props.sources} contacts={props.contacts} currentUser={props.currentUser} team={team} onTeamChange={setTeam} customDrive={origin.isCustom ? { ...drive(open), label: origin.fullLabel } : null} onClose={() => setOpenId(null)} onPatch={(p) => patchDeal(open.id, p)} onDeleted={() => { setDeals((ds) => ds.filter((x) => x.id !== open.id)); setOpenId(null); }} />}
      {importOpen && (
        <QuickImport
          sources={props.sources}
          initialSourceId={props.initialImportSource}
          onClose={() => setImportOpen(false)}
          onCreated={(d) => {
            upsert(d);
            setImportOpen(false);
            setOpenId(d.id);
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

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="border-r border-line px-7 py-3 last:border-r-0">
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">{label}</div>
      <div className={cx("num mt-0.5 font-serif text-[24px] leading-tight", accent ? "text-gold-deep" : "text-ink")}>{value}</div>
    </div>
  );
}

function Th({ children, onClick, active, dir, right, className }: { children: React.ReactNode; onClick?: () => void; active?: boolean; dir?: 1 | -1; right?: boolean; className?: string }) {
  return (
    <th className={cx("whitespace-nowrap px-3 py-2.5 font-semibold", right && "text-right", className)}>
      {onClick ? (
        <button onClick={onClick} className={cx("inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-ink", active && "text-ink")}>
          {children}
          {active && (dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

function DealRow({ d, drive, customOrigin, me, team, selected, onOpen, onStatus, onAssign }: { d: DealDTO; drive: DriveView; customOrigin: boolean; me: string; team: TeamMemberLite[]; selected: boolean; onOpen: () => void; onStatus: (s: string) => void; onAssign: (name: string | null) => void }) {
  const assignNames = [...new Set([...team.map((m) => m.name), ...(d.assignedTo ? [d.assignedTo] : [])])].sort();
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  const rel = relativeDay(d.dateAdded);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <tr onClick={onOpen} className={cx("cursor-pointer border-b border-line-2 align-top transition-colors last:border-b-0", selected ? "bg-gold-soft/60" : "hover:bg-alabaster", d.fitBadge === "Out of Box" && "opacity-70")}>
      <td className="px-3 py-3">
        <div className="text-[12px] text-ink-2">{fmtDate(d.dateAdded).replace(/, \d{4}$/, "")}</div>
        <Chip tone={rel === "New Today" ? "gold" : "faint"} className="mt-1">{rel}</Chip>
      </td>
      <td className="px-3 py-3">
        <FitBadge fit={d.fitBadge} />
      </td>
      <td className="px-3 py-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0">
            <div className="font-serif text-[15px] font-medium leading-snug text-ink">{d.title}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {d.sector && d.sector !== "Other" ? <Chip tone="ink">{d.sector}</Chip> : <Chip tone="faint">{d.subVertical ?? "Unclassified"}</Chip>}
              {d.subVertical && d.sector !== "Other" && <Chip>{d.subVertical}</Chip>}
              {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
              {withinRadius(d.driveMinutes, d.driveMiles) === false && <Chip tone="neg" title="Beyond 120 min / 60 mi of Great Neck — kept because financials meet the size mandate">⚑ Outside radius</Chip>}
              {d.origin === "seed" && <Chip tone="faint" title="Fictional sample deal seeded for demonstration">Sample</Chip>}
              {d.origin === "import" && <Chip tone="faint">Imported</Chip>}
            </div>
            {d.summary && <p className="mt-1.5 line-clamp-2 max-w-[400px] text-[12px] leading-[1.45] text-muted">{d.summary}</p>}
          </div>
        </div>
      </td>
      <td className="px-3 py-3">
        <div className="text-[12px] font-medium text-ink-2">{d.sourcePlatform ?? "—"}</div>
        {d.listingUrl && (
          <a href={d.listingUrl} target="_blank" rel="noreferrer" onClick={stop} className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-gold-deep hover:underline">
            View listing <ExternalLink size={10} />
          </a>
        )}
      </td>
      <td className="num px-3 py-3 text-right text-[12.5px] text-ink">{fmtMoney(d.revenue)}</td>
      <td className="num px-3 py-3 text-right">
        <div className="text-[12.5px] font-medium text-ink">{fmtMoney(d.ebitda)}</div>
        {margin != null && <div className={cx("mt-0.5 text-[11px]", margin >= MARGIN_TARGET ? "font-medium text-pos" : "text-neg")}>{fmtPct(margin)}{margin >= MARGIN_TARGET ? " ✓" : ""}</div>}
      </td>
      <td className="num px-3 py-3 text-right text-[12.5px] text-ink-2">{fmtMoney(d.cashFlow)}</td>
      <td className="num px-3 py-3 text-right">
        <div className="text-[12.5px] text-ink">{fmtMoney(d.askingPrice)}</div>
        {mult != null && <Chip tone={mult <= 6 ? "default" : "faint"} className="mt-0.5">{fmtMultiple(mult)} EBITDA</Chip>}
      </td>
      <td className="px-3 py-3 text-[12px]">
        <div className="text-ink-2">{[d.city, d.state].filter(Boolean).join(", ") || d.locationText || "—"}</div>
        {d.zip && <div className="num text-[11px] text-faint">{d.zip}</div>}
        {!d.city && d.locationText && d.state && <div className="text-[11px] text-faint">{d.locationText}</div>}
      </td>
      <td className="num px-3 py-3 text-right">
        <DriveBadge minutes={drive.minutes} miles={drive.miles} method={drive.method} radiusAware={!customOrigin} />
      </td>
      <td className="px-3 py-3 text-[12px]">
        <div className="font-medium text-ink-2">{d.brokerFirm ?? "—"}</div>
        <div className="flex items-center gap-1 text-muted">
          {d.contactName ?? "—"}
          {d.contactExisting && <Chip tone="gold" className="px-1 text-[9.5px]" title="Existing LCP broker relationship">LCP</Chip>}
        </div>
        <div className="mt-1 flex gap-1" onClick={stop}>
          {d.workPhone && <IconLink href={telHref(d.workPhone)!} title={`Work ${d.workPhone}`}><Phone size={11} /></IconLink>}
          {d.directPhone && <IconLink href={telHref(d.directPhone)!} title={`Direct ${d.directPhone}`}><Phone size={11} className="text-gold-deep" /></IconLink>}
          {d.email && <IconLink href={`mailto:${d.email}`} title={d.email}><Mail size={11} /></IconLink>}
        </div>
      </td>
      <td className="px-3 py-3" onClick={stop}>
        <StatusSelect value={d.status} onChange={onStatus} />
        {d.status === "Passed" && d.passReason && <div className="mt-1 text-[10.5px] leading-tight text-faint">{d.passReason}</div>}
        <div className={cx("mt-1.5 flex items-center gap-1 text-[11px]", d.assignedTo ? (d.assignedTo === me ? "font-medium text-gold-deep" : "text-ink-2") : "text-faint")} title={d.assignedAt ? `Assigned ${new Date(d.assignedAt).toLocaleString()}` : undefined}>
          <UserRound size={11} />
          <select
            value={d.assignedTo ?? ""}
            onChange={(e) => onAssign(e.target.value || null)}
            aria-label="Assigned to"
            className="min-w-0 max-w-[130px] cursor-pointer truncate rounded border border-transparent bg-transparent py-0.5 pr-1 text-[11px] outline-none hover:border-line focus:border-gold"
          >
            <option value="">Unassigned</option>
            {assignNames.map((n) => (
              <option key={n} value={n}>
                {n === me ? `${n} (you)` : n}
              </option>
            ))}
          </select>
        </div>
      </td>
    </tr>
  );
}

export function ListingBadge({ status }: { status: string }) {
  const tone = status === "Sold" ? "faint" : status === "Under Contract" ? "neg" : "gold";
  return (
    <Chip tone={tone} title="Broker's listing status — the seller has committed to another buyer">
      {status === "Accepted Offer" ? "Accepted offer" : status === "Under Contract" ? "Under contract" : status}
    </Chip>
  );
}

function IconLink({ href, title, children }: { href: string; title: string; children: React.ReactNode }) {
  return (
    <a href={href} title={title} className="inline-flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:border-gold hover:text-ink">
      {children}
    </a>
  );
}

export function DriveBadge({ minutes, miles, method, large, radiusAware = true }: { minutes: number | null; miles: number | null; method: string | null; large?: boolean; radiusAware?: boolean }) {
  if (minutes == null) return <span className="text-[12px] text-faint">—</span>;
  const outside = radiusAware && withinRadius(minutes, miles) === false;
  const tone = minutes <= 60 ? "border-gold bg-gold-soft text-gold-deep" : minutes <= 90 ? "border-[#cbd5e1] bg-line-2 text-ink-2" : outside ? "border-[#fecdca] bg-neg-soft text-neg" : "border-line text-ink-2";
  return (
    <div className="inline-flex flex-col items-end">
      <span className={cx("num inline-flex items-center rounded border px-1.5 font-medium", large ? "py-0.5 text-[13px]" : "py-px text-[11.5px]", tone)} title={`${outside ? "Outside LCP radius (120 min / 60 mi). " : ""}${method === "estimate" ? "Straight-line estimate (routing unavailable)" : method === "google" ? "Google Maps (traffic-aware)" : "OSRM free-flow routing"}`}>
        {method === "estimate" ? "~" : ""}
        {fmtDrive(minutes)}
      </span>
      {miles != null && <span className="num mt-0.5 text-[10.5px] text-faint">{Math.round(miles)} mi</span>}
    </div>
  );
}

export function StatusSelect({ value, onChange, className }: { value: string; onChange: (s: string) => void; className?: string }) {
  const tone: Record<string, string> = {
    New: "border-line text-ink-2",
    Reviewing: "border-[#cbd5e1] bg-line-2 text-ink",
    "NDA Sent": "border-gold-line bg-gold-soft text-gold-deep",
    "CIM Received": "border-gold bg-gold text-white",
    Passed: "border-line bg-alabaster text-faint",
  };
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cx("h-7 w-full cursor-pointer rounded-md border bg-white px-1.5 text-[12px] font-medium outline-none focus:border-gold", tone[value], className)}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>{s}</option>
      ))}
    </select>
  );
}

function DateFilter({ value, onChange, from, to, setFrom, setTo }: { value: DateRange; onChange: (v: DateRange) => void; from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  const label = value === "custom" && (from || to) ? `${from || "…"} → ${to || "…"}` : DATE_LABEL[value];
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px]", value !== "all" ? "border-gold-line bg-gold-soft" : "border-line bg-white text-ink-2 hover:border-[#cbd5e1]")}>
        <span className="text-muted">Date Added:</span>
        <span className="num font-medium">{label}</span>
      </button>
      {open && (
        <div className="fade-in absolute left-0 top-9 z-40 w-[250px] rounded-lg border border-line bg-white py-1 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]">
          {(Object.keys(DATE_LABEL) as DateRange[]).map((k) => (
            <button
              key={k}
              onClick={() => {
                onChange(k);
                if (k !== "custom") setOpen(false);
              }}
              className={cx("flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px] hover:bg-line-2", value === k && "font-medium text-gold-deep")}
            >
              {DATE_LABEL[k]}
              {value === k && <span className="text-gold">◆</span>}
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
