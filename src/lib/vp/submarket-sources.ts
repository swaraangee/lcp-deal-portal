/**
 * Value Partners · Submarket Analysis — fetchers for the free public feeds (Zillow ZORI, BLS LAUS, Census building
 * permits). Pure fetch + parse, no caching: submarket-data.ts caches them at runtime and
 * scripts/vp-submarket-snapshot.ts uses the same code to build the checked-in baseline.
 */
import type { Sale } from "./submarket-types";

export const STATE_FIPS: Record<string, "NY" | "NJ" | "CT"> = { "36": "NY", "34": "NJ", "09": "CT" };

/** Monthly rents ending at Zori.month: [months skipped after `start`, then one value per month (null = gap)] */
export type RentSeries = (number | null)[];
export interface Zori {
  start: string; // YYYY-MM of the first column
  month: string; // YYYY-MM of the latest column
  zip: Record<string, RentSeries>;
  /** by county FIPS (Zillow still uses Connecticut's eight historic counties) */
  county: Record<string, RentSeries>;
  /** by "STATE|lower-case city name" */
  city: Record<string, RentSeries>;
  /** by "City, ST" as Zillow names the metro */
  metro: Record<string, RentSeries>;
}
/** [month YYYY-MM, unemployed, employed], oldest first */
export type LausPoint = [string, number, number];
/** [all permitted units, of which in 5+ unit buildings] */
export type PermitPair = [number, number];
export interface Permits {
  year: string; // last full year, YYYY
  month: string; // latest month covered by the year-to-date file, YYYY-MM
  annual: Record<string, PermitPair>;
  ytd: Record<string, PermitPair>;
  ytdPrior: Record<string, PermitPair>;
}

async function text(url: string, ms = 25_000): Promise<string> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.text();
}

/** Minimal CSV line split (quoted fields with commas; no embedded newlines in these files). */
export function csv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ── Zillow Observed Rent Index ──────────────────────────────────────────────────

const ZORI_BASE = "https://files.zillowstatic.com/research/public_csvs/zori/";
const zoriFile = (level: string) => `${ZORI_BASE}${level}_zori_uc_sfrcondomfr_sm_month.csv`;

export async function fetchZori(): Promise<Zori> {
  const [zip, county, city, metro] = await Promise.all(["Zip", "County", "City", "Metro"].map((l) => text(zoriFile(l), 45_000)));
  const read = (body: string, key: (r: string[], h: string[]) => string, stateCol = "State") => {
    const lines = body.split(/\r?\n/);
    const h = csv(lines[0]);
    const last = h.length - 1;
    const st = h.indexOf(stateCol);
    const first = h.findIndex((c) => /^\d{4}-\d{2}-\d{2}$/.test(c));
    if (st < 0 || first < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(h[last]) || !/^\d{4}-/.test(h[last - 12])) throw new Error("ZORI file layout changed");
    const out: Record<string, RentSeries> = {};
    for (const line of lines.slice(1)) {
      if (!/,(NY|NJ|CT),/.test(line)) continue;
      const r = csv(line);
      if (!["NY", "NJ", "CT"].includes(r[st])) continue;
      const k = key(r, h);
      if (!(Number(r[last]) > 0) || k in out) continue;
      let from = first;
      while (!(Number(r[from]) > 0)) from++;
      out[k] = [from - first, ...r.slice(from, last + 1).map((v) => (Number(v) > 0 ? Math.round(Number(v)) : null))];
    }
    return { out, start: h[first].slice(0, 7), month: h[last].slice(0, 7) };
  };
  const z = read(zip, (r) => r[2].padStart(5, "0"));
  const co = read(county, (r, h) => r[h.indexOf("StateCodeFIPS")].padStart(2, "0") + r[h.indexOf("MunicipalCodeFIPS")].padStart(3, "0"));
  const ci = read(city, (r, h) => `${r[h.indexOf("State")]}|${r[2].toLowerCase()}`);
  const me = read(metro, (r) => r[2], "StateName");
  if ([co, ci, me].some((x) => x.month !== z.month || x.start !== z.start)) throw new Error("ZORI files cover different months");
  if (!Object.keys(z.out).length) throw new Error("ZORI file had no NY/NJ/CT ZIPs");
  return { start: z.start, month: z.month, zip: z.out, county: co.out, city: ci.out, metro: me.out };
}

