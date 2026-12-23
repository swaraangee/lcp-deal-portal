"use client";

import { cloneElement, type ReactElement } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Line, LineChart, Pie, PieChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { cx } from "@/lib/format";
import type { CrimeLevel, CrimeRate, RentTrend, SaleRow, SupplyTrend } from "@/lib/vp/submarket-types";

/**
 * Navy to blue-gray, stepped far enough apart in lightness to tell apart in greyscale or with colour blindness. The
 * pale step is faint on white, so every chart using it also has labels or a data table.
 */
export const C = { navy: "#1c4079", blue: "#3f7fca", pale: "#a9b9cf", ramp: ["#c3d2e6", "#8fb0dc", "#4f8ad0", "#2b5c9e", "#14305c"], grid: "#e2e8f0", axis: "#cbd4df", text: "#5b6b82", ink: "#0b1526", ref: "#2b3a52", hurdle: "#b45309" };
const TICK = { fontSize: 11, fill: C.text };
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const compact = (v: number) => (Math.abs(v) >= 10_000 ? `${Number((v / 1000).toFixed(1))}K` : n0(v));
const signed = (v: number, d = 1) => `${Number(v.toFixed(d)) > 0 ? "+" : Number(v.toFixed(d)) < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`;
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Screen: fills its card. Print: a second, fixed-size copy, because a browser prints before a measured chart can
 * re-measure itself, which would clip it at the screen width. Both are SVG, so the PDF stays sharp.
 */
function Frame({ height = 280, width = 326, printHeight = 170, label, children }: { height?: number; width?: number; printHeight?: number; label: string; children: ReactElement<{ width?: number; height?: number }> }) {
  return (
    <figure className="m-0" role="img" aria-label={label}>
      <div className="print:hidden" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
      </div>
      <div className="hidden print:block">{cloneElement(children, { width, height: printHeight })}</div>
    </figure>
  );
}
const WIDE = 694; // printed width of a full-row chart

export function NoData({ why, title = "Data not published for this area" }: { why?: string; title?: string }) {
  return (
    <div className="grid h-[280px] place-items-center rounded-md border border-dashed border-line-strong bg-alabaster px-6 text-center print:h-[150px]">
      <div className="max-w-[44ch]">
        <div className="text-[13px] font-medium text-ink-2 print:text-[11px]">{title}</div>
        {why && <div className="mt-1.5 text-[12px] leading-[1.5] text-muted print:text-[9.5px]">{why}</div>}
      </div>
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string; kind?: "bar" | "line" | "dash" }[] }) {
  return (
    <ul className="chart-legend mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-2">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <svg width="16" height="10" aria-hidden>
            {i.kind === "line" || i.kind === "dash" ? <line x1="0" x2="16" y1="5" y2="5" stroke={i.color} strokeWidth="2" strokeDasharray={i.kind === "dash" ? "5 3" : undefined} /> : <rect x="3" width="10" height="10" rx="2" fill={i.color} />}
          </svg>
          {i.name}
        </li>
      ))}
    </ul>
  );
}

function Tip({ title, rows }: { title: string; rows: [string, string, string?][] }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-[11.5px] shadow-[0_8px_24px_-12px_rgb(11_21_38/0.35)]">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map(([name, value, color]) => (
        <div key={name} className="flex items-center justify-between gap-4 text-ink-2">
          <span className="flex items-center gap-1.5">{color && <i className="inline-block h-2 w-2 rounded-[2px]" style={{ background: color }} />}{name}</span>
          <span className="num font-medium text-ink">{value}</span>
        </div>
      ))}
    </div>
  );
}

