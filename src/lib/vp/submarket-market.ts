/**
 * Value Partners · Submarket Analysis — crime rating and closed-sale comps (server only).
 * Crime: FBI city / metro / state counts, NYPD complaints by precinct. Sales: NYC Finance and Connecticut OPM (live),
 * New Jersey SR-1A deeds (saved), plus sold and tracked deals in the VP database (read-only).
 */
import { prisma } from "@/lib/db";
import type { CrimeData, CrimeLevel, CrimeReport, Metric, Offenses, Sale, SaleRow, SalesReport, Src, Tract } from "./submarket-types";

const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
const add = (rows: Offenses[]): Offenses => [0, 1, 2].map((i) => sum(rows.map((r) => r[i]))) as Offenses;
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");

/** The parts of an area these sections need. */
export interface Place {
  id: string;
  label: string;
  counties: string[];
  countyLabel: string;
  zips: string[];
  /** the neighborhood around a single ZIP, tried before the whole county */
  hood?: { id: string; label: string; zips: string[] };
  /** municipalities (area ids) covering the area, outside New York City */
  towns: string[];
  state: "NY" | "NJ" | "CT";
  nyc: boolean;
  /** the area is itself a county (or a Connecticut historic county, whose towns are listed in `towns`) */
  whole: boolean;
  location?: { lat: number; lon: number; miles: string; homeTract: string };
}

// ── Crime ───────────────────────────────────────────────────────────────────────

/** Rated on the average of the violent and property ratios to the state: 25% under or over is Low or High. */
const LOW = 0.75;
const HIGH = 1.25;
const per1000 = ([v, p, n]: Offenses): [number, number] => [(v / n) * 1000, (p / n) * 1000];
const ratio = (a: Offenses, b: Offenses) => {
  const [x, y] = [per1000(a), per1000(b)];
  return (x[0] / y[0] + x[1] / y[1]) / 2;
};
const levelOf = (r: number): CrimeLevel => (r < LOW ? "Low" : r > HIGH ? "High" : "Moderate");

