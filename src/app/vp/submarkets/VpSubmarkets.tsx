"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Printer, Search } from "lucide-react";
import { cx } from "@/lib/format";
import { Button } from "@/components/ui";
import { RentGrowthChart, RentPathChart, SupplyChart } from "./SubmarketCharts";
import { ASSUMED_SF, addressId, CORE_MARKETS, parseAddressId, RADII, type AreaMiss, type AreaOption, type Metric, type Src, type SubmarketReport } from "@/lib/vp/submarket-types";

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
.vp-submarket .rents th,.vp-submarket .rents td{padding-left:7px;padding-right:7px;white-space:nowrap}
.vp-submarket th{padding-top:4px;padding-bottom:4px;font-size:9.5px}
.vp-submarket td{padding-top:4px;padding-bottom:4px;font-size:10.5px}
.vp-submarket td .src>*{display:inline}
.vp-submarket td .src>*+*::before{content:" · "}
.vp-submarket .src{font-size:9px;line-height:1.35}
.vp-submarket section>div:first-child{padding-top:7px;padding-bottom:7px}
.vp-submarket li{font-size:10px;line-height:1.4}
.vp-submarket figure,.vp-submarket .recharts-wrapper{break-inside:avoid}
.vp-submarket .chart-legend{margin-bottom:2px}
}`;

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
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

function Source({ src, className }: { src: Src; className?: string }) {
  return (
    <div className={cx("src text-[10.5px] leading-[1.45] text-muted", className)}>
      <a href={src.url} target="_blank" rel="noreferrer" className="font-medium text-ink-2 underline decoration-line-strong underline-offset-2 hover:decoration-accent">{src.name}</a>
      <div>{src.period} · {src.updated}</div>
      <div>{src.geo}</div>
    </div>
  );
}

type Tag = "Published" | "Proxy" | "Estimate" | "Forecast";
function Basis({ basis }: { basis?: Tag }) {
  return basis ? <span className="ml-1.5 whitespace-nowrap rounded border border-line bg-line-2 px-1 py-px text-[10px] font-medium text-muted">{basis}</span> : null;
}

const CARD = "rounded-lg border border-line bg-surface";
const TH = "px-3 py-2 text-right text-[11px] font-medium text-muted first:pl-4 first:text-left last:pr-4";
const TD = "num px-3 py-2.5 text-right text-[12.5px] text-ink first:pl-4 first:text-left last:pr-4";

function Section({ title, hint, tags = [], children }: { title: string; hint?: string; tags?: Tag[]; children: React.ReactNode }) {
  return (
    <section className={cx(CARD, "keep overflow-hidden")}>
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[14px] font-semibold text-ink">{title}{tags.map((t) => <Basis key={t} basis={t} />)}</h2>
        {hint && <p className="mt-0.5 text-[11.5px] text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

type Found = { areas: AreaOption[]; hint?: string };
/** A street address gets an "exact address" choice first; its nearest areas follow. */
const isExact = (a: AreaOption) => a.id.startsWith("addr:");
const withExact = (f: (Found & { q: string }) | null): AreaOption[] => (!f ? [] : f.hint && /^\d+[\w/-]*\s/.test(f.q) ? [{ id: addressId(f.q.slice(0, 200)), label: f.q, sub: "Exact address" }, ...f.areas] : f.areas);

/** Source, period and label for each measure in a chart or table. */
function Sources({ items }: { items: { what: string; basis: Tag; src: Src }[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3 border-t border-line px-4 py-3 print:grid-cols-[repeat(auto-fit,minmax(118px,1fr))] print:gap-2 print:py-2">
      {items.map((s) => (
        <div key={s.what}>
          <div className="text-[11px] font-semibold text-ink">{s.what}<Basis basis={s.basis} /></div>
          <Source src={s.src} />
        </div>
      ))}
    </div>
  );
}

const Method = ({ children }: { children: React.ReactNode }) => <p className="mt-2 max-w-[110ch] text-[11.5px] leading-[1.5] text-muted print:text-[9.5px]">{children}</p>;

function RentCharts({ r }: { r: SubmarketReport }) {
  const t = r.rentTrend;
  if (!t) return (
    <Section title="Rent growth and rent per unit">
      <p className="px-4 py-3 text-[12.5px] text-muted">Zillow has less than five years of rent history here, so no trend or forecast is shown. Try the surrounding city or county.</p>
    </Section>
  );
  const method = <>Growth moves in equal yearly steps from the latest 12 months ({pct(t.latestGrowth)}) to the average since {t.months[0].month.slice(0, 4)} ({pct(t.averageGrowth)} a year). It does not account for new supply, interest rates or rent regulation.</>;
  return (
    <>
      <Section title="Annual rent growth: historical and forecast" hint={`Growth over the 12 months ending each ${t.endMonth}, all unit types. ${t.src.geo}.`} tags={["Forecast"]}>
        <div className="px-4 py-3"><RentGrowthChart t={t} /><Method><b className="font-semibold text-ink-2">Forecast / Simple Trend Projection.</b> {method}</Method></div>
        <Sources items={[{ what: "Historical", basis: "Published", src: t.src }, { what: "Projected years", basis: "Forecast", src: { ...t.src, name: "Simple trend on Zillow ZORI", period: `${t.annual.find((a) => a.forecast)!.year} – ${t.annual.at(-1)!.year}` } }]} />
      </Section>
      <Section title="Rent per unit: trajectory and 5-year forecast" hint={`Average monthly rent per unit, all unit types, before inflation. ${t.src.geo}.`} tags={["Estimate", "Forecast"]}>
        <div className="px-4 py-3"><RentPathChart t={t} /><Method><b className="font-semibold text-ink-2">Estimate.</b> {method}</Method></div>
        <Sources items={[{ what: "Historical", basis: "Published", src: t.src }, { what: "Dashed line", basis: "Estimate", src: { ...t.src, name: "Simple trend on Zillow ZORI", period: `Through ${t.forecast.at(-1)!.month.slice(0, 4)}` } }]} />
      </Section>
    </>
  );
}

function CompareTable({ r }: { r: SubmarketReport }) {
  const { columns, rows, src } = r.comparison;
  const cell = (v: number | null, fmt: Metric["fmt"], label: string) => show({ key: /income/i.test(label) ? "income" : "x", label, value: v, fmt, src: null });
  return (
    <Section title={r.location ? "Demographic summary by radius" : "Demographic summary by area"} hint="Every column covers the geography named in its heading, over the same period.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse">
          <thead className="border-b border-line bg-line-2 align-bottom">
            <tr>
              <th className={TH}>Measure</th>
              {columns.map((c) => <th key={c.label} className={cx(TH, "max-w-[190px]")}><div className="text-[12px] font-semibold text-ink print:text-[10px]">{c.label}</div><div className="font-normal">{c.covers}</div></th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-line-2 last:border-0">
                <td className={cx(TD, "font-medium")}>{row.label}</td>
                {row.values.map((v, i) => <td key={columns[i].label} className={cx(TD, i === 0 && !r.location && "font-semibold")}>{/income/i.test(row.label) && columns[i].approx && v != null && "~"}{cell(v, row.fmt, row.label)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {columns.some((c) => c.approx) && <p className="border-t border-line-2 px-4 py-2 text-[11.5px] text-muted print:text-[9.5px]">~ Estimate: Census publishes no median for this combined area, so it is the household-weighted average of its parts and can sit above or below the true median.</p>}
      <Sources items={[{ what: "All figures", basis: "Published", src }, ...(columns.some((c) => c.approx) ? [{ what: "Incomes marked ~", basis: "Estimate" as const, src: { ...src, name: "Weighted from Census ACS 5-Year" } }] : [])]} />
    </Section>
  );
}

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
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-serif text-[23px] font-medium leading-tight tracking-tight md:text-[27px]">Submarket Analysis</h1>
            <p className="mt-1 text-[12px] text-muted">Demographics, jobs, rents and supply from public data for NY, NJ and CT</p>
          </div>
          <Button variant="primary" onClick={print} disabled={!report || loading || !!error}>
            <Printer size={14} /> Print / Export Report
          </Button>
        </div>
        <div className="mt-4 space-y-3">
          <AreaSearch onPick={go} />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Core markets">
            {CORE_MARKETS.map((m) => (
              <button key={m.id} type="button" onClick={() => go(m.id)} aria-pressed={area === m.id} className={cx("press h-8 rounded-full border px-3 text-[12px] font-medium transition-colors", area === m.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-line-2")}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="px-4 py-5 md:px-8 print:p-0">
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
          <div aria-busy={loading} className={cx("space-y-4 transition-opacity print:space-y-2.5", loading && "pointer-events-none opacity-50")}>
            <Report r={report} loading={loading} onPick={go} />
          </div>
        )}
      </div>
    </div>
  );
}

function Report({ r, loading, onPick }: { r: SubmarketReport; loading: boolean; onPick: (id: string) => void }) {
  const made = new Date(r.generatedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="hidden text-[11px] text-muted print:block">Value Partners · Submarket Report</div>
          <h2 className="flex items-center gap-2 font-serif text-[22px] font-medium leading-tight">
            {r.label}
            {loading && <Loader2 size={15} className="no-print animate-spin text-muted" aria-label="Loading" />}
          </h2>
          <p className="mt-0.5 max-w-[80ch] text-[12px] text-muted">{r.definition}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted">
          {r.location && (
            <>
              <a href={`https://www.google.com/maps/search/?api=1&query=${r.location.lat.toFixed(6)},${r.location.lon.toFixed(6)}`} target="_blank" rel="noreferrer" className="no-print inline-flex items-center gap-1 font-medium text-ink-2 underline decoration-line-strong underline-offset-2 hover:decoration-accent">
                <MapPin size={12} /> Check on map
              </a>
              <div className="no-print flex overflow-hidden rounded-md border border-line bg-surface" role="group" aria-label="Radius around the address">
                {RADII.map((m) => (
                  <button key={m} type="button" aria-pressed={r.location!.miles === m} onClick={() => onPick(addressId(parseAddressId(r.id)?.address ?? r.location!.address, m))} className={cx("h-8 px-3 text-[12px] font-medium", r.location!.miles === m ? "bg-accent text-on-accent" : "text-ink-2 hover:bg-line-2")}>
                    {m === "0.5" ? "½" : m} mi
                  </button>
                ))}
              </div>
            </>
          )}
          Report date {made}
        </div>
      </div>
      {r.location && r.location.tracts < 6 && (
        <p className="rounded-md border border-line bg-surface px-3 py-2 text-[12px] text-ink-2">
          <span className="font-medium text-warn">Small sample.</span> Only {r.location.tracts} Census {r.location.tracts === 1 ? "tract falls" : "tracts fall"} in this radius, so growth and vacancy can swing widely.{r.location.miles !== "3" && " Compare with a wider radius before relying on them."}
        </p>
      )}
      {r.fallbacks.length > 0 && (
        <p className="rounded-md border border-line bg-surface px-3 py-2 text-[12px] text-ink-2">
          <span className="font-medium text-warn">Saved figures in use.</span> {r.fallbacks.join(", ")} could not be reached, so the last saved snapshot is shown.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6 print:grid-cols-3 print:gap-2">
        {r.kpis.map((m) => (
          <div key={m.key} className={cx(CARD, "keep flex flex-col p-4 print:p-2.5")}>
            <div className="text-[12px] font-medium text-muted">{m.label}</div>
            <div className="num mt-1.5 text-[25px] font-semibold leading-none tracking-tight print:text-[20px]">{show(m)}</div>
            <div className="mt-1.5 text-[11.5px] leading-[1.45] text-ink-2">{m.value == null ? "Not published for this area" : m.detail}</div>
            {m.src && <Source src={m.src} className="mt-3 border-t border-line-2 pt-2.5 print:mt-1.5 print:pt-1.5" />}
          </div>
        ))}
      </div>

      <CompareTable r={r} />
      <RentCharts r={r} />
      <Section title="Supply, permits and vacancy pipeline" tags={["Proxy"]} hint={`County-wide figures for ${r.supplyTrend.sources[0].src.geo}.`}>
        <div className="px-4 py-3">
          <SupplyChart s={r.supplyTrend} />
          <Method>{r.supplyTrend.notes.join(" ")}</Method>
        </div>
        <Sources items={r.supplyTrend.sources} />
      </Section>

      <Section title="Rents & concessions by bedroom count" tags={["Estimate"]} hint={`Average rent and $/SF are modeled estimates. $/SF assumes ${ASSUMED_SF.map(n0).join(" / ")} SF for studio / 1BR / 2BR / 3BR. HUD and Census columns are published figures.`}>
        <div className="overflow-x-auto">
          <table className="rents w-full min-w-[860px] border-collapse">
            <thead className="border-b border-line bg-line-2">
              <tr>
                <th className={TH}>Unit type</th>
                <th className={TH}>Avg rent (est.)</th>
                <th className={TH}>$/SF (est.)</th>
                <th className={TH}>HUD FMR</th>
                <th className={TH}>Median paid</th>
                <th className={TH}>Growth per year</th>
                <th className={TH}>Renter units</th>
                <th className={TH}>Vacancy</th>
                <th className={TH}>Concessions</th>
              </tr>
            </thead>
            <tbody>
              {r.bedrooms.map((b) => (
                <tr key={b.label} className={cx("border-b border-line-2 last:border-0", b.label === "All units" && "bg-alabaster font-medium")}>
                  <td className={TD}>{b.label}</td>
                  <td className={cx(TD, "font-semibold")}>{usd(b.marketRent)}</td>
                  <td className={TD}>{b.psf == null ? "—" : `$${b.psf.toFixed(2)}`}</td>
                  <td className={TD}>{usd(b.hudFmr)}</td>
                  <td className={TD}>{acsMoney(b.acsRent)}</td>
                  <td className={TD}>{b.acsRent != null && b.acsRent >= 3501 ? "—" : pct(b.growth)}</td>
                  <td className={TD}>{b.renterUnits == null ? "—" : n0(b.renterUnits)}</td>
                  <td className={cx(TD, b.vacancy == null && "text-muted")}>{b.vacancy == null ? "Not published" : `${b.vacancy.toFixed(1)}%`}</td>
                  <td className={cx(TD, "text-muted")}>Not published</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Sources items={r.bedroomSources.map((x, i) => ({ what: x.column, basis: i === 0 ? ("Estimate" as const) : ("Published" as const), src: x.src }))} />
      </Section>

      <MetricTable title="Supply & pipeline" tags={["Proxy"]} hint="Public stand-ins for absorption, starts and deliveries. Permit and delivery figures cover the whole county." rows={r.supply} />
      <MetricTable title="Market profile" tags={["Published"]} rows={r.profile} />

      {r.unemployment.length > 0 && (
        <Section title="Unemployment trend" tags={["Published"]} hint="Monthly county rate, not seasonally adjusted. Months BLS did not publish are skipped.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse">
              <thead className="border-b border-line bg-line-2">
                <tr>{r.unemployment.map((u) => <th key={u.month} className="px-2 py-2 text-center text-[11px] font-medium text-muted">{u.month}</th>)}</tr>
              </thead>
              <tbody>
                <tr>{r.unemployment.map((u) => <td key={u.month} className="num px-2 py-2.5 text-center text-[12.5px]">{u.rate.toFixed(1)}%</td>)}</tr>
              </tbody>
            </table>
          </div>
          <Sources items={[{ what: "Unemployment rate", basis: "Published", src: r.unemploymentSrc }]} />
        </Section>
      )}

      <Section title="How to read these figures">
        <ul className="list-disc space-y-1.5 py-3 pl-8 pr-4 text-[12px] leading-[1.55] text-ink-2">
          {r.notes.map((n) => <li key={n} className="max-w-[110ch]">{n}</li>)}
        </ul>
      </Section>
    </>
  );
}

function MetricTable({ title, hint, tags, rows }: { title: string; hint?: string; tags: Tag[]; rows: Metric[] }) {
  return (
    <Section title={title} hint={hint} tags={tags}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse">
          <thead className="border-b border-line bg-line-2">
            <tr>
              <th className={TH}>Measure</th>
              <th className={TH}>Value</th>
              <th className={cx(TH, "text-left!")}>Source and date</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.key} className="border-b border-line-2 align-top last:border-0">
                <td className={cx(TD, "w-[46%]")}>
                  <span className="font-medium">{m.label}</span>
                  <Basis basis={m.basis} />
                  {m.detail && <div className="mt-0.5 text-[11.5px] leading-[1.45] text-muted">{m.detail}</div>}
                </td>
                <td className={cx(TD, "whitespace-nowrap font-semibold")}>{m.value == null ? <span className="font-normal text-muted">Not published</span> : show(m)}</td>
                <td className={cx(TD, "text-left!")}>{m.src ? <Source src={m.src} /> : <span className="text-[11px] text-muted">No public source</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