/** The same numbers as text, for screen readers and copy-paste. */
export function DataTable({ head, rows, title = "View data" }: { head: string[]; rows: (string | number)[][]; title?: string }) {
  return (
    <details className="no-print mt-3 text-[11.5px] text-muted">
      <summary className="cursor-pointer select-none hover:text-ink">{title}</summary>
      <div className="scroll-thin mt-2 max-h-64 overflow-auto rounded-md border border-line">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-line-2"><tr>{head.map((h) => <th key={h} className="px-3 py-1.5 text-right font-medium first:text-left">{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.slice(0, 2).join()} className="border-t border-line-2">{r.map((c, i) => <td key={i} className="num px-3 py-1 text-right text-ink first:text-left">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function RentGrowthChart({ t }: { t: RentTrend }) {
  const data = t.annual.map((a) => ({ ...a, name: String(a.year) }));
  return (
    <>
      <Legend items={[{ name: "Historical", color: C.navy }, { name: "Forecast / Simple Trend", color: C.pale }]} />
      <Frame width={WIDE} label={`Annual rent growth, ${data[0].name} to ${data.at(-1)!.name}, with five projected years`}>
        <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} minTickGap={4} />
          <YAxis padding={{ bottom: data.some((a) => a.growth < 0) ? 14 : 0 }} tick={TICK} tickLine={false} axisLine={false} width={42} tickFormatter={(v: number) => `${v}%`} />
          <ReferenceLine y={0} stroke={C.axis} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
            return active && d ? <Tip title={`12 months to ${t.endMonth} ${d.year}`} rows={[[d.forecast ? "Forecast (trend)" : "Rent growth", signed(d.growth), d.forecast ? C.pale : C.navy]]} /> : null;
          }} />
          <Bar dataKey="growth" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.name} fill={d.forecast ? C.pale : C.navy} />)}
            <LabelList dataKey="growth" position="top" className="max-xl:hidden print:block" formatter={(v) => Number(v).toFixed(1)} style={{ fontSize: 10.5, fill: C.ref }} />
          </Bar>
        </BarChart>
      </Frame>
      <DataTable head={["12 months to " + t.endMonth, "Growth", "Type"]} rows={data.map((d) => [d.name, signed(d.growth), d.forecast ? "Forecast" : "Historical"])} />
    </>
  );
}

export function RentPathChart({ t }: { t: RentTrend }) {
  const last = t.months.at(-1)!;
  const end = t.forecast.at(-1)!;
  type P = { month: string; rent?: number; forecast?: number };
  const data: P[] = [...t.months.slice(0, -1), { ...last, forecast: last.rent }, ...t.forecast.map((f) => ({ month: f.month, forecast: f.rent }))];
  const jan = data.filter((d) => d.month.endsWith("-01")).map((d) => d.month);
  const ticks = jan.filter((_, i) => i % (jan.length > 8 ? 2 : 1) === 0);
  const yearly = data.filter((d) => d.month.slice(5) === last.month.slice(5));
  return (
    <>
      <Legend items={[{ name: "Historical monthly rent", color: C.navy, kind: "line" }, { name: "Forecast / Simple Trend", color: C.navy, kind: "dash" }]} />
      <Frame width={WIDE} label={`Average rent per unit: $${n0(last.rent)} in ${monthName(last.month)}, projected $${n0(end.rent)} in ${monthName(end.month)}`}>
        <LineChart data={data} margin={{ top: 18, right: 34, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="month" ticks={ticks} tickFormatter={(m: string) => m.slice(0, 4)} tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => `$${n0(v)}`} domain={["auto", "auto"]} />
          <Tooltip cursor={{ stroke: C.axis }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as P | undefined;
            return active && d ? <Tip title={monthName(d.month)} rows={[[d.rent != null ? "Average rent" : "Forecast (Estimate)", `$${n0((d.rent ?? d.forecast)!)}`, C.navy]]} /> : null;
          }} />
          <Line dataKey="rent" stroke={C.navy} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          <Line dataKey="forecast" stroke={C.navy} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          <ReferenceDot x={last.month} y={last.rent} r={4} fill={C.navy} stroke="#fff" strokeWidth={2} label={{ value: `$${n0(last.rent)}`, position: "top", dx: -18, fontSize: 11, fontWeight: 600, fill: C.ink }} />
          <ReferenceDot x={end.month} y={end.rent} r={4} fill="#fff" stroke={C.navy} strokeWidth={2} label={{ value: `$${n0(end.rent)}`, position: "top", fontSize: 11, fontWeight: 600, fill: C.ink }} />
        </LineChart>
      </Frame>
      <DataTable head={["Month", "Rent", "Type"]} rows={yearly.map((d) => [monthName(d.month), `$${n0((d.rent ?? d.forecast)!)}`, d.rent != null ? "Historical" : "Forecast"])} />
    </>
  );
}

