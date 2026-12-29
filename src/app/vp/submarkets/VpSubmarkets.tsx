"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Printer, Search } from "lucide-react";
import { cx } from "@/lib/format";
import { Button } from "@/components/ui";
import { YIELD_HURDLE_CAP } from "@/lib/vp/scoring";
import { BedroomBars, C, CompareBars, CompBars, CrimeGauge, DataTable, Donut, GroupBars, NoData, PriceScatter, RentGrowthChart, RentPathChart, SupplyChart, UnemploymentChart } from "./SubmarketCharts";
import { addressId, CORE_MARKETS, parseAddressId, RADII, type AreaMiss, type AreaOption, type BedroomRow, type Building as BuildingData, type RecordedDoc, type Metric, type Src, type SubmarketReport } from "@/lib/vp/submarket-types";

/**
 * This page is always light (it is also the printed memo): the wrapper pins the light tokens whatever the portal
 * theme is. The print rules live here, not in globals.css, so they only exist while this page is mounted.
 */
const STYLE = `
.vp-submarket{color-scheme:light;--color-alabaster:#f6f7f9;--color-surface:#fff;--color-ink:#0b1526;--color-ink-2:#2b3a52;--color-muted:#5b6b82;--color-faint:#66758a;--color-line:#e3e8ef;--color-line-2:#f0f3f7;--color-line-strong:#cbd4df;--color-accent:#1d3a63;--color-accent-deep:#142a4a;--color-accent-soft:#eef3fa;--color-accent-line:#c9d7ea;--color-on-accent:#fff;--color-pos:#047857;--color-neg:#b42318;--color-warn:#b45309;--shadow-tint:11 21 38}
@media print{
@page{size:letter portrait;margin:12mm}
html,body,.vp-theme,.vp-submarket{background:#fff!important;min-height:0!important}
.vp-theme aside,.vp-theme header.reveal-side,.reveal-curtain,.no-print{display:none!important}
.vp-submarket,.vp-submarket *{animation:none!important;transition:none!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.vp-submarket .keep{break-inside:avoid}
.vp-submarket .overflow-x-auto{overflow:visible}
.vp-submarket table{min-width:0!important}
.vp-submarket tr{break-inside:avoid}
.vp-submarket thead{display:table-header-group}
.vp-submarket th{padding:4px 5px;font-size:9.5px}
.vp-submarket td{padding:4px 5px;font-size:10.5px;line-height:1.3}
.vp-submarket li{font-size:9.5px;line-height:1.4}
.vp-submarket .method td{font-size:8.2px;padding:1px 5px;line-height:1.2}
.vp-submarket .method td:nth-child(4){white-space:nowrap}
.vp-submarket .method-notes li{font-size:8.4px;line-height:1.25}
.vp-submarket .chart-legend{margin-bottom:2px;font-size:9.5px}
}`;

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const compact = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e5 ? `${Math.round(v / 1000)}K` : n0(v));
const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
const pct = (v: number | null) => (v == null ? "—" : `${sign(Number(v.toFixed(1)))}${Math.abs(v).toFixed(1)}%`);
/** Census caps published medians: 3,501 means "$3,500 or more", 250,001 means "$250,000 or more". */
const acsMoney = (v: number | null, top = 3501) => (v == null ? "—" : v >= top ? `$${n0(top - 1)}+` : `$${n0(v)}`);
const usd = (v: number | null) => (v == null ? "—" : `$${n0(v)}`);

function show(m: Metric): string {
  if (m.value == null) return "—";
  if (m.key === "income") return acsMoney(m.value, 250001);
  if (m.fmt === "signedPct") return pct(m.value);
  if (m.fmt === "pct") return `${m.value.toFixed(1)}%`;
  if (m.fmt === "money") return usd(m.value);
  if (m.fmt === "signedInt") return `${sign(Math.round(m.value))}${n0(Math.abs(m.value))}`;
  return n0(m.value);
}

const CARD = "rounded-lg border border-line bg-surface";
const TH = "px-3 py-2.5 text-right text-[11px] font-medium text-muted first:pl-6 first:text-left last:pr-6 print:first:pl-3 print:last:pr-3";
const TD = "num px-3 py-3 text-right text-[13px] text-ink first:pl-6 first:text-left last:pr-6 print:first:pl-3 print:last:pr-3";
const PAIR = "grid grid-cols-1 gap-6 lg:grid-cols-2 print:grid-cols-2 print:gap-2.5";

const SHORT: Record<string, string> = {
  "Modeled from Zillow ZORI + HUD ratios": "Zillow ZORI + HUD ratios",
  "Zillow Observed Rent Index (ZORI)": "Zillow ZORI",
  "HUD Small Area Fair Market Rents": "HUD FMR",
  "Census ACS 5-Year": "Census ACS",
  "BLS Local Area Unemployment (LAUS)": "BLS",
  "Census Building Permits Survey": "Census permits",
  "NYPD Complaint Data": "NYPD",
  "FBI Crime in the U.S.": "FBI",
  "NY State Index Crimes by County": "NY State",
};
type Tag = "Published" | "Proxy" | "Estimate" | "Forecast" | "Not published";
/** The one muted line under a heading: source · period · label. Full details are in Sources & Methodology. */
const line = (src: Src | null | undefined, basis?: Tag, more?: string) =>
  [src && (SHORT[src.name] ?? src.name), src?.period, more, basis].filter(Boolean).join(" · ");

/** Why the Census "median paid" sits below asking rents: shown under the Rents heading and in Sources & Methodology. */
const PAID_RENT_NOTE = "Census median paid rent includes older leases and mixed or rent-stabilized buildings, which can pull the median below true free-market asking comps.";

/** Shown only when a figure had to roll up to the county or borough. */
function ProxyPill({ text }: { text?: string | null }) {
  return text ? <span className="inline-block rounded-full border border-[#f0d9b5] bg-[#fdf6ea] px-2 py-0.5 text-[10.5px] font-medium leading-[1.35] text-warn print:px-1.5 print:text-[8px]">{text}</span> : null;
}

