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

/** Rated on the average of the violent and property ratios to the local peer region: 25% under or over is Low or High. */
const LOW = 0.75;
const HIGH = 1.25;
const per1000 = ([v, p, n]: Offenses): [number, number] => [(v / n) * 1000, (p / n) * 1000];
const ratio = (a: Offenses, b: Offenses) => {
  const [x, y] = [per1000(a), per1000(b)];
  return (x[0] / y[0] + x[1] / y[1]) / 2;
};
const levelOf = (r: number): CrimeLevel => (r < LOW ? "Low" : r > HIGH ? "High" : "Moderate");
const LONG_ISLAND = ["36059", "36103"];
const STATE_NAME = { NY: "New York State", NJ: "New Jersey", CT: "Connecticut" };

/** Residents of the Census tracts centered within the radius, plus the address's own tract. */
export function residentsNear(tracts: Tract[], at: { lat: number; lon: number; homeTract: string }, miles: number, c: CrimeData): Map<string, number> {
  const w = new Map<string, number>();
  for (const [id, la, lo, cur] of tracts) {
    const p = c.tractPrecinct[id];
    if (p && (id === at.homeTract || Math.hypot((lo - at.lon) * Math.cos((at.lat * Math.PI) / 180), la - at.lat) * 69.09 <= miles)) w.set(p, (w.get(p) ?? 0) + (cur[0] ?? 0));
  }
  return w;
}
/** Below this a radius rate swings on a handful of incidents, or divides by too few residents to mean much. */
export const radiusReliable = (residents: number, n: [number, number]) => residents >= 5000 && n[0] >= 20 && n[0] + n[1] >= 100;

export interface CrimeContext {
  crime: CrimeData;
  /** New York City only */
  tracts: Tract[];
  /** NYPD incidents inside the address's radius, when they could be read */
  radius: [violent: number, property: number] | null;
  town: (id: string) => { name: string; pop: number } | null;
  /** municipalities (area ids) in a county; Connecticut also by historic county */
  townsOf: (county: string) => string[];
  county: (code: string) => { name: string; pop: number };
  /** Connecticut: the historic county around the area */
  oldCounty?: string;
  metro?: { code: string; name: string; counties: string[] };
  /** "County-wide proxy — ZIP data unavailable" */
  proxyText: string;
  updated: string;
}