export function crimeReport(a: Place, c: CrimeData, tracts: Tract[], townInfo: (id: string) => { name: string; pop: number } | null, townsOf: (county: string) => string[], metro: { code: string; name: string } | undefined, countyPop: number, updated: string): CrimeReport {
  const src = (name: string, url: string, period: string, geo: string): Src => ({ name, url, period, updated, geo, mode: "baseline" });
  const fbi = (geo: string, year = c.year) => src("FBI Crime in the U.S.", "https://cde.ucr.cjis.gov/", String(year), geo);
  const notes = [
    `Low is at least 25% below the state's rate, High at least 25% above, Moderate in between. The rating averages violent offenses (murder, rape, robbery, aggravated assault) and property offenses (burglary, larceny, vehicle theft), each per 1,000 residents.`,
  ];
  let area: Offenses | null = null;
  let covers = "";
  let basis: CrimeReport["basis"] = "Published";
  let year = c.year;
  const sources: CrimeReport["sources"] = [];

  if (a.nyc) {
    // residents of the area by precinct, times each precinct's rate
    const w = new Map<string, number>();
    const put = (p: string, n: number) => w.set(p, (w.get(p) ?? 0) + n);
    if (a.location) {
      const { lat, lon, miles, homeTract } = a.location;
      for (const [id, la, lo, cur] of tracts) if (c.tractPrecinct[id] && (id === homeTract || Math.hypot((lo - lon) * Math.cos((lat * Math.PI) / 180), la - lat) * 69.09 <= Number(miles))) put(c.tractPrecinct[id], cur[0] ?? 0);
    } else if (a.whole) for (const [id, , , cur] of tracts) { if (a.counties.includes(id.slice(0, 5))) put(c.tractPrecinct[id], cur[0] ?? 0); }
    else for (const z of a.zips) for (const [p, n] of c.zipPrecincts[z] ?? []) put(p, n);
    const total = add(Object.values(c.precincts));
    const used = [...w].filter(([p, n]) => n > 0 && c.precincts[p]?.[2] > 0);
    if (used.length) {
      // NYPD counts fewer assaults than the FBI definition, so precinct shares are scaled to the FBI's city total
      const at = (i: 0 | 1) => sum(used.map(([p, n]) => (c.precincts[p][i] * n) / c.precincts[p][2])) * (c.nyc[i] / total[i]);
      area = [at(0), at(1), sum(used.map(([, n]) => n))];
      basis = "Estimate";
      const all = sum(used.map(([, n]) => n));
      const names = used.filter(([, n]) => n > all * 0.05).sort((x, y) => y[1] - x[1]).map(([p]) => p);
      covers = a.whole ? `All ${used.length} police precincts in ${a.label}` : `Police ${names.length === 1 ? "precinct" : "precincts"} ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}`;
      sources.push({ what: "Precinct counts", basis: "Estimate", src: src("NYPD Complaint Data (NYC Open Data)", "https://data.cityofnewyork.us/Public-Safety/NYPD-Complaint-Data-Historic/qgea-i56i", String(c.year), covers) });
      notes.push("NYPD counts are published by precinct, not ZIP, so the area takes the rates of the precincts its residents live in, scaled to the FBI's total for New York City.", "Rates divide by residents. Business and shopping districts look worse than they are, because visitors and workers aren't counted.");
    }
  } else {
    const found = a.towns.filter((t) => c.towns[t]);
    const popOf = (list: string[]) => sum(list.map((t) => townInfo(t)?.pop ?? 0));
    const names = (list: string[]) => (list.length > 3 ? `${list.length} municipalities` : list.map((t) => townInfo(t)?.name ?? "").join(", "));
    // a ZIP or neighborhood is not the municipality: same police force, but a stand-in
    const own = /^(town|place)-/.test(a.id);
    if (found.length && popOf(found) >= popOf(a.towns) * 0.8) {
      area = add(found.map((t) => c.towns[t]));
      covers = `${names(found)}${own || a.whole ? "" : " (city or town-wide; not published by ZIP)"}`;
      basis = own ? "Published" : a.whole ? "Estimate" : "Proxy";
    } else {
      const list = a.counties.flatMap(townsOf);
      const have = list.filter((t) => c.towns[t]);
      if (a.state === "NY" && a.counties.every((x) => c.nyCounties[x])) {
        area = add(a.counties.map((x) => c.nyCounties[x]));
        year = c.nyCountyYear;
        basis = a.whole ? "Published" : "Proxy";
        covers = `${a.countyLabel}, county-wide`;
      } else if (a.state !== "NY" && have.length && sum(have.map((t) => c.towns[t][2])) >= countyPop * 0.8) {
        area = add(have.map((t) => c.towns[t]));
        basis = a.whole ? "Estimate" : "Proxy";
        covers = `${a.countyLabel}, ${have.length} municipalities with ${Math.min(100, Math.round((sum(have.map((t) => c.towns[t][2])) / countyPop) * 100))}% of residents`;
      }
      if (area && !a.whole) notes.push("No separate figure is published for this area, so the county stands in for it.");
    }
    if (area) sources.push(year === c.nyCountyYear && a.state === "NY" && covers.endsWith("county-wide") ? { what: "Area", basis, src: src("NY State Index Crimes by County", "https://data.ny.gov/Public-Safety/Index-Crimes-by-County-and-Agency-Beginning-1990/ca8h-8gjq", String(year), covers) } : { what: "Area", basis, src: fbi(covers) });
    if (area && area[2] < 10_000) notes.push("With fewer than 10,000 residents, a handful of incidents can move these rates a lot.");
  }

  const state = c.states[a.state]?.[year];
  if (!area || !state) return { level: null, index: null, basis: "Published", covers: "", columns: [], sources: [{ what: "Checked", basis: "Published", src: fbi(a.label) }], notes: ["No usable police figure covers this area or its county, so it is not rated."] };
  const idx = ratio(area, state);
  const col = (label: string, cov: string, o: Offenses, self = false) => ({ label, covers: cov, violent: per1000(o)[0], property: per1000(o)[1], level: self ? null : levelOf(ratio(area!, o)) });
  const columns = [col(a.label, basis === "Proxy" ? "Stand-in" : "Area", area, true)];
  if (a.nyc) columns.push(col("New York City", "City-wide", c.nyc));
  if (metro && c.metros[metro.code] && year === c.year) columns.push(col(metro.name, "Metro", c.metros[metro.code]));
  columns.push(col({ NY: "New York State", NJ: "New Jersey", CT: "Connecticut" }[a.state], "State", state));
  sources.push({ what: "Comparison areas", basis: "Published", src: fbi(columns.slice(1).map((x) => x.label).join("; "), year) });
  notes.push("Reported offenses only, for one calendar year. Conditions vary block by block: visit the site and check recent local police reports before relying on this.");
  return { level: levelOf(idx), index: idx, basis, covers, columns, sources, notes };
}

// ── Sales ───────────────────────────────────────────────────────────────────────

