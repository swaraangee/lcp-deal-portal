"use client";

import { cloneElement, type ReactElement } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { RentTrend, SupplyTrend } from "@/lib/vp/submarket-types";

/** Colour follows the measure across charts; the set passes colour-blind separation and 3:1 contrast on white. */
const C = { history: "#1c4079", forecast: "#94a3b8", permits: "#1c4079", deliveries: "#4f8ad0", vacancy: "#b8651b", unemployment: "#7a4fa3", grid: "#e3e8ef", axis: "#cbd4df", text: "#5b6b82", ink: "#0b1526", ref: "#2b3a52" };
const TICK = { fontSize: 11, fill: C.text };
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const compact = (v: number) => (Math.abs(v) >= 10_000 ? `${Number((v / 1000).toFixed(1))}K` : n0(v));
const signed = (v: number, d = 1) => `${Number(v.toFixed(d)) > 0 ? "+" : Number(v.toFixed(d)) < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`;
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Screen: fills its card. Print: a second, fixed-size copy, because a browser prints before a measured chart can
 * re-measure itself, which would clip it at the screen width. Both are SVG, so the PDF stays sharp.
 */
function Frame({ height, label, children }: { height: number; label: string; children: ReactElement<{ width?: number; height?: number }> }) {
  return (
    <figure className="m-0" role="img" aria-label={label}>
      <div className="print:hidden" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
      </div>
      <div className="hidden print:block">{cloneElement(children, { width: 684, height: Math.round(height * 0.82) })}</div>
    </figure>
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
export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="no-print mt-2 text-[11.5px] text-muted">
      <summary className="cursor-pointer select-none font-medium text-ink-2 hover:text-ink">View data</summary>
      <div className="scroll-thin mt-2 max-h-64 overflow-auto rounded-md border border-line">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-line-2"><tr>{head.map((h) => <th key={h} className="px-3 py-1.5 text-right font-medium first:text-left">{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r[0]} className="border-t border-line-2">{r.map((c, i) => <td key={i} className="num px-3 py-1 text-right text-ink first:text-left">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function RentGrowthChart({ t }: { t: RentTrend }) {
  const data = t.annual.map((a) => ({ ...a, name: String(a.year) }));
  return (
    <>
      <Legend items={[{ name: "Historical", color: C.history }, { name: "Forecast / Simple Trend Projection", color: C.forecast }]} />
      <Frame height={260} label={`Annual rent growth, ${data[0].name} to ${data.at(-1)!.name}, with five projected years`}>
        <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} minTickGap={4} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={42} tickFormatter={(v: number) => `${v}%`} />
          <ReferenceLine y={0} stroke={C.axis} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
            return active && d ? <Tip title={`12 months to ${t.endMonth} ${d.year}`} rows={[[d.forecast ? "Forecast (trend)" : "Rent growth", signed(d.growth), d.forecast ? C.forecast : C.history]]} /> : null;
          }} />
          <Bar dataKey="growth" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.name} fill={d.forecast ? C.forecast : C.history} />)}
            <LabelList dataKey="growth" position="top" className="max-sm:hidden" formatter={(v) => Number(v).toFixed(1)} style={{ fontSize: 10.5, fill: C.ref }} />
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
      <Legend items={[{ name: "Historical monthly rent", color: C.history, kind: "line" }, { name: "5-year Forecast (Estimate)", color: C.history, kind: "dash" }]} />
      <Frame height={260} label={`Average rent per unit: $${n0(last.rent)} in ${monthName(last.month)}, projected $${n0(end.rent)} in ${monthName(end.month)}`}>
        <LineChart data={data} margin={{ top: 18, right: 34, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey="month" ticks={ticks} tickFormatter={(m: string) => m.slice(0, 4)} tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => `$${n0(v)}`} domain={["auto", "auto"]} />
          <Tooltip cursor={{ stroke: C.axis }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as P | undefined;
            return active && d ? <Tip title={monthName(d.month)} rows={[[d.rent != null ? "Average rent" : "Forecast (Estimate)", `$${n0((d.rent ?? d.forecast)!)}`, C.history]]} /> : null;
          }} />
          <Line dataKey="rent" stroke={C.history} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          <Line dataKey="forecast" stroke={C.history} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          <ReferenceDot x={last.month} y={last.rent} r={4} fill={C.history} stroke="#fff" strokeWidth={2} label={{ value: `$${n0(last.rent)}`, position: "top", fontSize: 11, fontWeight: 600, fill: C.ink }} />
          <ReferenceDot x={end.month} y={end.rent} r={4} fill="#fff" stroke={C.history} strokeWidth={2} label={{ value: `$${n0(end.rent)}`, position: "top", fontSize: 11, fontWeight: 600, fill: C.ink }} />
        </LineChart>
      </Frame>
      <DataTable head={["Month", "Rent", "Type"]} rows={yearly.map((d) => [monthName(d.month), `$${n0((d.rent ?? d.forecast)!)}`, d.rent != null ? "Historical" : "Forecast"])} />
    </>
  );
}