/** Side-by-side bars: one group per category, one bar per series. */
export function GroupBars({ label, groups, series, fmt, short, extra }: {
  label: string;
  groups: { name: string; values: (number | null)[] }[];
  series: { name: string; color: string }[];
  fmt: (v: number | null, series: number) => string;
  short: (v: number) => string;
  /** a derived line for the tooltip */
  extra?: (values: (number | null)[]) => [string, string] | null;
}) {
  if (!groups.some((g) => g.values.some((v) => v != null))) return <NoData />;
  const data = groups.map((g) => ({ ...g, ...Object.fromEntries(g.values.map((v, i) => [`v${i}`, v])) }));
  return (
    <>
      <Legend items={series} />
      <Frame label={label}>
        <BarChart data={data} margin={{ top: 18, right: 4, bottom: 0, left: 0 }} barGap={3} barCategoryGap="9%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => (v === 0 ? "0" : short(v).replace(/\.0(?=\D|$)/, ""))} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
            if (!active || !d) return null;
            const more = extra?.(d.values);
            return <Tip title={d.name} rows={[...d.values.map((v, i): [string, string, string] => [series[i].name, fmt(v, i), series[i].color]), ...(more ? [more] : [])]} />;
          }} />
          {series.map((s, i) => (
            <Bar key={s.name} dataKey={`v${i}`} fill={s.color} maxBarSize={34} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey={`v${i}`} position="top" className="max-xl:hidden print:hidden" formatter={(v) => (v == null ? "" : short(Number(v)))} style={{ fontSize: 9.5, fill: C.ref }} />
            </Bar>
          ))}
        </BarChart>
      </Frame>
      <DataTable head={["", ...series.map((s) => s.name)]} rows={groups.map((g) => [g.name, ...g.values.map((v, i) => fmt(v, i))])} />
    </>
  );
}