/** A VP deal placed on the map as well as its record allows. */
export interface PlacedDeal {
  address: string;
  sold: { price: number; date: string } | null;
  units: number | null;
  noi: number | null;
  askCap: number | null;
  county?: string;
  zip?: string;
  town?: string;
  hood?: string;
  bbl?: string;
}
export interface DealRow {
  property: string;
  submarket: string | null;
  region: string;
  asset: string;
  unitsOrSf: number | null;
  noi: number | null;
  capAtAsk: number | null;
  soldPrice: number | null;
  soldDate: Date | null;
  bbl: string | null;
  importMeta: unknown;
}

/** Sold deals, and deals logged since `since` with an asking cap rate. Internal target and walk-away prices are never read. */
export function vpDeals(since: Date): Promise<DealRow[]> {
  return prisma.vpDeal.findMany({
    where: { asset: { in: ["Multifamily", "Mixed-Use"] }, status: { not: "Duplicate" }, OR: [{ soldPrice: { gt: 0 } }, { capAtAsk: { gt: 0 }, dateIn: { gte: since } }] },
    select: { property: true, submarket: true, region: true, asset: true, unitsOrSf: true, noi: true, capAtAsk: true, soldPrice: true, soldDate: true, bbl: true, importMeta: true },
  });
}

/** Sale date as YYYY-MM-DD, or YYYY-MM when the master sheet had only a month ("7/2026", kept verbatim on import). */
function soldOn(d: DealRow): string | null {
  if (d.soldDate) return d.soldDate.toISOString().slice(0, 10);
  const raw = (d.importMeta as { raw?: Record<string, unknown> } | null)?.raw ?? {};
  const v = Object.entries(raw).find(([k]) => k.toLowerCase().replace(/[^a-z]/g, "") === "solddate")?.[1];
  const m = typeof v === "string" ? v.trim().match(/^(0?[1-9]|1[0-2])\/(20\d\d)$/) : null;
  return m ? `${m[2]}-${m[1].padStart(2, "0")}` : null;
}

export function placeDeal(d: DealRow, find: (d: DealRow) => Pick<PlacedDeal, "county" | "zip" | "town" | "hood">, since: string): PlacedDeal {
  const on = soldOn(d);
  const digits = d.bbl?.replace(/\D/g, "") ?? "";
  const cap = d.capAtAsk;
  return {
    address: d.property,
    sold: d.soldPrice && on && on >= since.slice(0, on.length) ? { price: d.soldPrice, date: on } : null,
    units: d.unitsOrSf && d.unitsOrSf >= 1 && d.unitsOrSf < 3000 ? Math.round(d.unitsOrSf) : null,
    noi: d.noi,
    askCap: cap && cap >= 1 && cap <= 20 ? cap : null,
    ...find(d),
    bbl: digits.length === 10 ? digits : undefined,
  };
}