export function crimeReport(a: Place, x: CrimeContext): CrimeReport {
  const c = x.crime;
  const src = (name: string, url: string, period: string, geo: string): Src => ({ name, url, period, updated: x.updated, geo, mode: "baseline" });
  const fbi = (geo: string) => src("FBI Crime in the U.S.", "https://cde.ucr.cjis.gov/", String(c.year), geo);
  const nyState = (geo: string) => src("NY State Index Crimes by County", "https://data.ny.gov/Public-Safety/Index-Crimes-by-County-and-Agency-Beginning-1990/ca8h-8gjq", String(c.nyCountyYear), geo);
  const popOf = (list: string[]) => sum(list.map((t) => x.town(t)?.pop ?? 0));
  const notes = [
    "Each area is rated against its local peer region, not the whole state. Low is at least 25% below the peer region's rate, High at least 25% above, Moderate in between. The rating averages violent offenses (murder, rape, robbery, aggravated assault) and property offenses (burglary, larceny, vehicle theft), each per 1,000 residents.",
  ];
  /** a county from published counts: the state's county total in New York, otherwise its municipalities when they cover 80% of residents */
  const countyRate = (code: string): { o: Offenses; year: number; covers: string } | null => {
    if (c.nyCounties[code]) return { o: c.nyCounties[code], year: c.nyCountyYear, covers: `${x.county(code).name}, county-wide` };
    const list = x.townsOf(code);
    const have = list.filter((t) => c.towns[t]);
    const share = list.length ? popOf(have) / popOf(list) : 0;
    return have.length && share >= 0.8 ? { o: add(have.map((t) => c.towns[t])), year: c.year, covers: `${x.county(code).name}, ${have.length} municipalities with ${Math.min(100, Math.round(share * 100))}% of residents` } : null;
  };

  // ── the area itself
  let area: Offenses | null = null;
  let label = a.label;
  let covers = "";
  let basis: CrimeReport["basis"] = "Published";
  let year = c.year;
  let proxy: string | null = null;
  let reference: CrimeReport["reference"] = null;
  const sources: CrimeReport["sources"] = [];
  const rate = (name: string, o: Offenses): NonNullable<CrimeReport["area"]> => ({ label: name, violent: per1000(o)[0], property: per1000(o)[1] });

  if (a.nyc) {
    // NYPD counts fewer assaults than the FBI definition, so its counts are scaled to the FBI's city total
    const total = add(Object.values(c.precincts));
    const scale = [c.nyc[0] / total[0], c.nyc[1] / total[1]];
    const fromPrecincts = (w: Map<string, number>): Offenses | null => {
      const used = [...w].filter(([p, n]) => n > 0 && c.precincts[p]?.[2] > 0);
      const at = (i: 0 | 1) => sum(used.map(([p, n]) => (c.precincts[p][i] * n) / c.precincts[p][2])) * scale[i];
      return used.length ? [at(0), at(1), sum(used.map(([, n]) => n))] : null;
    };
    const borough = (codes: string[]) => {
      const w = new Map<string, number>();
      for (const [id, , , cur] of x.tracts) if (codes.includes(id.slice(0, 5))) w.set(c.tractPrecinct[id], (w.get(c.tractPrecinct[id]) ?? 0) + (cur[0] ?? 0));
      return w;
    };
    const nypd = (geo: string) => src("NYPD Complaint Data", "https://data.cityofnewyork.us/Public-Safety/NYPD-Complaint-Data-Historic/qgea-i56i", String(c.year), geo);
    let w = new Map<string, number>();
    if (a.location) w = residentsNear(x.tracts, a.location, Number(a.location.miles), c);
    else if (a.whole) w = borough(a.counties);
    else for (const z of a.zips) for (const [p, n] of c.zipPrecincts[z] ?? []) w.set(p, (w.get(p) ?? 0) + n);
    const residents = sum([...w.values()]);
    basis = "Estimate";
    if (a.location && x.radius && radiusReliable(residents, x.radius)) {
      area = [x.radius[0] * scale[0], x.radius[1] * scale[1], residents];
      label = `${a.location.miles} mi radius`;
      covers = `${n0(x.radius[0] + x.radius[1])} NYPD incidents within ${a.location.miles} mi of the address`;
      sources.push({ what: "Incidents in the radius", basis, src: { ...nypd(`${a.location.miles} mi around the address`), mode: "live", updated: "Published yearly" } });
      notes.push(
        `Counts NYPD complaints mapped within ${a.location.miles} mi of the address, scaled to the FBI's total for New York City. Residents are those of the Census tracts centered in the radius, so the rate is approximate.`,
        "NYPD maps most incidents to the middle of the block or the nearest corner, and rapes to the precinct station house.",
      );
    } else {
      area = fromPrecincts(w);
      const names = [...w].filter(([, n]) => n > residents * 0.05).sort((m, n) => n[1] - m[1]).map(([p]) => p);
      const list = `${names.length === 1 ? "Precinct" : "Precincts"} ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}`;
      covers = a.whole ? `All ${w.size} police precincts in ${a.label}` : `Police ${list.toLowerCase()}`;
      if (!a.whole) label = names.length > 3 ? `${names.length} local precincts` : list;
      if (a.location) {
        notes.push(x.radius ? `Too few residents or incidents within ${a.location.miles} mi for a reliable rate, so the police precincts around the address are shown instead.` : "NYPD's incident map couldn't be read just now, so the police precincts around the address are shown instead of the radius.");
      }
      if (area) sources.push({ what: "Precinct counts", basis, src: nypd(covers) });
      if (!a.whole) notes.push("Precinct figures: the area takes the rates of the precincts its residents live in, scaled to the FBI's total for New York City.");
    }
    notes.push("Rates divide by residents. Business and shopping districts look worse than they are, because visitors and workers aren't counted.");
    if (!a.whole) {
      const b = fromPrecincts(borough(a.counties));
      if (b) reference = rate(a.countyLabel, b);
    }
  } else {
    const found = a.towns.filter((t) => c.towns[t]);
    const names = (list: string[]) => (list.length > 3 ? `${list.length} municipalities` : list.map((t) => x.town(t)?.name ?? "").join(", "));
    // a ZIP or neighborhood is not the municipality: same police force, but a stand-in
    const own = /^(town|place)-/.test(a.id);
    if (!a.whole && found.length && popOf(found) >= popOf(a.towns) * 0.8) {
      area = add(found.map((t) => c.towns[t]));
      if (!own) label = `${names(found)} (city or town-wide)`;
      covers = `${names(found)}${own ? "" : ", city or town-wide; not published by radius or ZIP"}`;
      basis = own ? "Published" : "Proxy";
      sources.push({ what: "Area", basis, src: fbi(covers) });
    } else {
      const hit = countyRate(x.oldCounty ?? a.counties[0]);
      if (hit) {
        ({ o: area, year, covers } = hit);
        basis = !a.whole ? "Proxy" : year === c.nyCountyYear ? "Published" : "Estimate";
        sources.push({ what: "Area", basis, src: year === c.nyCountyYear ? nyState(covers) : fbi(covers) });
        if (!a.whole) {
          label = `${x.county(x.oldCounty ?? a.counties[0]).name} (county-wide)`;
          proxy = x.proxyText;
          notes.push("No police figure is published for this area itself, so its county stands in.");
        }
      }
    }
    if (area && area[2] < 10_000) notes.push("With fewer than 10,000 residents, a handful of incidents can move these rates a lot.");
  }
  if (!area) return { level: null, index: null, basis: "Published", title: "", covers: "", area: null, peer: null, reference: null, proxy: null, why: "No usable police figure covers this area or its county, so it is not rated.", sources: [{ what: "Checked", basis: "Published", src: fbi(a.label) }], notes: ["No usable police figure covers this area or its county, so it is not rated."] };

  // ── its local peer region
  const metroRate = (): { o: Offenses; label: string; src: Src; mixed?: boolean } | null => {
    const m = x.metro;
    if (!m) return null;
    const name = `${m.name.split(/[-,]/)[0]} metro`;
    if (c.metros[m.code]) return { o: c.metros[m.code], label: name, src: fbi(m.name) };
    // the FBI publishes no New York metro figure: add up the counts published for its counties
    if (!m.counties.some((k) => NYC_COUNTIES.includes(k))) return null;
    const outer = m.counties.filter((k) => !NYC_COUNTIES.includes(k));
    const parts = outer.flatMap((k) => countyRate(k) ?? []);
    const people = (list: string[]) => sum(list.map((k) => x.county(k).pop));
    const lost = outer.filter((k) => !countyRate(k));
    if (people(lost) > people(m.counties) * 0.1) return null;
    return { o: add([c.nyc, ...parts.map((p) => p.o)]), label: name, src: { ...fbi(`New York City and ${parts.length} of ${outer.length} other counties in the metro, added up${lost.length ? ` (${lost.map((k) => x.county(k).name).join(", ")} not published)` : ""}`), name: "FBI + NY State county counts", period: `${c.nyCountyYear}–${c.year}` }, mixed: true };
  };
  let peer: { o: Offenses; label: string; src: Src; mixed?: boolean } | null = null;
  let peerYear = c.year;
  const wholeCounty = a.whole || proxy != null; // a county can't be measured against itself
  if (a.nyc) peer = { o: c.nyc, label: "New York City", src: fbi("New York City") };
  else if (LONG_ISLAND.includes(a.counties[0])) {
    const li = LONG_ISLAND.filter((k) => c.nyCounties[k]);
    if (li.length) [peer, peerYear] = [{ o: add(li.map((k) => c.nyCounties[k])), label: li.length === 2 ? "Long Island" : x.county(li[0]).name, src: nyState(li.map((k) => x.county(k).name).join(" + ")) }, c.nyCountyYear];
  } else {
    const code = x.oldCounty ?? a.counties[0];
    const hit = wholeCounty ? null : countyRate(code);
    if (hit) [peer, peerYear] = [{ o: hit.o, label: x.county(code).name, src: hit.year === c.nyCountyYear ? nyState(hit.covers) : fbi(hit.covers) }, hit.year];
    else {
      const m = metroRate();
      // a metro that is little more than the area itself says nothing about it
      if (m && m.o[2] >= area[2] * 1.5) peer = m;
      if (wholeCounty && peer) notes.push(`A county can't be compared with itself, so ${x.county(code).name} is rated against the ${peer.label}.`);
    }
  }
  if (peer?.mixed) notes.push(`The FBI publishes no figure for the New York metro. Its average adds up the counts published for New York City and New Jersey towns (${c.year}) and the other New York counties (${c.nyCountyYear}).`);
  else if (peer && peerYear !== year) notes.push(`The area figure is for ${year} and the ${peer.label} average for ${peerYear}, the newest published for each.`);
  const state = c.states[a.state]?.[year];
  if (state) notes.push(`For reference only, ${STATE_NAME[a.state]} as a whole in ${year}: ${per1000(state)[0].toFixed(1)} violent and ${per1000(state)[1].toFixed(1)} property offenses per 1,000 residents.`);
  notes.push("Reported offenses only, for one calendar year. Conditions vary block by block: visit the site and check recent local police reports before relying on this.");
  const why = peer ? undefined : "No separate average is published for a wider local region here, so this area is not rated.";
  if (why) notes.push(why);
  else sources.push({ what: "Peer region", basis: peer!.mixed ? "Estimate" : "Published", src: peer!.src });
  if (reference) sources.push({ what: "Borough reference", basis: "Estimate", src: { ...src("NYPD Complaint Data", "https://data.cityofnewyork.us/Public-Safety/NYPD-Complaint-Data-Historic/qgea-i56i", String(c.year), a.countyLabel) } });
  const idx = peer ? ratio(area, peer.o) : null;
  return { level: idx == null ? null : levelOf(idx), index: idx, basis, title: `${label} vs. ${peer ? `${peer.label} avg` : "local peer region (not published)"}`, covers, area: rate(label, area), peer: peer && rate(`${peer.label} avg`, peer.o), reference, proxy, why, sources, notes };
}
const NYC_COUNTIES = ["36005", "36047", "36061", "36081", "36085"];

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
    out.push({ covers: `Within ${miles} mi of the address`, test: (s) => !!s.at && Math.hypot((s.at[1] - lon) * Math.cos((lat * Math.PI) / 180), s.at[0] - lat) * 69.09 <= Number(miles) });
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
    proxy: widened && scope === list.at(-1) ? "County-wide proxy — too few sales closer in" : null,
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