export function Donut({ label, slices, center, sub }: { label: string; slices: { name: string; value: number; color: string }[]; center: string; sub: string }) {
  const total = slices.reduce((t, s) => t + s.value, 0);
  if (!total) return <NoData />;
  const share = (v: number) => `${((v / total) * 100).toFixed(0)}%`;
  return (
    <div className="grid items-center gap-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] print:grid-cols-[150px_minmax(0,1fr)] print:gap-3">
      <Frame label={`${label}: ${slices.map((s) => `${s.name} ${share(s.value)}`).join(", ")}`} width={150} printHeight={160}>
        <PieChart>
          <Tooltip content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof slices)[number] | undefined;
            return active && d ? <Tip title={d.name} rows={[["Units", n0(d.value), d.color], ["Share", share(d.value)]]} /> : null;
          }} />
          <Pie data={slices} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="94%" startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
            {slices.map((s) => <Cell key={s.name} fill={s.color} />)}
          </Pie>
          <text x="50%" y="48%" textAnchor="middle" fontSize={22} fontWeight={600} fill={C.ink}>{center}</text>
          <text x="50%" y="58%" textAnchor="middle" fontSize={11} fill={C.text}>{sub}</text>
        </PieChart>
      </Frame>
      <ul className="space-y-2.5 text-[12.5px] print:space-y-1">
        {slices.map((s) => (
          <li key={s.name} className="flex items-center gap-2.5">
            <i className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: s.color }} />
            <span className="font-medium text-ink">{s.name}</span>
            <span className="num ml-auto text-muted">{n0(s.value)}</span>
            <span className="num w-10 text-right font-semibold text-ink">{share(s.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BedroomBars({ label, data, color, fmt, tip, axis, printHeight, why = "The survey sample here is too small for a figure by bedroom count." }: { label: string; data: { name: string; value: number | null }[]; color: string; fmt: (v: number) => string; tip: string; axis?: (v: number) => string; printHeight?: number; why?: string }) {
  if (!data.some((d) => d.value != null)) return <NoData why={why} title={axis && "Data not published for this building"} />;
  return (
    <Frame label={label} printHeight={printHeight}>
      <BarChart data={data} margin={{ top: 22, right: 4, bottom: 0, left: 0 }} barCategoryGap="30%">
        <CartesianGrid vertical={false} stroke={C.grid} />
        {/* a bar with no figure says so on the axis instead of leaving a silent hole */}
        <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} tickFormatter={(n: string) => (data.find((d) => d.name === n)?.value == null ? `${n}: n/a` : n)} />
        <YAxis tick={TICK} tickLine={false} axisLine={false} width={44} allowDecimals={!axis} tickFormatter={axis ?? ((v: number) => (color === C.navy ? `$${v}` : `${v}%`))} />
        <ReferenceLine y={0} stroke={C.axis} />
        <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
          const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
          return active && d ? <Tip title={d.name} rows={[[tip, d.value == null ? "Not published" : fmt(d.value), color]]} /> : null;
        }} />
        <Bar dataKey="value" fill={color} maxBarSize={56} radius={[4, 4, 0, 0]} isAnimationActive={false}>
          <LabelList dataKey="value" position="top" formatter={(v) => (v == null ? "" : fmt(Number(v)))} style={{ fontSize: 12, fontWeight: 600, fill: C.ink }} />
        </Bar>
      </BarChart>
    </Frame>
  );
}

const money = (v: number) => (v >= 1e6 ? `$${Number((v / 1e6).toFixed(1))}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${n0(v)}`);

/** Two different scales, so each gets its own axis of one scatter rather than sharing a bar chart. */
export function PriceScatter({ sales, avgUnit, avgSf }: { sales: SaleRow[]; avgUnit: number | null; avgSf: number | null }) {
  // a few outsized deals would squash the rest into a corner: they sit past the edge and are counted in the legend
  const top = (k: "perUnit" | "perSf") => {
    const v = sales.map((s) => s[k]!).sort((a, b) => a - b);
    return sales.length < 30 ? v.at(-1)! : Math.min(v.at(-1)!, v[Math.floor(v.length * 0.97)] * 1.05);
  };
  const [maxUnit, maxSf] = [top("perUnit"), top("perSf")];
  const shown = sales.filter((s) => s.perUnit! <= maxUnit && s.perSf! <= maxSf);
  const off = sales.length - shown.length;
  return (
    <>
      <Legend items={[{ name: `Sale${off ? ` (${off} higher-priced not drawn)` : ""}`, color: C.blue }, ...(avgUnit != null || avgSf != null ? [{ name: "Submarket average, all sales", color: C.ref, kind: "dash" as const }] : [])]} />
      <Frame label={`Price per unit against price per square foot for ${shown.length} sales`}>
        <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
          <CartesianGrid stroke={C.grid} />
          <XAxis type="number" dataKey="perSf" domain={[0, "auto"]} tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} tickFormatter={(v: number) => `$${n0(v)}`} label={{ value: "Price / SF", position: "insideBottom", offset: -10, fontSize: 11, fill: C.text }} />
          <YAxis type="number" dataKey="perUnit" domain={[0, "auto"]} tick={TICK} tickLine={false} axisLine={false} width={50} tickFormatter={money} />
          <Tooltip cursor={false} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as SaleRow | undefined;
            return active && d ? <Tip title={d.address} rows={[["Price / unit", `$${n0(d.perUnit!)}`], ["Price / SF", `$${n0(d.perSf!)}`], ["Sale price", `$${n0(d.price)}`], ["Sold", d.date]]} /> : null;
          }} />
          <Scatter data={shown} fill={C.blue} fillOpacity={sales.length > 60 ? 0.45 : 0.8} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
          {avgUnit != null && <ReferenceLine y={avgUnit} stroke={C.ref} strokeDasharray="6 4" label={{ value: `${money(avgUnit)} / unit`, position: "insideTopRight", fontSize: 11, fontWeight: 600, fill: C.ink }} />}
          {avgSf != null && <ReferenceLine x={avgSf} stroke={C.ref} strokeDasharray="6 4" label={{ value: `$${n0(avgSf)} / SF`, position: "insideTopLeft", fontSize: 11, fontWeight: 600, fill: C.ink }} />}
        </ScatterChart>
      </Frame>
    </>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** One bar per comp, with the average and (for cap rates) the VP hurdle as dashed lines. */
