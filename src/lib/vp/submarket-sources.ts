/**
 * Value Partners · Submarket Analysis — fetchers for the free public feeds (Zillow ZORI, BLS LAUS, Census building
 * permits). Pure fetch + parse, no caching: submarket-data.ts caches them at runtime and
 * scripts/vp-submarket-snapshot.ts uses the same code to build the checked-in baseline.
 */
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