/** Units and rates sit in two panels sharing the same years: one plot with two scales would suggest false links. */
export function SupplyChart({ s }: { s: SupplyTrend }) {
  const has = (k: "permits" | "deliveries" | "vacancy" | "unemployment") => s.years.some((y) => y[k] != null);
  const rates = has("vacancy") || has("unemployment");
  const val = (v: number | null, f: (n: number) => string) => (v == null ? "Not published" : f(v));
  const axis = <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={6} />;
  const pct = (v: number) => `${v.toFixed(1)}%`;
  const net = (v: number) => `${v < 0 ? "−" : ""}${n0(Math.abs(v))}`;
  return (
    <>
      <div className="mb-1 text-[12px] font-medium text-ink">Units per year, county-wide</div>
      <Legend items={[{ name: "5+ unit permits (Proxy for starts)", color: C.permits }, { name: "Net deliveries (Proxy)", color: C.deliveries }, ...(s.absorption != null ? [{ name: `Average absorption, ${net(s.absorption)} a year (Proxy)`, color: C.ref, kind: "dash" as const }] : [])]} />
      <Frame height={230} label="Units permitted in 5+ unit buildings and net housing units delivered, by year">
        <BarChart data={s.years} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          {axis}
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
          <Tooltip cursor={{ fill: "#f0f3f7" }} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as SupplyTrend["years"][number] | undefined;
            return active && d ? <Tip title={d.label} rows={[["5+ unit permits", val(d.permits, n0), C.permits], ["Net deliveries", val(d.deliveries, net), C.deliveries]]} /> : null;
          }} />
          <Bar dataKey="permits" fill={C.permits} maxBarSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="deliveries" fill={C.deliveries} maxBarSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          {s.absorption != null && <ReferenceLine y={s.absorption} stroke={C.ref} strokeWidth={1.5} strokeDasharray="6 4" ifOverflow="extendDomain" />}
        </BarChart>
      </Frame>
      {rates && (
        <div className="mt-4 print:mt-2">
          <div className="mb-1 text-[12px] font-medium text-ink">Rates, county-wide</div>
          <Legend items={[...(has("vacancy") ? [{ name: "Rental vacancy", color: C.vacancy, kind: "line" as const }] : []), ...(has("unemployment") ? [{ name: "Unemployment, yearly average", color: C.unemployment, kind: "line" as const }] : [])]} />
          <Frame height={180} label="Rental vacancy and unemployment rates by year">
            <LineChart data={s.years} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={C.grid} />
              {/* same inset as the bars above, so each year lines up */}
              <XAxis dataKey="label" scale="band" tick={TICK} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={6} />
              <YAxis tick={TICK} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => `${v}%`} domain={[0, "auto"]} />
              <Tooltip cursor={{ stroke: C.axis }} content={({ active, payload }) => {
                const d = payload?.[0]?.payload as SupplyTrend["years"][number] | undefined;
                return active && d ? <Tip title={d.label} rows={[["Rental vacancy", val(d.vacancy, pct), C.vacancy], ["Unemployment", val(d.unemployment, pct), C.unemployment]]} /> : null;
              }} />
              {(["vacancy", "unemployment"] as const).filter(has).map((k) => <Line key={k} dataKey={k} stroke={C[k]} strokeWidth={2} connectNulls dot={{ r: 4, fill: C[k], stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />)}
            </LineChart>
          </Frame>
        </div>
      )}
      <DataTable head={["Year", "5+ unit permits", "Net deliveries", "Vacancy", "Unemployment"]} rows={s.years.map((y) => [y.label, val(y.permits, n0), val(y.deliveries, net), val(y.vacancy, pct), val(y.unemployment, pct)])} />
    </>
  );
}