export function CompBars({ label, rows, avg, hurdle, fmt, more = 0 }: { label: string; rows: { name: string; note: string; value: number; color: string }[]; avg: number | null; hurdle?: number; fmt: (v: number) => string; more?: number }) {
  return (
    <>
      <Legend items={[...(avg != null ? [{ name: `Average ${fmt(avg)}`, color: C.ref, kind: "dash" as const }] : []), ...(hurdle ? [{ name: `VP hurdle ${hurdle.toFixed(2)}%`, color: C.hurdle, kind: "dash" as const }] : []), ...(more > 0 ? [{ name: `${rows.length} of ${rows.length + more} deals`, color: rows[0].color }] : [])]} />
      <Frame label={label}>
        <BarChart data={rows.map((r, i) => ({ ...r, id: String(i) }))} layout="vertical" margin={{ top: 4, right: 48, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid horizontal={false} stroke={C.grid} />
          <XAxis type="number" domain={[0, "auto"]} tick={TICK} tickLine={false} axisLine={false} tickFormatter={fmt} />
          <YAxis type="category" dataKey="id" width={132} interval={0} tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} tickFormatter={(i: string) => clip(rows[Number(i)]?.name ?? "", 20).replace(/ /g, "\u00a0")} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof rows)[number] | undefined;
            return active && d ? <Tip title={d.name} rows={[[d.note, fmt(d.value), d.color]]} /> : null;
          }} />
          <Bar dataKey="value" maxBarSize={22} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {rows.map((r, i) => <Cell key={i} fill={r.color} />)}
            <LabelList dataKey="value" position="right" formatter={(v) => fmt(Number(v))} style={{ fontSize: 11, fontWeight: 600, fill: C.ink, stroke: "#fff", strokeWidth: 3, paintOrder: "stroke" }} />
          </Bar>
          {avg != null && <ReferenceLine x={avg} stroke={C.ref} strokeDasharray="6 4" ifOverflow="extendDomain" />}
          {hurdle && <ReferenceLine x={hurdle} stroke={C.hurdle} strokeWidth={1.5} strokeDasharray="4 3" ifOverflow="extendDomain" />}
        </BarChart>
      </Frame>
    </>
  );
}

const LEVEL: Record<CrimeLevel, string> = { Low: "text-pos", Moderate: "text-warn", High: "text-neg" };
const ZONE: [CrimeLevel, number, number, string][] = [["Low", 0, 0.75, "#d3ede1"], ["Moderate", 0.75, 1.25, "#fbe6c8"], ["High", 1.25, Infinity, "#f8d3cf"]];