const MIN_SALES = 3; // fewer than this is an anecdote, so the next wider area is shown
const dayOf = (d: string) => (d.length === 7 ? new Date(`${d}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }));
const monthOf = (d: string) => dayOf(d.slice(0, 7));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

type Spot = Pick<Sale, "county" | "zip" | "town" | "at"> & { hood?: string };
interface Scope {
  covers: string;
  test: (s: Partial<Spot>) => boolean;
}

function scopes(a: Place, townName: (id: string) => string): Scope[] {
  const out: Scope[] = [];
  const county: Scope = { covers: a.countyLabel, test: (s) => (a.id.startsWith("ctcounty-") ? !!s.town && a.towns.includes(s.town) : !!s.county && a.counties.includes(s.county)) };
  if (a.whole) return [{ ...county, covers: a.label }];
  if (a.location && a.state !== "NJ") {
    const { lat, lon, miles } = a.location;
    out.push({ covers: `Within ${miles === "0.5" ? "½" : miles} mile${miles === "3" ? "s" : ""} of the address`, test: (s) => !!s.at && Math.hypot((s.at[1] - lon) * Math.cos((lat * Math.PI) / 180), s.at[0] - lat) * 69.09 <= Number(miles) });
  }
  if (a.nyc && a.zips.length) out.push({ covers: a.location ? `ZIP ${a.zips[0]}` : a.label, test: (s) => (!!s.zip && a.zips.includes(s.zip)) || (!!s.hood && s.hood === a.id) });
  if (a.nyc && a.hood) out.push({ covers: a.hood.label, test: (s) => (!!s.zip && a.hood!.zips.includes(s.zip)) || (!!s.hood && s.hood === a.hood!.id) });
  // outside the city, deeds name the municipality but not the ZIP
  if (!a.nyc && a.towns.length) out.push({ covers: a.towns.length > 3 ? `${a.towns.length} municipalities` : a.towns.map(townName).join(", "), test: (s) => (!!s.town && a.towns.includes(s.town)) || (!!s.zip && a.zips.includes(s.zip)) });
  return [...out, county];
}

export interface SalesFeed {
  data: Sale[];
  src: Src;
}

export function salesReport(a: Place, feed: SalesFeed | null, deals: PlacedDeal[] | null, townName: (id: string) => string, today: string): SalesReport {
  const list = scopes(a, townName);
  const sold = (deals ?? []).filter((d) => d.sold);
  const inScope = (s: Scope) => {
    const pub = (feed?.data ?? []).filter(s.test);
    const vp = sold.filter(s.test);
    // the same closing in both places: keep the public record and add the deal's NOI-based cap rate
    const same = (p: Sale, d: PlacedDeal) => (d.bbl && p.bbls?.includes(d.bbl)) || (p.price === d.sold!.price && Math.abs(Date.parse(p.date) - Date.parse(d.sold!.date.padEnd(10, "-15"))) < 60 * 86_400_000);
    return { pub, vp, extra: vp.filter((d) => !pub.some((p) => same(p, d))), match: (p: Sale) => vp.find((d) => same(p, d)) };
  };
  const at = list.findIndex((s) => {
    const x = inScope(s);
    return x.pub.length + x.extra.length >= MIN_SALES;
  });
  const scope = list[at < 0 ? list.length - 1 : at];
  const { pub, extra, match } = inScope(scope);
  const capOf = (d: PlacedDeal | undefined) => {
    const c = d?.noi && d.sold ? (d.noi / d.sold.price) * 100 : null;
    return c != null && c >= 1 && c <= 20 ? c : null;
  };
  const all = [
    ...pub.map((p) => {
      const d = match(p);
      return { date: p.date, price: p.price, units: p.units ?? d?.units ?? null, sf: p.sf, cap: capOf(d), address: p.lots > 1 ? `${p.address} + ${p.lots - 1} more ${p.lots === 2 ? "lot" : "lots"}` : p.address, source: d ? `${feed!.src.name} + VP deal` : feed!.src.name };
    }),
    ...extra.map((d) => ({ date: d.sold!.date, price: d.sold!.price, units: d.units, sf: null, cap: capOf(d), address: d.address, source: "VP deal database" })),
  ].sort((x, y) => y.date.localeCompare(x.date));

  const vpSrc = (period: string): Src => ({ name: "VP deal database", url: "/vp/deals", period, updated: `Read ${dayOf(today)}`, geo: scope.covers, mode: "live" });
  const pubSrc: Src | null = feed ? { ...feed.src, geo: scope.covers } : null;
  const usesVp = extra.length > 0 || pub.some(match);
  // totals, not an average of averages, so one small building can't swing the result
  const rate = (key: "units" | "sf") => {
    const have = all.filter((s) => s[key]);
    return have.length ? { value: sum(have.map((s) => s.price)) / sum(have.map((s) => s[key]!)), n: have.length, mid: median(have.map((s) => s.price / s[key]!)) } : null;
  };
  // one or two sales make no average
  const [unit, sf] = (["units", "sf"] as const).map((k) => {
    const x = rate(k);
    return x && x.n >= MIN_SALES ? x : null;
  });
  const few = (key: "units" | "sf", what: string) => {
    const n = all.filter((s) => s[key]).length;
    return !all.length ? "No free sales records for this area" : n ? `Only ${n} of ${n0(all.length)} ${all.length === 1 ? "sale gives" : "sales give"} ${what}, too few for an average` : `These sales records don't give ${what}`;
  };
  const lastYear = `the year to ${dayOf(today)}`;
  const caps = all.flatMap((s) => (s.cap == null ? [] : [s.cap]));
  const asks = (deals ?? []).filter((d) => d.askCap && !d.sold);
  const askScope = list.slice(at < 0 ? list.length - 1 : at).find((s) => asks.some(s.test));
  const ask = askScope ? asks.filter(askScope.test).map((d) => d.askCap!) : [];
  const capDeals: SalesReport["caps"] = caps.length ? all.flatMap((s) => (s.cap == null ? [] : [{ address: s.address, cap: s.cap, kind: "Sold" as const }])) : askScope ? asks.filter(askScope.test).map((d) => ({ address: d.address, cap: d.askCap!, kind: "Asking" as const })) : [];
  const count = (n: number, what: string) => `${n0(n)} ${what}${n === 1 ? "" : "s"}`;
  const kpis: Metric[] = [
    caps.length
      ? { key: "cap", label: "Avg. Cap Rate", value: sum(caps) / caps.length, fmt: "pct", basis: "Estimate", detail: `Recorded NOI ÷ sale price on ${count(caps.length, "VP sold deal")}`, src: vpSrc(`Sales in ${lastYear}`) }
      : ask.length
        ? { key: "cap", label: "Avg. Cap Rate", value: sum(ask) / ask.length, fmt: "pct", basis: "Estimate", detail: `Asking cap rate on ${count(ask.length, "deal")} we tracked, not closed sales`, src: { ...vpSrc(`Deals logged in ${lastYear}`), geo: askScope!.covers } }
        : { key: "cap", label: "Avg. Cap Rate", value: null, fmt: "pct", detail: "Public sales records don't include income, and no VP deal here has a cap rate", src: null },
    { key: "per-unit", label: "Avg. Price / Unit", value: unit?.value ?? null, fmt: "money", basis: unit ? "Published" : undefined, detail: unit ? `${count(unit.n, "sale")} · median $${n0(unit.mid)}` : few("units", "unit counts"), src: unit ? (pubSrc ?? vpSrc(`Sales in ${lastYear}`)) : null },
    { key: "per-sf", label: "Avg. Price / SF", value: sf?.value ?? null, fmt: "money", basis: sf ? "Published" : undefined, detail: sf ? `${count(sf.n, "sale")} with a building size · median $${n0(sf.mid)}` : few("sf", "building size"), src: sf ? pubSrc : null },
  ];
  const rows: SaleRow[] = all.map((s) => ({ address: s.address, date: dayOf(s.date), units: s.units, price: s.price, perUnit: s.units ? s.price / s.units : null, perSf: s.sf ? s.price / s.sf : null, cap: s.cap, source: s.source }));
  const newest = feed?.data.reduce((m, s) => (s.date > m ? s.date : m), "") ?? "";
  const dated = !!newest && Date.parse(today) - Date.parse(newest) > 150 * 86_400_000;
  const notes = [
    ...(a.nyc ? ["NYC: rental apartment buildings of 5 or more units. Left out: sales under $250,000 or $25,000 a unit, which are usually family or partial transfers, single apartments, and packages that include other property types. Buildings sold together at one price count as one sale. Units include stores."] : []),
    ...(a.state === "NJ" ? ["New Jersey: apartment property (class 4C, five or more units) that the state accepted as arm's-length sales. Deeds don't give unit counts, and building size is recorded for some sales only."] : []),
    ...(a.state === "CT" ? ["Connecticut: apartment property the state didn't flag as non-market. The file gives no unit counts or building sizes, and is published once a year, so it runs behind."] : []),
    ...(a.state === "NY" && !a.nyc ? ["New York publishes no free bulk sales file outside New York City, so only VP deals can appear here. Check county land records or broker comps."] : []),
    ...(a.location && a.state === "NJ" ? ["New Jersey deeds carry no map location, so sales are matched by municipality rather than radius."] : []),
    "Public sales records never include income, so cap rates appear only where a VP deal has them.",
    ...(deals ? [] : ["The VP deal database couldn't be read just now, so only public records are shown."]),
  ];
  const widened = at !== 0 && all.length > 0 && list.length > 1;
  // a ZIP or address outside the city is matched to its whole municipality
  const townWide = !a.nyc && !a.whole && !/^(town|place)-/.test(a.id) && !scope.covers.startsWith("Within");
  return {
    covers: scope.covers,
    widened,
    basis: widened || townWide ? "Proxy" : "Published",
    period: pubSrc ? pubSrc.period : `Year to ${dayOf(today)}`,
    dated,
    count: all.length,
    kpis,
    caps: capDeals,
    rows,
    sources: [...(pubSrc ? [{ what: "Public sales", basis: "Published" as const, src: pubSrc }] : []), ...(usesVp || !pubSrc ? [{ what: "Our deals", basis: "Published" as const, src: vpSrc(`Sales in ${lastYear}`) }] : [])],
    notes,
  };
}

/** "Dec 2025 – Nov 2026" */
export function salesPeriod(sales: Sale[]): string {
  const d = sales.map((s) => s.date).sort();
  return d.length ? `${monthOf(d[0])} – ${monthOf(d.at(-1)!)}` : "—";
}