function Section({ id, title, pageBreak, scope, proxy, note, children }: { id: string; title: string; pageBreak?: boolean; scope?: string; proxy?: string | null; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cx("scroll-mt-28 space-y-6 md:scroll-mt-16 print:space-y-2.5", id !== "rents" && "keep", pageBreak && "print:break-before-page")}>
      <div className="print:break-after-avoid">
        <h2 id={`${id}-title`} className="font-serif text-[21px] font-medium leading-tight tracking-tight print:text-[17px]">{title}</h2>
        {(scope || proxy) && <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink-2 print:mt-0.5 print:text-[10.5px] print:leading-[1.4]">{scope}<ProxyPill text={proxy} /></div>}
        {note && <p className="mt-1 text-[12px] text-muted print:mt-0 print:text-[10px] print:leading-[1.5]">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function ChartCard({ title, note, proxy, wide, children }: { title: string; note?: string; proxy?: string | null; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={cx(CARD, "keep min-w-0 p-6 print:break-inside-avoid print:p-3", wide && "print:col-span-2")}>
      <h3 className="text-[15px] font-semibold leading-snug text-ink print:text-[12px]">{title}</h3>
      {note && <p className="mt-0.5 text-[11.5px] text-muted print:text-[9px]">{note}</p>}
      {proxy && <div className="mt-1.5"><ProxyPill text={proxy} /></div>}
      <div className="mt-4 print:mt-2">{children}</div>
    </div>
  );
}

function Kpi({ label, scope, proxy, value, sub, pill, small }: { label: string; scope?: string; proxy?: string | null; value: string | null; sub?: string; pill?: string; small?: boolean }) {
  return (
    <div className={cx(CARD, "keep min-w-0 print:p-2.5", small ? "p-4" : "p-5")}>
      <div className="text-[12px] font-medium text-muted print:text-[9.5px]">{label}</div>
      {scope && <div className={cx("mt-0.5 text-[11.5px] leading-[1.4] text-ink-2 print:text-[8.5px]", !small && "xl:min-h-8 print:min-h-[24px]")}>{scope}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 print:mt-1">
        {value == null
          ? <span className="text-[17px] font-medium leading-[28px] text-muted print:text-[12px] print:leading-[20px]">Not published</span>
          : <span className={cx("num font-semibold leading-none tracking-tight text-ink print:text-[18px]", small ? "text-[22px]" : "text-[28px]")}>{value}</span>}
        {pill && <span className="num whitespace-nowrap rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent print:px-1.5 print:text-[8.5px]">{pill}</span>}
      </div>
      {sub && <div className="mt-2 text-[11px] leading-[1.45] text-muted print:mt-1 print:text-[8.5px]">{sub}</div>}
      {proxy && <div className="mt-2 print:mt-1"><ProxyPill text={proxy} /></div>}
    </div>
  );
}

type Found = { areas: AreaOption[]; hint?: string };
/** A street address gets an "exact address" choice first; its nearest areas follow. */
const isExact = (a: AreaOption) => a.id.startsWith("addr:");
const withExact = (f: (Found & { q: string }) | null): AreaOption[] => (!f ? [] : f.hint && /^\d+[\w/-]*\s/.test(f.q) ? [{ id: addressId(f.q.slice(0, 200)), label: f.q, sub: "Exact address" }, ...f.areas] : f.areas);

function AreaSearch({ onPick }: { onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<(Found & { q: string }) | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const term = q.trim();

  const lookup = useCallback(async (text: string, signal?: AbortSignal): Promise<Found | null> => {
    const res = await fetch(`/api/vp/submarket?q=${encodeURIComponent(text)}`, { signal }).catch(() => null);
    if (!res?.ok) return null;
    return (await res.json()) as Found;
  }, []);

  useEffect(() => {
    if (term.length < 2) return setFound(null);
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      const hit = await lookup(term, ctl.signal);
      if (hit && !ctl.signal.aborted) {
        setFound({ q: term, ...hit });
        setAt(0);
      }
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [term, lookup]);

  const pick = (a: AreaOption) => {
    setQ("");
    setOpen(false);
    onPick(a.id);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (term.length < 2) return;
    // Enter can beat the debounce: look the typed text up now rather than using an older list
    const fresh = found?.q === term;
    const hit = fresh ? found : await lookup(term);
    if (!hit) return;
    const areas = withExact({ ...hit, q: term });
    if (areas.length) return pick(areas[fresh ? Math.min(at, areas.length - 1) : 0]);
    setFound({ ...hit, q: term });
    setOpen(true);
  };
  const areas = withExact(found);
  return (
    <form onSubmit={submit} className="relative w-full max-w-[460px]" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if ((e.key === "ArrowDown" || e.key === "ArrowUp") && areas.length) {
            e.preventDefault();
            setAt((i) => (i + (e.key === "ArrowDown" ? 1 : areas.length - 1)) % areas.length);
          }
        }}
        role="combobox"
        aria-expanded={open && !!found}
        aria-controls="submarket-options"
        aria-activedescendant={open && areas.length ? `submarket-option-${at}` : undefined}
        aria-label="Search by address, neighborhood, city, ZIP or county"
        placeholder="Address, neighborhood, city, ZIP or county"
        autoComplete="off"
        className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[13px] text-ink outline-none placeholder:text-muted focus:border-accent"
      />
      {open && found && (
        <div className="absolute inset-x-0 top-11 z-30 overflow-hidden rounded-md border border-line bg-surface shadow-[0_12px_32px_-12px_rgb(11_21_38/0.3)]">
          <ul id="submarket-options" role="listbox" className="py-1">
            {areas.length === 0 && <li className="px-3 py-2 text-[12.5px] text-muted">No match in NY, NJ or CT. Try a ZIP or a nearby city.</li>}
            {areas.map((a, i) => (
              <Fragment key={a.id}>
                {found.hint && i === (isExact(areas[0]) ? 1 : 0) && <li role="presentation" className={cx("px-3 py-2 text-[11.5px] text-muted", i > 0 && "mt-1 border-t border-line-2")}>{found.hint}</li>}
              <li id={`submarket-option-${i}`} role="option" aria-selected={i === at}>
                <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(a)} onMouseEnter={() => setAt(i)} className={cx("flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left", i === at && "bg-accent-soft")}>
                  <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink">{isExact(a) && <MapPin size={13} className="shrink-0 text-accent" />}<span className="truncate">{a.label}</span></span>
                  <span className={cx("text-[11px] text-muted", isExact(a) ? "shrink-0" : "truncate")}>{a.sub}</span>
                </button>
              </li>
              </Fragment>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

export function VpSubmarkets({ initialArea }: { initialArea: string }) {
  const [area, setArea] = useState(initialArea);
  const [report, setReport] = useState<SubmarketReport | null>(null);
  const [error, setError] = useState<AreaMiss | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loading = !error && report?.id !== area;
  const title = useRef("");

  useEffect(() => {
    const ctl = new AbortController();
    setError(null);
    fetch(`/api/vp/submarket?area=${encodeURIComponent(area)}`, { signal: ctl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (ctl.signal.aborted) return;
        if (!res.ok || !body) return setError({ error: body?.error ?? "The report couldn't be loaded.", options: body?.options ?? [] });
        setReport(body as SubmarketReport);
      })
      .catch(() => !ctl.signal.aborted && setError({ error: "The report couldn't be loaded. Check your connection.", options: [] }));
    return () => ctl.abort();
  }, [area, attempt]);

  const go = (id: string) => {
    setArea(id);
    window.history.replaceState(null, "", `/vp/submarkets?area=${encodeURIComponent(id)}`); // shareable link
  };
  const print = () => {
    if (!report) return;
    // browsers use the document title as the PDF's file name
    title.current = document.title;
    document.title = `Submarket Report - ${report.label.replace(/[^\w ]+/g, "")} - ${new Date().toISOString().slice(0, 10)}`;
    window.addEventListener("afterprint", () => (document.title = title.current), { once: true });
    window.print();
  };

  return (
    <div className="vp-submarket min-h-screen bg-alabaster text-ink">
      <style dangerouslySetInnerHTML={{ __html: STYLE }} />
      <header className="no-print border-b border-line bg-surface px-4 pb-4 pt-5 md:px-8 md:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="font-serif text-[23px] font-medium leading-tight tracking-tight md:text-[27px]">Submarket Analysis</h1>
            <p className="mt-1 text-[12px] text-muted">Rents, sales, crime, supply and demographics for NY, NJ and CT</p>
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-3 max-md:justify-start">
            <AreaSearch onPick={go} />
            <Button variant="primary" onClick={print} disabled={!report || loading || !!error}>
              <Printer size={14} /> Print / Export Report
            </Button>
          </div>
        </div>
        <div className="mt-4">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Core markets">
            {CORE_MARKETS.map((m) => (
              <button key={m.id} type="button" onClick={() => go(m.id)} aria-pressed={area === m.id} className={cx("press h-8 rounded-full border px-3 text-[12px] font-medium transition-colors", area === m.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-line-2")}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="px-4 py-6 md:px-8 print:p-0">
        {error ? (
          <div role="alert" className={cx(CARD, "flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-[13px] text-ink-2")}>
            <span className="max-w-[80ch]">{error.error}</span>
            <div className="flex flex-wrap gap-2">
              {error.options.map((o) => <Button key={o.id} onClick={() => go(o.id)}>{o.label}</Button>)}
              <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
            </div>
          </div>
        ) : !report ? (
          <div role="status" className="flex items-center gap-2 py-16 text-[13px] text-muted">
            <Loader2 size={15} className="animate-spin" /> Reading public data sources…
          </div>
        ) : (
          <div aria-busy={loading} className={cx("space-y-8 transition-opacity print:space-y-4", loading && "pointer-events-none opacity-50")}>
            <Report r={report} loading={loading} onPick={go} />
          </div>
        )}
      </div>
    </div>
  );
}

const JUMPS = [["building", "Building"], ["rents", "Rents"], ["sales", "Sales & Cap Rates"], ["crime", "Crime & Safety"], ["supply", "Supply & Jobs"], ["demographics", "Demographics"]] as const;
function JumpBar({ building }: { building: boolean }) {
  const jumps = JUMPS.filter(([id]) => building || id !== "building");
  const [at, setAt] = useState<string>(building ? "building" : "rents");
  useEffect(() => {
    const seen = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setAt(e.target.id)), { rootMargin: "-20% 0px -70% 0px" });
    JUMPS.forEach(([id]) => {
      const el = document.getElementById(id);
      if (el) seen.observe(el);
    });
    return () => seen.disconnect();
  }, [building]);
  return (
    <nav aria-label="Report sections" className="no-print sticky top-14 z-20 -mx-4 border-y border-line bg-surface px-4 md:top-0 md:-mx-8 md:px-8">
      <div className="scroll-thin flex gap-6 overflow-x-auto">
        {jumps.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={at === id ? "location" : undefined} className={cx("-mb-px whitespace-nowrap border-b-2 py-2.5 text-[12.5px] font-medium transition-colors", at === id ? "border-accent text-accent" : "border-transparent text-muted hover:text-ink")}>{label}</a>
        ))}
      </div>
    </nav>
  );
}

const LINK = "font-medium text-ink-2 underline decoration-line-strong underline-offset-2 hover:decoration-accent";

function Report({ r, loading, onPick }: { r: SubmarketReport; loading: boolean; onPick: (id: string) => void }) {
  const made = new Date(r.generatedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="hidden text-[11px] text-muted print:block">Value Partners · Submarket Report</div>
          <h2 className="flex items-center gap-2 font-serif text-[26px] font-medium leading-tight tracking-tight">
            {r.label}
            {loading && <Loader2 size={15} className="no-print animate-spin text-muted" aria-label="Loading" />}
          </h2>
          <p className="mt-1 text-[12px] text-muted">
            {r.sub} · {made}
            {r.fallbacks.length > 0 && <> · <span className="text-warn">Saved figures in use for {r.fallbacks.join(", ")}</span></>}
          </p>
          {r.granularity.length > 0 && <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-accent-line bg-accent-soft px-3 py-1 text-[12px] font-medium text-accent print:mt-1.5 print:py-0.5 print:text-[10px]" aria-label="Areas used in this report"><MapPin size={12} aria-hidden />{r.granularity.join(" · ")}</div>}
        </div>
        {r.location && (
          <div className="no-print flex flex-wrap items-center gap-3 text-[11.5px]">
            <a href={`https://www.google.com/maps/search/?api=1&query=${r.location.lat.toFixed(6)},${r.location.lon.toFixed(6)}`} target="_blank" rel="noreferrer" className={cx(LINK, "inline-flex items-center gap-1")}><MapPin size={12} /> Check on map</a>
            <div className="flex overflow-hidden rounded-md border border-line bg-surface" role="group" aria-label="Radius around the address">
              {RADII.map((m) => (
                <button key={m} type="button" aria-pressed={r.location!.miles === m} onClick={() => onPick(addressId(parseAddressId(r.id)?.address ?? r.location!.address, m))} className={cx("h-8 px-3 text-[12px] font-medium", r.location!.miles === m ? "bg-accent text-on-accent" : "text-ink-2 hover:bg-line-2")}>
                  {m} mi
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {r.location && r.location.tracts < 6 && (
        <p className="text-[12px] text-ink-2"><span className="font-medium text-warn">Small sample.</span> Only {r.location.tracts} Census {r.location.tracts === 1 ? "tract falls" : "tracts fall"} in this radius, so growth and vacancy can swing widely.</p>
      )}

      <JumpBar key={String(!!r.building)} building={!!r.building} />
      <Headline r={r} />
      {r.building && (r.building.error != null ? <Section id="building" title="This Building"><p className="text-[12.5px] text-muted">{r.building.error}</p></Section> : <Building b={r.building} />)}
      <Rents r={r} />
      <Sales key={r.id} r={r} />
      <Crime r={r} />
      <Supply r={r} />
      <Demographics r={r} />
      <Methodology r={r} />
    </>
  );
}

const kpi = (r: SubmarketReport, key: string) => r.kpis.find((m) => m.key === key);
const capped = (v: number | null) => v != null && v >= 3501; // Census top code
const psf = (v: number | null) => (v == null ? "—" : `$${v.toFixed(2)}`);

function Headline({ r }: { r: SubmarketReport }) {
  const all = r.bedrooms.find((b) => b.label === "All units")!;
  const rooms = r.bedrooms.filter((b) => b.sf && b.marketRent && b.renterUnits);
  const growth = kpi(r, "rent-growth");
  const cap = r.sales.kpis.find((m) => m.key === "cap");
  const rentSrc = r.bedroomSources[0].src;
  const { rent, growth: grew, census } = r.scopes;
  const paidSrc = r.bedroomSources.find((x) => x.column === "Median paid")!.src;
  const gap = all.marketRent != null && all.acsRent != null && !capped(all.acsRent) ? all.marketRent - all.acsRent : null;
  // rent over space across the area's own studio to 3BR mix
  const space = rooms.reduce((t, b) => t + b.sf! * b.renterUnits!, 0);
  const rentPsf = space ? rooms.reduce((t, b) => t + b.marketRent! * b.renterUnits!, 0) / space : null;
  return (
    <div className="keep space-y-3 print:space-y-1.5">
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5 print:grid-cols-5 print:gap-2">
      <Kpi label="Typical Asking Rent" scope={rent.text} proxy={rent.proxy} value={all.marketRent == null ? null : usd(all.marketRent)} sub={line({ ...rentSrc, name: "Zillow ZORI" }, "Estimate")} />
      <Kpi label="Asking Rent Growth" scope={grew.text} proxy={grew.proxy} value={growth?.value == null ? null : show(growth)} sub={line(growth?.src, growth?.value == null ? undefined : "Published")} />
      <Kpi label="Overall Vacancy" scope={census.text} value={all.vacancy == null ? null : `${all.vacancy.toFixed(1)}%`} sub={line(paidSrc, "Published", "All rental units")} />
      <Kpi label="Median Rent Paid" scope={census.text} value={all.acsRent == null ? null : acsMoney(all.acsRent)} pill={gap == null ? undefined : `${sign(gap)}$${n0(Math.abs(gap))}/mo gap`} sub={line(paidSrc, "Published", gap == null ? undefined : "Gap to asking rent")} />
      {cap?.value != null
        ? <Kpi label="Avg Cap Rate" scope={cap.src?.geo} value={`${cap.value.toFixed(1)}%`} sub={`${cap.detail} · Estimate`} />
        : <Kpi label="Asking Rent $/SF (est.)" scope={rent.text} proxy={rent.proxy} value={rentPsf == null ? null : psf(rentPsf)} sub="Per month · Assumed unit sizes · Estimate" />}
    </div>
    {all.marketRent != null && <p className="max-w-[120ch] text-[12px] leading-[1.55] text-muted print:text-[9px] print:leading-[1.4]"><span className="font-medium text-ink-2">Rent gap:</span> Typical asking rent for market-rate units in this ZIP/area (Zillow ZORI), compared against what all existing tenants currently pay (Census median, including stabilized/older leases).</p>}
    </div>
  );
}

/** Label and value rows; a missing value says so. */
function Facts({ rows }: { rows: [string, React.ReactNode, string?][] }) {
  return (
    <dl className="text-[12.5px] print:text-[9.5px]">
      {rows.map(([k, v, note]) => (
        <div key={k} className="flex items-baseline justify-between gap-6 border-t border-line-2 py-2 first:border-0 first:pt-0 print:py-[2.5px] print:leading-[1.3]">
          <dt className="shrink-0 text-muted">{k}</dt>
          <dd className="num min-w-0 text-right font-medium text-ink">{v ?? <span className="font-normal text-muted">Not published</span>}{note && <span className="block text-[11.5px] font-normal text-muted print:text-[8.5px]">{note}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function Building({ b }: { b: BuildingData }) {
  const down = (what: string) => b.unavailable.includes(what);
  const off = "Couldn't be read just now";
  const stab = b.stabilized?.years.filter((y) => y.units != null).at(-1);
  const share = stab?.units != null && b.units && stab.units <= b.units ? `${Math.round((stab.units / b.units) * 100)}% of ${n0(b.units)} units` : undefined;
  const doc = (d: RecordedDoc | null, who: [string, string]): [React.ReactNode, string?] => [
    d ? `${usd(d.amount)}${d.date ? ` · ${d.date}` : ""}` : down("deeds and mortgages") ? off : b.deedNote ? "Not in free records" : "None found",
    d ? [d.to && `${who[1]}: ${d.to}`, d.from && `${who[0]}: ${d.from}`, d.lots > 1 && `Covers ${d.lots} tax lots, so this is a package amount`, d.caution].filter(Boolean).join(" · ") : undefined,
  ];
  const v = b.violations;
  const total = v && v.a + v.b + v.c;
  const number = (x: number | null, what: string) => (x == null ? (down(what) ? off : null) : n0(x));
  const small = down("tax lot") ? off : undefined;
  return (
    <Section id="building" title="This Building" scope={`${b.lot} · City lists it as ${b.address}${b.buildings && b.buildings > 1 ? ` · ${b.buildings} buildings on the lot` : ""}`} note={<>NYC city records for this tax lot{b.unavailable.length > 0 && <span className="text-warn"> · Couldn&apos;t be read just now: {b.unavailable.join(", ")}</span>}</>}>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4 print:grid-cols-4 print:gap-2">
        <Kpi small label="Residential Units" value={b.units == null ? null : n0(b.units)} sub={small ?? (b.unitsTotal && b.units && b.unitsTotal > b.units ? `Plus ${n0(b.unitsTotal - b.units)} commercial` : (b.use ?? undefined))} />
        <Kpi small label="Rent-Stabilized Units" value={stab ? n0(stab.units!) : null} pill={share} sub={stab ? `${stab.year} tax-bill record` : "Lot not in the tax-bill file. That doesn't prove there are none"} />
        <Kpi small label="Year Built" value={b.yearBuilt == null ? null : String(b.yearBuilt)} sub={small ?? (b.altered ? `Last major alteration ${b.altered}` : "No major alteration on record")} />
        <Kpi small label="Building Size" value={b.size == null ? null : `${n0(b.size)} SF`} sub={small ?? (b.sfPerUnit ? `${n0(b.sfPerUnit)} gross residential SF per unit` : undefined)} />
      </div>
      <div className={PAIR}>
        <ChartCard title="Ownership, last sale and debt" note="PLUTO, HPD registration and ACRIS deeds">
          <Facts rows={[
            ["Owner on tax roll", b.taxOwner ?? (down("tax lot") ? off : null)],
            ["Registered with HPD", b.registration?.owner ?? (down("owner registration") ? off : null), b.registration?.until ? `Registration ${b.registration.lapsed ? "lapsed" : "runs to"} ${b.registration.until}` : undefined],
            ["Managing agent", b.registration?.agent ?? (down("owner registration") ? off : null)],
            ["Latest priced deed", ...doc(b.sale, ["Seller", "Buyer"])],
            ["Latest recorded mortgage", ...doc(b.mortgage, ["Borrower", "Lender"])],
          ]} />
          {b.deedNote && <p className="mt-2 text-[11.5px] text-muted print:text-[8.5px]">{b.deedNote}</p>}
        </ChartCard>
        <ChartCard title="Rent-stabilized units by year" note="JustFix, from NYC tax bills · Estimate">
          <BedroomBars label="Rent-stabilized units in this building by year" color={C.navy} data={(b.stabilized?.years ?? []).map((y) => ({ name: String(y.year), value: y.units }))} fmt={n0} axis={n0} printHeight={138} tip="Stabilized units" why="This lot isn't in the tax-bill file. Request the DHCR registration history to confirm its status." />
        </ChartCard>
        <ChartCard title="Open housing violations" note={v ? `HPD · ${n0(total!)} open${b.units ? ` · ${(total! / b.units).toFixed(1)} per unit` : ""}` : undefined}>
          {v ? <BedroomBars label="Open HPD violations by class" color={C.blue} data={[{ name: "A: minor", value: v.a }, { name: "B: hazardous", value: v.b }, { name: "C: immediate", value: v.c }]} fmt={n0} axis={n0} printHeight={138} tip="Open violations" /> : <NoData title="Couldn't be read just now" why="HPD's violation records didn't respond. Reload in a few minutes." />}
        </ChartCard>
        <ChartCard title="Zoning, tax and other flags" note="PLUTO, HPD and DOB">
          <Facts rows={[
            ["Zoning", b.zoning, b.far != null && b.maxFar != null ? `Built FAR, all uses, ${b.far.toFixed(2)} of ${b.maxFar.toFixed(2)} residential maximum` : undefined],
            ["Lot area", b.lotArea == null ? null : `${n0(b.lotArea)} SF`, b.floors ? `${n0(b.floors)} floors` : undefined],
            ["Total assessed value", b.assessed == null ? null : usd(b.assessed), "For taxes, not market value"],
            ["Active DOB violations", number(b.dob, "DOB violations")],
            ["Unpaid DOB penalties", b.penalties == null ? off : usd(b.penalties)],
            ["HPD court cases, not closed", number(b.cases, "HPD court cases")],
            ["Open HPD orders", v ? n0(v.orders) : off],
          ]} />
        </ChartCard>
      </div>
    </Section>
  );
}

function Rents({ r }: { r: SubmarketReport }) {
  const all = r.bedrooms.find((b) => b.label === "All units")!;
  const rooms = r.bedrooms.filter((b) => b !== all);
  const src = (c: string) => r.bedroomSources.find((x) => x.column.startsWith(c))!.src;
  const [rent, hud, paid, growth] = [src("Asking rent"), src("HUD"), src("Median paid"), src("Growth")];
  const total = all.renterUnits;
  const known = total && rooms.every((b) => b.renterUnits != null);
  const mix = known ? [...rooms.map((b) => ({ name: b.label, value: b.renterUnits! })), { name: "4+BR", value: Math.max(0, total - rooms.reduce((t, b) => t + b.renterUnits!, 0)) }] : [];
  const grow = (b: BedroomRow) => (capped(b.acsRent) ? null : b.growth);
  const t = r.rentTrend;
  const noTrend = "Zillow has less than five years of rent history here. Try the surrounding city or county.";
  return (
    <Section id="rents" title="Rents & Unit Mix" pageBreak={!!r.building && r.building.error == null} scope={r.scopes.rent.text} proxy={r.scopes.rent.proxy} note={<>{line(rent, "Estimate")}<span className="block">{PAID_RENT_NOTE}</span></>}>
      <div className={PAIR}>
        <ChartCard title="Rent gap: asking vs. paid" proxy={r.scopes.rent.proxy} note={`${SHORT[rent.name]} · ${hud.period} HUD FMR · Census ACS ${paid.period}`}>
          <GroupBars
            label="Typical asking rent, HUD fair market rent and median rent paid, by bedroom count"
            groups={rooms.map((b) => ({ name: b.label, values: [b.marketRent, b.hudFmr, b.acsRent] }))}
            series={[{ name: "Asking rent (est.)", color: C.navy }, { name: "HUD FMR", color: C.pale }, { name: "Median paid", color: C.blue }]}
            fmt={(v, i) => (i === 2 ? acsMoney(v) : usd(v))} short={(v) => `$${(v / 1000).toFixed(1)}K`}
            extra={(v) => (v[0] != null && v[2] != null && !capped(v[2]) ? ["Asking less paid", `${sign(v[0] - v[2])}$${n0(Math.abs(v[0] - v[2]))}/mo`] : null)}
          />
        </ChartCard>
        <ChartCard title="Unit mix" note={line(paid, "Published", "Share of renter units")}>
          <Donut label="Renter units by bedroom count" slices={mix.map((m, i) => ({ ...m, color: C.ramp[i] }))} center={total ? compact(total) : ""} sub="renter units" />
        </ChartCard>
        <ChartCard title="Asking rent per square foot" proxy={r.scopes.rent.proxy} note={`${line(rent, "Estimate")} · Assumed unit sizes`}>
          <BedroomBars label="Estimated monthly rent per square foot, by bedroom count" color={C.navy} data={rooms.map((b) => ({ name: b.label, value: b.psf }))} fmt={(v) => `$${v.toFixed(2)}`} tip="Rent $/SF (est.)" />
        </ChartCard>
        <ChartCard title="Annual growth in rent paid" note={line(growth, "Published", "Per year")}>
          <BedroomBars label="Growth per year in median rent paid, by bedroom count" color={C.blue} data={rooms.map((b) => ({ name: b.label, value: grow(b) }))} fmt={(v) => pct(v)} tip="Growth / yr" />
        </ChartCard>
        <ChartCard wide title="Asking rent growth by year" proxy={r.scopes.trend?.proxy} note={t ? line(t.src, undefined, `${r.scopes.trend?.text} · ` + "Forecast / Simple Trend after " + t.annual.filter((a) => !a.forecast).at(-1)!.year) : undefined}>{t ? <RentGrowthChart t={t} /> : <NoData why={noTrend} />}</ChartCard>
        <ChartCard wide title="Asking rent and 5-year outlook" proxy={r.scopes.trend?.proxy} note={t ? line(t.src, undefined, `${r.scopes.trend?.text} · ` + "Dashed = Forecast / Simple Trend") : undefined}>{t ? <RentPathChart t={t} /> : <NoData why={noTrend} />}</ChartCard>
      </div>
      <div className={cx(CARD, "keep overflow-hidden")}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse">
            <thead className="border-b border-line bg-line-2"><tr>{["Unit type", "Asking rent (est.)", "$/SF (est.)", "Unit mix %", "HUD FMR", "Median paid", "Growth / yr"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
            <tbody>
              {r.bedrooms.map((b) => (
                <tr key={b.label} className={cx("border-b border-line-2 last:border-0", b === all && "bg-alabaster font-medium")}>
                  <td className={cx(TD, "font-semibold")}>{b.label}</td>
                  <td className={cx(TD, "font-semibold text-accent")}>{usd(b.marketRent)}</td>
                  <td className={TD}>{psf(b.psf)}</td>
                  <td className={TD}>{b === all ? "100%" : total && b.renterUnits != null ? `${((b.renterUnits / total) * 100).toFixed(0)}%` : "—"}</td>
                  <td className={TD}>{usd(b.hudFmr)}</td>
                  <td className={TD}>{acsMoney(b.acsRent)}</td>
                  <td className={TD}>{pct(grow(b))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="mt-3! text-[11.5px] text-muted print:mt-1.5! print:text-[9px]">Per-bedroom vacancy and concessions are not publicly published. Overall vacancy is shown in the KPI strip above.</p>
    </Section>
  );
}

const SHOWN = 8;
function Sales({ r }: { r: SubmarketReport }) {
  const x = r.sales;
  const [all, setAll] = useState(false);
  const metric = (k: string) => x.kpis.find((m) => m.key === k)!;
  const [cap, unit, sf] = [metric("cap"), metric("per-unit"), metric("per-sf")];
  const from = x.sources.map((s) => SHORT[s.src.name] ?? s.src.name).join(" + ");
  const both = x.rows.filter((s) => s.perUnit != null && s.perSf != null);
  const single = both.length >= 3 ? null : (["perUnit", "perSf"] as const).find((k) => x.rows.filter((s) => s[k] != null).length >= 3);
  // a column with nothing in it is named once below the table instead of repeating "Not published" on every row
  const has = { units: x.rows.some((s) => s.units != null), perUnit: x.rows.some((s) => s.perUnit != null), perSf: x.rows.some((s) => s.perSf != null), cap: x.rows.some((s) => s.cap != null) };
  const missing = [!has.units && "unit counts", !has.perSf && "building sizes", !has.cap && "cap rates"].filter(Boolean) as string[];
  const gaps = x.rows.slice(0, all ? undefined : SHOWN).some((s) => (has.units && s.units == null) || (has.perSf && s.perSf == null) || (has.cap && s.cap == null));
  const listed = x.rows.slice(0, all ? undefined : SHOWN);
  return (
    <Section id="sales" title={`Comparable Sales & Cap Rates (${x.dated ? "Latest 12 Months Published" : "Last 12 Months"})`} proxy={x.proxy} note={
      <>
        {x.count ? `${n0(x.count)} ${x.count === 1 ? "sale" : "sales"} ${x.covers.startsWith("Within") ? x.covers.replace("Within", "within") : `in ${x.covers}`} · ${from} · ${x.period} · ${x.basis}` : `${from} · Not published`}
        {x.widened && !x.proxy && <span className="text-warn"> · Wider area shown: too few sales closer in</span>}
        {x.dated && <span className="text-warn"> · Older period: newest the state has published</span>}
        <span className="block">Comps currently include multifamily sales of every type within the selected radius or area. Filtering by like-kind building class and vintage is planned next.</span>
      </>
    }>
      <div className="keep grid gap-4 sm:grid-cols-3 print:grid-cols-3 print:gap-2">
        {[{ m: cap, l: "Avg Cap Rate" }, { m: unit, l: "Avg Price / Unit" }, { m: sf, l: "Avg Price / SF" }].map(({ m, l }) => <Kpi key={l} label={l} value={m.value == null ? null : show(m)} sub={[m.detail, m.value != null && m.basis].filter(Boolean).join(" · ")} />)}
      </div>
      <div className={PAIR}>
        <ChartCard title={single === "perSf" ? "Price per square foot, newest sales" : single === "perUnit" ? "Price per unit, newest sales" : "Price per unit vs. price per square foot"} note={both.length >= 3 ? `Each dot is one sale · ${n0(both.length)} sales` : single ? `${from} · ${x.basis}` : undefined}>
          {both.length >= 3 ? <PriceScatter sales={both} avgUnit={unit.value} avgSf={sf.value} />
            : single ? <CompBars label="Newest sales against the submarket average" rows={x.rows.filter((s) => s[single] != null).slice(0, 8).map((s) => ({ name: s.address, note: s.date, value: s[single]!, color: C.navy }))} avg={(single === "perSf" ? sf : unit).value} fmt={usd} />
              : <NoData why={x.count ? "These sales records give prices only, with no unit counts or building sizes." : "No free public sales records cover this area."} />}
        </ChartCard>
        <ChartCard title="Cap rates vs. VP hurdle" note={x.caps.length ? `${x.caps[0].kind === "Sold" ? "Recorded NOI ÷ sale price" : "Asking cap rates, not closed sales"} · VP deals · Estimate` : undefined}>
          {x.caps.length ? <CompBars label="Cap rates by deal, against the average and the VP hurdle" rows={x.caps.slice(0, 8).map((c) => ({ name: c.address, note: c.kind === "Sold" ? "Sold" : "Asking", value: c.cap, color: c.kind === "Sold" ? C.navy : C.blue }))} avg={cap.value} hurdle={YIELD_HURDLE_CAP} fmt={(v) => `${v.toFixed(1)}%`} more={x.caps.length - 8} />
            : <NoData why={`Public sales records don't include income, and no VP deal here has a cap rate. VP's yield-check hurdle is ${YIELD_HURDLE_CAP.toFixed(2)}%.`} />}
        </ChartCard>
      </div>
      {listed.length > 0 && (
        <div className={cx(CARD, "keep overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="sales w-full min-w-[720px] border-collapse">
              <thead className="border-b border-line bg-line-2">
                <tr>{["Address", "Sale date", has.units && "Units", "Sale price", has.perUnit && "$/Unit", has.perSf && "$/SF", has.cap && "Cap rate", "Source"].filter(Boolean).map((h) => <th key={h as string} className={TH}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {listed.map((s, i) => (
                  <tr key={`${s.address}-${s.date}-${i}`} className={cx("border-b border-line-2 last:border-0", i >= SHOWN && "print:hidden")}>
                    <td className={cx(TD, "font-medium")}>{s.address}</td>
                    <td className={cx(TD, "whitespace-nowrap")}>{s.date}</td>
                    {has.units && <td className={TD}>{s.units == null ? "—" : n0(s.units)}</td>}
                    <td className={cx(TD, "font-semibold")}>{usd(s.price)}</td>
                    {has.perUnit && <td className={TD}>{usd(s.perUnit)}</td>}
                    {has.perSf && <td className={TD}>{usd(s.perSf)}</td>}
                    {has.cap && <td className={cx(TD, "whitespace-nowrap")}>{s.cap == null ? "—" : `${s.cap.toFixed(1)}% est.`}</td>}
                    <td className={cx(TD, "text-[11.5px] text-muted print:text-[9px]")}>{s.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-3 text-[11.5px] text-muted print:px-3 print:py-1.5 print:text-[9px]">
            <span>
              <span className={all ? "print:hidden" : undefined}>{x.rows.length > listed.length ? `Newest ${SHOWN} of ${n0(x.count)} sales. ` : ""}</span>
              {all && x.rows.length > SHOWN && <span className="hidden print:inline">Newest {SHOWN} of {n0(x.count)} sales. </span>}
              {missing.length > 0 && `Not published in these records: ${missing.join(", ")}. `}
              {gaps && "— = not published."}
            </span>
            {x.rows.length > SHOWN && <Button className="no-print" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${n0(x.rows.length)}`}</Button>}
          </div>
        </div>
      )}
    </Section>
  );
}

function Crime({ r }: { r: SubmarketReport }) {
  const { level, index, basis, title, covers, area, peer, reference, proxy, why, sources } = r.crime;
  const from = [...new Set(sources.map((s) => SHORT[s.src.name] ?? s.src.name))].join(" + ");
  const years = [...new Set(sources.map((s) => s.src.period))].join(" / ");
  const shown = [area, peer].filter((c) => c != null);
  return (
    <Section id="crime" title="Crime & Safety" scope={title || undefined} proxy={proxy} note={area ? `${covers} · ${from} · ${years} · ${basis}` : `${from} · Not published`}>
      <div className={PAIR}>
        <ChartCard title={peer ? `Safety index: ${title}` : "Safety index"} note={peer ? `Reported crime per resident against the local peer region${r.location && reference && index! > 1.25 ? ". Office and shopping areas read high: visitors aren't counted" : ""}` : undefined}>
          {level && index != null && area && peer ? <CrimeGauge level={level} index={index} area={area} peer={peer} reference={reference} /> : <NoData title={area ? "Local peer average not published" : undefined} why={why} />}
        </ChartCard>
        <ChartCard title={area ? `Offenses per 1,000 residents: ${peer ? title : area.label}` : "Offenses per 1,000 residents"} note={area ? `${from} · ${years}` : undefined}>
          {area ? <GroupBars label={`Violent and property offenses per 1,000 residents: ${title}`} groups={[{ name: "Violent", values: shown.map((c) => c.violent) }, { name: "Property", values: shown.map((c) => c.property) }]} series={shown.map((c, i) => ({ name: c.label, color: i === 0 ? C.navy : C.pale }))} fmt={(v) => (v == null ? "—" : v.toFixed(1))} short={(v) => v.toFixed(1)} /> : <NoData />}
        </ChartCard>
      </div>
    </Section>
  );
}

function Supply({ r }: { r: SubmarketReport }) {
  const find = (k: string) => r.supply.find((m) => m.key === k)!;
  const jobs = kpi(r, "employment")!;
  const [permits, deliveries] = [r.supplyTrend.sources[0].src, r.supplyTrend.sources[1].src];
  return (
    <Section id="supply" title="Supply, Permits & Jobs" scope={r.scopes.county.text} proxy={r.scopes.county.proxy} note="Permits and housing-unit changes stand in for starts and deliveries · Proxy">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4 print:grid-cols-4 print:gap-2">
        {[{ m: find("starts"), l: "Starts, Year to Date" }, { m: find("deliveries"), l: "Net Deliveries, Latest Year" }, { m: find("absorption"), l: "Net Absorption / Yr" }, { m: jobs, l: "Employment Growth" }].map(({ m, l }) => <Kpi small key={l} label={l} scope={m.key === "absorption" ? r.scopes.census.text : r.scopes.county.text} value={m.value == null ? null : show(m)} sub={line(m.src, m.value == null ? undefined : (m.basis ?? "Published"))} />)}
      </div>
      <div className={PAIR}>
        <ChartCard title="Permits vs. net deliveries" note={`${permits.geo} · ${SHORT[permits.name]} + ${deliveries.name} · Proxy`}>
          <SupplyChart s={r.supplyTrend} />
          <DataTable title="View more supply figures" head={["Measure", "Value"]} rows={r.supply.map((m) => [`${m.label}${m.detail ? ` (${m.detail})` : ""}`, m.value == null ? "Not published" : show(m)])} />
        </ChartCard>
        <ChartCard title="Unemployment rate, last 12 months" note={line(r.unemploymentSrc, "Published", r.unemploymentSrc.geo)}>
          {r.unemployment.length > 1 ? <UnemploymentChart data={r.unemployment} /> : <NoData />}
        </ChartCard>
      </div>
    </Section>
  );
}

/** "New York-Newark-Jersey City, NY-NJ metro" → "New York metro" */
const shortPlace = (n: string) => (/ metro$/.test(n) ? `${n.split(/[-,]/)[0]} metro` : n);

function Demographics({ r }: { r: SubmarketReport }) {
  const { columns, rows, src } = r.comparison;
  const row = (label: string) => rows.find((x) => x.label.startsWith(label))!;
  const [pop, popUp, homes, income, renters] = [row("Population"), row("Population growth"), row("Households"), row("Median household income"), row("Renter-occupied")];
  const me = r.location ? RADII.indexOf(r.location.miles as (typeof RADII)[number]) : 0;
  const [h, rent] = [homes.values[me], renters.values[me]];
  const tenure = h && rent != null ? [{ name: "Renters", value: rent, color: C.navy }, { name: "Owners", value: h - rent, color: C.pale }] : [];
  const money = (v: number | null, i: number) => (v == null ? "—" : `${columns[i].approx ? "~" : ""}${acsMoney(v, 250001)}`);
  const bars = (values: (number | null)[], text: (v: number, i: number) => string) => columns.flatMap((c, i) => (values[i] == null ? [] : [{ name: shortPlace(c.label), value: values[i]!, text: text(values[i]!, i), me: i === me }]));
  const cards = [kpi(r, "population")!, kpi(r, "households")!, r.profile.find((m) => m.key === "income")!, kpi(r, "inventory")!];
  const labels: Record<string, string> = { income: "Median Household Income", inventory: "Housing Units" };
  const cell = (v: number | null, fmt: Metric["fmt"]) => show({ key: "x", label: "", value: v, fmt, src: null });
  return (
    <Section id="demographics" title="Demographics & Housing Mix" scope={r.scopes.census.text} note={line({ ...src, period: src.period.split(";")[0] }, "Published")}>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4 print:grid-cols-4 print:gap-2">
        {cards.map((m) => <Kpi small key={m.key} label={labels[m.key] ?? m.label} value={m.value == null ? null : show(m)} sub={m.key === "population" || m.key === "households" ? "Over 5 years" : m.key === "income" && columns[me].approx ? "Weighted average · Estimate" : "Published"} />)}
      </div>
      <div className={PAIR}>
        <ChartCard title="Renters vs. owners" note={line({ ...src, period: src.period.split(";")[0] }, "Published", "Occupied homes")}>
          <Donut label="Renter and owner households" slices={tenure} center={h && rent != null ? `${((rent / h) * 100).toFixed(0)}%` : ""} sub="rent" />
        </ChartCard>
        <ChartCard title="Population and household income" note={columns.some((c) => c.approx) ? "~ = weighted average of smaller areas (Estimate)" : "Area against its wider market"}>
          <CompareBars panels={[
            { title: "Population (5-year change)", rows: bars(pop.values, (v, i) => `${compact(v)}${popUp.values[i] == null ? "" : `\u00a0(${pct(popUp.values[i])})`}`) },
            { title: "Median household income", rows: bars(income.values, money) },
          ]} />
          <DataTable head={["Measure", ...columns.map((c) => c.label)]} rows={rows.map((x) => [x.label, ...x.values.map((v, i) => (x === income ? money(v, i) : cell(v, x.fmt)))])} />
        </ChartCard>
      </div>
    </Section>
  );
}

/** Every source, date, area and caveat behind the page. Collapsed on screen; printed in full on its own last page. */
function Methodology({ r }: { r: SubmarketReport }) {
  const t = r.rentTrend;
  const m = (x: Metric, basis: Tag = x.basis ?? "Published") => (x.src && x.value != null ? [{ what: x.label, basis, src: x.src }] : []);
  const b = r.building?.error == null ? r.building : null;
  const figures: { what: string; basis: Tag; src: Src }[] = [
    ...(b ? b.sources.map((s) => ({ ...s, basis: /stabilized/.test(s.what) ? ("Estimate" as const) : ("Published" as const) })) : []),
    ...r.bedroomSources.map((x, i) => ({ what: x.column, basis: i ? ("Published" as const) : ("Estimate" as const), src: x.src })),
    ...m(kpi(r, "rent-growth")!),
    ...(t ? [{ what: "Rent history", basis: "Published" as const, src: t.src }, { what: "Rent forecast", basis: "Forecast" as const, src: { ...t.src, name: "Simple trend on Zillow ZORI", period: `Through ${t.forecast.at(-1)!.month.slice(0, 4)}` } }] : []),
    ...r.sales.sources,
    ...m(r.sales.kpis[0]),
    ...r.crime.sources.map((s) => ({ ...s, what: `Crime: ${s.what.toLowerCase()}` })),
    ...r.supplyTrend.sources.filter((s) => s.what !== "Unemployment"),
    ...m(kpi(r, "employment")!),
    ...(r.unemployment.length ? [{ what: "Unemployment", basis: "Published" as const, src: r.unemploymentSrc }] : []),
    { what: "Population, households, income, tenure", basis: "Published", src: r.comparison.src },
  ];
  const groups: [string, string[]][] = [
    ["Area", [`${r.definition}.`]],
    ...(b ? [["Building", [
      "Rent-stabilized counts are read off city tax bills and reflect what owners registered with the state. Blank years mean no count was found, not zero. Confirm with the DHCR rent history before underwriting.",
      "A recorded mortgage may have been paid off, assigned or refinanced since. Deeds under $10,000 are left out as non-market transfers. The tax roll and HPD registration can lag a recent sale. DOB figures cover the building at this address; the rest cover its whole tax lot.",
    ]] as [string, string[]]] : []),
    ["Rents, forecast and demographics", [PAID_RENT_NOTE, ...r.notes, ...(t ? [`Forecast / Simple Trend: growth moves in equal yearly steps from the latest 12 months (${pct(t.latestGrowth)}) to the average since ${t.months[0].month.slice(0, 4)} (${pct(t.averageGrowth)} a year). It does not account for new supply, interest rates or rent regulation.`] : [])]],
    ["Sales and cap rates", [...r.sales.notes, `The VP hurdle of ${YIELD_HURDLE_CAP.toFixed(2)}% is the going-in cap rate that clears the standard base debt test in the VP playbook.`]],
    ["Crime", r.crime.notes],
    ["Supply and jobs", [...r.supplyTrend.notes, "Unemployment is the monthly county rate, not seasonally adjusted. Months BLS did not publish are skipped."]],
  ];
  const body = (
    <>
      <div className="overflow-x-auto">
        <table className="method w-full min-w-[820px] border-collapse">
          <thead className="border-b border-line bg-line-2"><tr>{["Figure", "Source", "Period", "Updated", "Area measured", "Type"].map((h) => <th key={h} className={cx(TH, "text-left!")}>{h}</th>)}</tr></thead>
          <tbody>
            {figures.map((f, i) => (
              <tr key={i} className="border-b border-line-2 align-top">
                <td className={cx(TD, "text-[12px] font-medium")}>{f.what}</td>
                <td className={cx(TD, "text-left! text-[12px]")}><a href={f.src.url} target="_blank" rel="noreferrer" className={LINK}>{f.src.name}</a></td>
                {[f.src.period, f.src.updated, f.src.geo, f.basis].map((v, k) => <td key={k} className={cx(TD, "text-left! text-[12px] text-muted")}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="method-notes space-y-4 p-6 print:space-y-0.5 print:px-3 print:py-1.5">
        {groups.map(([title, items]) => (
          <div key={title}>
            <h3 className="text-[12.5px] font-semibold text-ink print:text-[9.5px] print:leading-[1.4]">{title}</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[12px] leading-[1.55] text-muted print:mt-0 print:space-y-0">{items.map((n) => <li key={n} className="max-w-[110ch] print:max-w-none">{n}</li>)}</ul>
          </div>
        ))}
      </div>
    </>
  );
  // a closed <details> can't be opened by print CSS in every browser, so print gets its own copy
  return (
    <>
      <details className={cx(CARD, "overflow-hidden print:hidden")}>
        <summary className="cursor-pointer select-none px-6 py-4 text-[14px] font-semibold text-ink hover:bg-line-2">Sources &amp; Methodology</summary>
        <div className="border-t border-line">{body}</div>
      </details>
      <div className="hidden print:block print:break-before-page">
        <h2 className="mb-2 font-serif text-[17px] font-medium">Sources &amp; Methodology</h2>
        <div className={CARD}>{body}</div>
      </div>
    </>
  );
}