/** Where the area's crime rate sits against its local peer region (1.0 = the peer region's own rate). */
export function CrimeGauge({ level, index, area, peer, reference }: { level: CrimeLevel; index: number; area: CrimeRate; peer: CrimeRate; reference: CrimeRate | null }) {
  const max = Math.max(2, Math.ceil(index * 2.2) / 2);
  const at = (v: number) => (v / max) * 100;
  const gap = Math.round((index - 1) * 100);
  return (
    <div className="flex min-h-[280px] flex-col justify-center print:min-h-0" role="img" aria-label={`${level} crime: ${index.toFixed(2)} times the ${peer.label}`}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className={cx("text-[28px] font-semibold leading-tight tracking-tight print:text-[18px]", LEVEL[level])}>{level} crime</span>
        <span className="text-[12.5px] text-ink-2 print:text-[10px]">{gap === 0 ? `About the same as the ${peer.label}` : `About ${Math.abs(gap)}% ${gap > 0 ? "above" : "below"} the ${peer.label}`}</span>
      </div>
      <div className="relative mt-12 print:mt-8">
        <div className="absolute bottom-full mb-2.5 max-w-[70%] -translate-x-1/2 truncate whitespace-nowrap text-[12px] font-semibold text-ink print:text-[9.5px]" style={{ left: `${Math.min(75, Math.max(25, at(index)))}%` }}>{clip(area.label, 30)} · {index.toFixed(2)}×</div>
        <div className="flex h-7 gap-0.5 overflow-hidden rounded-md print:h-5">
          {ZONE.map(([name, from, to, color]) => <div key={name} className="grid place-items-center text-[11.5px] font-medium text-ink-2 print:text-[9px]" style={{ width: `${at(Math.min(to, max) - from)}%`, background: color }}>{name}</div>)}
        </div>
        <i className="absolute -top-1.5 -bottom-1.5 w-[5px] -translate-x-1/2 rounded-full bg-accent ring-2 ring-white" style={{ left: `${at(index)}%` }} />
        <i className="absolute top-full h-2 w-px bg-ink-2" style={{ left: `${at(1)}%` }} />
        <div className="absolute top-full mt-2.5 -translate-x-1/2 whitespace-nowrap text-[11px] text-muted print:text-[9px]" style={{ left: `${at(1)}%` }}>{peer.label} · 1.00×</div>
      </div>
      {reference && <p className="mt-14 border-t border-line-2 pt-2 text-[11.5px] text-muted print:mt-8 print:pt-1 print:text-[9px]">For reference, {reference.label} avg: {reference.violent.toFixed(1)} violent and {reference.property.toFixed(1)} property per 1,000 residents</p>}
    </div>
  );
}