// ── BLS Local Area Unemployment Statistics ──────────────────────────────────────

/** Unemployed (04) and employed (05) residents by county, not seasonally adjusted. 25 series per call without a key. */
export async function fetchLaus(counties: string[], key = process.env.BLS_API_KEY?.trim()): Promise<Record<string, LausPoint[]>> {
  const now = new Date().getUTCFullYear();
  const ids = counties.flatMap((c) => [`LAUCN${c}0000000004`, `LAUCN${c}0000000005`]);
  const per = key ? 50 : 24; // even, so a county's pair is never split
  const byId = new Map<string, Map<string, number>>();
  for (let i = 0; i < ids.length; i += per) {
    const res = await fetch("https://api.bls.gov/publicAPI/v2/timeseries/data/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seriesid: ids.slice(i, i + per), startyear: String(now - 9), endyear: String(now), ...(key ? { registrationkey: key } : {}) }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json()) as { status: string; message?: string[]; Results?: { series: { seriesID: string; data: { year: string; period: string; value: string }[] }[] } };
    if (j.status !== "REQUEST_SUCCEEDED") throw new Error(`BLS: ${j.message?.[0] ?? j.status}`);
    for (const s of j.Results?.series ?? []) {
      const m = new Map<string, number>();
      for (const d of s.data) {
        const v = Number(d.value); // "-" = not published (e.g. October 2025, federal shutdown)
        if (/^M(0[1-9]|1[0-2])$/.test(d.period) && Number.isFinite(v)) m.set(`${d.year}-${d.period.slice(1)}`, v);
      }
      byId.set(s.seriesID, m);
    }
  }
  const out: Record<string, LausPoint[]> = {};
  for (const c of counties) {
    const un = byId.get(`LAUCN${c}0000000004`);
    const em = byId.get(`LAUCN${c}0000000005`);
    if (!un?.size || !em?.size) continue;
    out[c] = [...em.keys()].filter((m) => un.has(m)).sort().map((m) => [m, un.get(m)!, em.get(m)!]);
  }
  if (!Object.keys(out).length) throw new Error("BLS returned no county data");
  return out;
}

// ── Census Building Permits Survey ──────────────────────────────────────────────

const BPS = "https://www2.census.gov/econ/bps/County/";

export function parsePermits(body: string): Record<string, PermitPair> {
  const out: Record<string, PermitPair> = {};
  for (const line of body.split(/\r?\n/).slice(2)) {
    const r = line.split(",").map((x) => x.trim());
    if (r.length < 18 || !STATE_FIPS[r[1]]) continue;
    const u = [7, 10, 13, 16].map((i) => Number(r[i]) || 0); // units in 1 / 2 / 3-4 / 5+ unit buildings
    out[r[1] + r[2]] = [u[0] + u[1] + u[2] + u[3], u[3]];
  }
  return out;
}

export async function fetchPermits(today = new Date()): Promise<Permits> {
  // The survey posts a month about 4-8 weeks later: walk back from last month to the newest year-to-date file.
  for (let back = 1; back <= 5; back++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
    const y = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const file = (yr: number) => `${BPS}co${String(yr).slice(2)}${mm}y.txt`;
    const ytd = await text(file(y)).then(parsePermits).catch(() => null);
    if (!ytd || !Object.keys(ytd).length) continue;
    const prior = await text(file(y - 1)).then(parsePermits);
    // the annual file appears in the spring; until then the last full year is one further back
    for (const yr of [y - 1, y - 2]) {
      const annual = await text(`${BPS}co${yr}a.txt`).then(parsePermits).catch(() => null);
      if (annual && Object.keys(annual).length) return { year: String(yr), month: `${y}-${mm}`, annual, ytd, ytdPrior: prior };
    }
  }
  throw new Error("No recent building-permit file");
}

// ── Closed multifamily sales ────────────────────────────────────────────────────

async function rows<T>(url: string, params: Record<string, string>): Promise<T[]> {
  const body = await text(`${url}?${new URLSearchParams(params)}`);
  const j = JSON.parse(body) as unknown;
  if (!Array.isArray(j)) throw new Error(`unexpected answer from ${new URL(url).host}`);
  return j as T[];
}
const num = (v: string | undefined) => Number((v ?? "").replace(/,/g, "")) || 0;
export const titleCase = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim().replace(/(^|[\s/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

/** Below these a recorded price is almost always a family, partial or related-party transfer, not a market sale. */
export const MIN_PRICE = 250_000;
export const MIN_PER_UNIT = 25_000;
export const MIN_UNITS = 5;
const NYC = "https://data.cityofnewyork.us/resource/";
const BORO_COUNTY: Record<string, string> = { "1": "36061", "2": "36005", "3": "36047", "4": "36081", "5": "36085" };

interface NycRow { borough: string; neighborhood: string; building_class_category: string; block: string; lot: string; address: string; zip_code?: string; residential_units?: string; commercial_units?: string; total_units?: string; gross_square_feet?: string; sale_price: string; sale_date: string }

/**
 * NYC Department of Finance rolling sales: rental apartment buildings of 5+ units over the trailing 12 months. A deal
 * covering several buildings is recorded once per lot, each time at the full price, so lots sharing a price and date
 * are joined into one sale when they are also near each other, number three or more, or share an unround price.
 */
export async function fetchNycSales(): Promise<Sale[]> {
  const rental = /^(07|08|14) /;
  const all = await rows<NycRow>(`${NYC}usep-8jbt.json`, {
    $select: "borough,neighborhood,building_class_category,block,lot,address,zip_code,residential_units,commercial_units,total_units,gross_square_feet,sale_price,sale_date",
    $where: `sale_price::number >= ${MIN_PRICE} and not (building_class_category like '01%' or building_class_category like '02%' or building_class_category like '09%' or building_class_category like '10%' or building_class_category like '12%' or building_class_category like '13%' or building_class_category like '15%' or building_class_category like '17%')`,
    $limit: "20000",
  });
  const deals = new Map<string, NycRow[]>();
  for (const r of all) {
    if (/,\s*\S/.test(r.address)) continue; // an apartment number: one unit, not the building
    const k = `${r.sale_price}|${r.sale_date}`;
    deals.set(k, [...(deals.get(k) ?? []), r]);
  }
  const groups: NycRow[][] = [];
  for (const g of deals.values()) {
    if (g.length > 2 || num(g[0].sale_price) % 50_000) groups.push(g);
    else {
      const near = g.length === 2 && (g[0].zip_code === g[1].zip_code || g[0].neighborhood === g[1].neighborhood);
      groups.push(...(near ? [g] : g.map((r) => [r])));
    }
  }
  const out: Sale[] = [];
  for (const g of groups) {
    // a package that includes other property types has no usable price per unit
    if (!g.every((r) => rental.test(r.building_class_category))) continue;
    const add = (f: keyof NycRow) => g.reduce((t, r) => t + num(r[f]), 0);
    const units = add("total_units");
    const price = num(g[0].sale_price);
    if (add("residential_units") < MIN_UNITS || add("commercial_units") > add("residential_units") || price / units < MIN_PER_UNIT) continue;
    const zips = g.map((r) => r.zip_code ?? "");
    const zip = zips.sort((a, b) => zips.filter((z) => z === b).length - zips.filter((z) => z === a).length)[0];
    const lead = [...g].sort((a, b) => num(b.total_units) - num(a.total_units))[0];
    const sf = g.every((r) => num(r.gross_square_feet) > 0) ? add("gross_square_feet") : null;
    out.push({ address: titleCase(lead.address), lots: g.length, date: lead.sale_date.slice(0, 10), price, units, sf, county: BORO_COUNTY[lead.borough], zip, bbls: [lead, ...g.filter((r) => r !== lead)].map((r) => r.borough + r.block.padStart(5, "0") + r.lot.padStart(4, "0")) });
  }
  if (out.length < 100) throw new Error("NYC sales file looks incomplete");
  // map points come from the city's lot file; without them, address reports fall back to the ZIP
  const at = new Map<string, [number, number]>();
  const lots = out.map((s) => s.bbls![0]);
  const chunks = Array.from({ length: Math.ceil(lots.length / 400) }, (_, i) => lots.slice(i * 400, i * 400 + 400));
  await Promise.all(chunks.map(async (c) => {
    const found = await rows<{ bbl: string; latitude?: string; longitude?: string }>(`${NYC}64uk-42ks.json`, { $select: "bbl,latitude,longitude", $where: `bbl in(${c.join(",")})`, $limit: "500" }).catch(() => []);
    for (const f of found) if (f.latitude && f.longitude) at.set(f.bbl.split(".")[0], [Number(Number(f.latitude).toFixed(4)), Number(Number(f.longitude).toFixed(4))]);
  }));
  return out.map((s) => ({ ...s, at: at.get(s.bbls![0]) }));
}

/** Connecticut OPM real estate sales: apartment property, no "non-use" flag. Published yearly, so the newest 12 months lag. */
export async function fetchCtSales(townOf: Record<string, { id: string; county: string }>): Promise<Sale[]> {
  const url = "https://data.ct.gov/resource/5mzw-sjtu.json";
  const [{ d }] = await rows<{ d: string }>(url, { $select: "max(daterecorded) as d" });
  const from = `${Number(d.slice(0, 4)) - 1}${d.slice(4, 10)}`;
  const list = await rows<{ town: string; address?: string; daterecorded: string; saleamount: string; geo_coordinates?: { coordinates: [number, number] } }>(url, {
    $select: "town,address,daterecorded,saleamount,geo_coordinates",
    $where: `propertytype='Apartments' and nonusecode is null and daterecorded > '${from}' and saleamount::number >= ${MIN_PRICE}`,
    $limit: "5000",
  });
  if (list.length < 20) throw new Error("Connecticut sales file looks incomplete");
  return list.flatMap((r) => {
    const t = townOf[r.town.toLowerCase()];
    const c = r.geo_coordinates?.coordinates;
    return t && r.address ? [{ address: `${titleCase(r.address)}, ${r.town}`, lots: 1, date: r.daterecorded.slice(0, 10), price: num(r.saleamount), units: null, sf: null, county: t.county, town: t.id, at: c && c[1] > 40 ? ([Number(c[1].toFixed(4)), Number(c[0].toFixed(4))] as [number, number]) : undefined }] : [];
  });
}

/** NYPD complaints reported in `year` within a circle: [violent, property], on the same offense codes as the saved precinct counts. */
export async function fetchNypdRadius(lat: number, lon: number, miles: number, year: number): Promise<[number, number]> {
  const q = new URLSearchParams({
    $select: "ky_cd,count(*) as n",
    $where: `within_circle(lat_lon,${lat.toFixed(5)},${lon.toFixed(5)},${Math.round(miles * 1609.34)}) and rpt_dt between '${year}-01-01' and '${year}-12-31' and ky_cd in('101','104','105','106','107','109','110','341')`,
    $group: "ky_cd",
  });
  const res = await fetch(`https://data.cityofnewyork.us/resource/qgea-i56i.json?${q}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`NYPD complaints ${res.status}`);
  const out: [number, number] = [0, 0];
  for (const r of (await res.json()) as { ky_cd: string; n: string }[]) out[Number(r.ky_cd) <= 106 ? 0 : 1] += Number(r.n);
  return out;
}