export function SupplyChart({ s }: { s: SupplyTrend }) {
  if (!s.years.some((y) => y.permits != null || y.deliveries != null)) return <NoData />;
  const val = (v: number | null, f: (n: number) => string) => (v == null ? "Not published" : f(v));
  const pct = (v: number) => `${v.toFixed(1)}%`;
  const net = (v: number) => `${v < 0 ? "−" : ""}${n0(Math.abs(v))}`;
  return (
    <>
      <Legend items={[{ name: "5+ unit permits", color: C.navy }, { name: "Net deliveries", color: C.blue, kind: "line" }, ...(s.absorption != null ? [{ name: `Avg absorption, ${net(s.absorption)}/yr`, color: C.ref, kind: "dash" as const }] : [])]} />
      <Frame label="Units permitted in 5+ unit buildings and net housing units delivered, by year">
        <ComposedChart data={s.years} margin={{ top: 8, right: 14, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={6} tickFormatter={(l: string) => l.replace(" YTD", "*")} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as SupplyTrend["years"][number] | undefined;
            return active && d ? <Tip title={d.label} rows={[["5+ unit permits", val(d.permits, n0), C.navy], ["Net deliveries", val(d.deliveries, net), C.blue]]} /> : null;
          }} />
          <Bar dataKey="permits" fill={C.navy} maxBarSize={28} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Line dataKey="deliveries" stroke={C.blue} strokeWidth={2} dot={{ r: 4, fill: C.blue, stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          {s.absorption != null && <ReferenceLine y={s.absorption} stroke={C.ref} strokeWidth={1.5} strokeDasharray="6 4" ifOverflow="extendDomain" />}
        </ComposedChart>
      </Frame>
      {s.years.at(-1)!.label.includes("YTD") && <p className="mt-1 text-[11px] text-muted print:text-[8.5px]">* Year to date</p>}
      <DataTable head={["Year", "5+ unit permits", "Net deliveries", "Rental vacancy", "Unemployment"]} rows={s.years.map((y) => [y.label, val(y.permits, n0), val(y.deliveries, net), val(y.vacancy, pct), val(y.unemployment, pct)])} />
    </>
  );
}

export function UnemploymentChart({ data }: { data: { month: string; rate: number }[] }) {
  const last = data.at(-1)!;
  return (
    <>
      <Frame height={306} label={`Unemployment rate, ${data[0].month} to ${last.month}; latest ${last.rate.toFixed(1)}%`} printHeight={186}>
        <AreaChart data={data} margin={{ top: 22, right: 26, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="month" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={10} tickFormatter={(m: string) => m.replace(/ 20(\d\d)$/, " ’$1")} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v}%`} domain={[0, "auto"]} />
          <Tooltip cursor={{ stroke: C.axis }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
            return active && d ? <Tip title={d.month} rows={[["Unemployment", `${d.rate.toFixed(1)}%`, C.navy]]} /> : null;
          }} />
          <Area dataKey="rate" stroke={C.navy} strokeWidth={2} fill={C.blue} fillOpacity={0.12} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          <ReferenceDot x={last.month} y={last.rate} r={4} fill={C.navy} stroke="#fff" strokeWidth={2} label={{ value: `${last.rate.toFixed(1)}%`, position: "top", fontSize: 12, fontWeight: 600, fill: C.ink }} />
        </AreaChart>
      </Frame>
      <DataTable head={["Month", "Rate"]} rows={data.map((d) => [d.month, `${d.rate.toFixed(1)}%`])} />
    </>
  );
}

/** Stacked panels, one per measure, because people and dollars can't share an axis. */
export function CompareBars({ panels }: { panels: { title: string; rows: { name: string; value: number; text: string; me: boolean }[] }[] }) {
  return (
    <div className="space-y-4 print:space-y-1">
      {panels.map((p) => (
        <div key={p.title}>
          <div className="mb-1 text-[12px] font-medium text-ink-2 print:text-[9.5px]">{p.title}</div>
          {p.rows.length ? (
            <Frame height={Math.max(118, p.rows.length * 30)} printHeight={Math.max(66, p.rows.length * 19)} label={`${p.title}: ${p.rows.map((r) => `${r.name} ${r.text}`).join(", ")}`}>
              <BarChart data={p.rows} layout="vertical" margin={{ top: 0, right: 98, bottom: 0, left: 0 }} barCategoryGap="22%">
                <XAxis type="number" hide domain={[0, "dataMax"]} />
                <YAxis type="category" dataKey="name" width={118} interval={0} tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} tickFormatter={(n: string) => clip(n, 19)} />
                <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
                  const d = payload?.[0]?.payload as (typeof p.rows)[number] | undefined;
                  return active && d ? <Tip title={d.name} rows={[[p.title, d.text, d.me ? C.navy : C.pale]]} /> : null;
                }} />
                <Bar dataKey="value" maxBarSize={20} minPointSize={2} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                  {p.rows.map((r) => <Cell key={r.name} fill={r.me ? C.navy : C.pale} />)}
                  <LabelList dataKey="text" position="right" style={{ fontSize: 11, fontWeight: 600, fill: C.ink }} />
                </Bar>
              </BarChart>
            </Frame>
          ) : <p className="text-[12px] text-muted">Data not published for this area</p>}
        </div>
      ))}
    </div>
  );
}
