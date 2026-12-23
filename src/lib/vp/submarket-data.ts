/**
 * Value Partners · Submarket Analysis engine (server only). Free public data for NY, NJ and CT:
 *   Census ACS 5-year + Population Estimates, BLS LAUS, Zillow ZORI, HUD Small Area FMR, Census building permits.
 *   Crime and closed sales are in submarket-market.ts.
 *
 * Every feed has a checked-in baseline (submarket-baseline.ts, built from the agencies' bulk files), so the page
 * works with no API keys and when a source is down. ZORI, BLS and permits are re-read live and cached. The Census
 * API stopped serving keyless requests, so CENSUS_API_KEY is only used to pick up an ACS release newer than the
 * baseline. Nothing is invented: figures with no free source come back as null.
 */
import { unstable_cache } from "next/cache";
import { BASELINE_JSON } from "./submarket-baseline";
import { HOODS, slug } from "./submarket-hoods";
import { buildingReport } from "./submarket-building";
import { crimeReport, placeDeal, radiusReliable, residentsNear, salesPeriod, salesReport, vpDeals, type DealRow, type Place, type PlacedDeal, type SalesFeed } from "./submarket-market";
import { fetchCtSales, fetchLaus, fetchNycSales, fetchNypdRadius, fetchPermits, fetchZori, STATE_FIPS, type LausPoint, type RentSeries, type Zori } from "./submarket-sources";
import { ACS_FIELDS, addressId, ASSUMED_SF, parseAddressId, townIds, type AcsRow, type AreaMiss, type AreaOption, type Baseline, type BedroomRow, type CrimeData, type GeoScope, type Sale, type SalesData, type Comparison, type Geo, type History, type Metric, type Src, type SubmarketReport, type SupplyTrend, type RentTrend, type Tract } from "./submarket-types";

let parsed: Baseline | null = null;
let towns = new Map<string, string>();
function baseline(): Baseline {
  if (parsed) return parsed;
  const b = JSON.parse(BASELINE_JSON) as Baseline;
  towns = townIds(b.geos);
  // NY/NJ cities and boroughs appear twice in the ACS (as a place and as a county subdivision): keep the place
  const places = new Set(b.geos.filter((g) => g.kind === "place").map((g) => `${g.county}|${g.name}`));
  b.geos = b.geos.filter((g) => g.kind !== "town" || !places.has(`${g.county}|${g.name}`));
  return (parsed = b);
}

// ── Areas ───────────────────────────────────────────────────────────────────────

interface Area {
  id: string;
  label: string;
  sub: string;
  definition: string;
  /** geographies summed for the current ACS period */
  geos: Geo[];
  /** … and for the earlier period (differs only for Connecticut planning regions) */
  baseGeos: Geo[];
  zips: Geo[];
  counties: string[];
  /** ZORI county code (Zillow keeps Connecticut's historic counties) */
  zoriCounty: string;
  zoriCity?: string;
  /** exact-address areas: what the Census and rent figures actually cover */
  acsGeo?: string;
  rentGeo?: string;
  /** the municipality the address is in */
  town?: string;
  location?: SubmarketReport["location"];
}
interface Entry extends AreaOption {
  search: string[];
  rank: number;
}

const BOROUGH: Record<string, string> = { "36005": "Bronx", "36047": "Brooklyn", "36061": "Manhattan", "36081": "Queens", "36085": "Staten Island" };
const CT_COUNTY: Record<string, string> = { "09001": "Fairfield County", "09003": "Hartford County", "09005": "Litchfield County", "09007": "Middlesex County", "09009": "New Haven County", "09011": "New London County", "09013": "Tolland County", "09015": "Windham County" };
const bare = (n: string) => n.replace(/ (city|town|village|borough|township|CDP|municipality)$/i, "").trim();
const typeOf = (n: string) => n.match(/ (city|town|village|borough|township|CDP|municipality)$/i)?.[1] ?? "";

let index: { byId: Map<string, Geo>; entries: Entry[]; nameCount: Map<string, number>; hoodsOf: Map<string, string[]> } | null = null;
function idx() {
  if (index) return index;
  const b = baseline();
  const byId = new Map(b.geos.map((g) => [`${g.kind}-${g.code}`, g]));
  const nameCount = new Map<string, number>();
  for (const g of b.geos) if (g.kind === "town" || g.kind === "place") nameCount.set(`${g.state}|${bare(g.name).toLowerCase()}`, (nameCount.get(`${g.state}|${bare(g.name).toLowerCase()}`) ?? 0) + 1);
  const hoodsOf = new Map<string, string[]>();
  for (const [n, , z] of HOODS.slice(1)) for (const zip of z.split(" ")) hoodsOf.set(zip, [...(hoodsOf.get(zip) ?? []), n]);

  const entries: Entry[] = [];
  const add = (id: string, label: string, sub: string, rank: number, extra: string[] = []) => entries.push({ id, label, sub, rank, search: [label, ...extra].map((s) => s.toLowerCase()) });
  for (const [n, where, z] of HOODS) add(`hood-${slug(n)}`, n, `Neighborhood · ${where}${/,/.test(where) ? "" : ", NY"}`, 1, [...n.split(" / "), ...z.split(" ")]);
  for (const [c, n] of Object.entries(CT_COUNTY)) add(`ctcounty-${c}`, `${n}, CT`, "County", 0);
  for (const g of b.geos) {
    const county = countyName(g.county);
    if (g.kind === "county") add(`county-${g.code}`, `${BOROUGH[g.code] ?? g.name}, ${g.state}`, BOROUGH[g.code] ? `Borough · ${g.name}` : g.state === "CT" ? "Planning region" : "County", 0, [g.name, ...(g.code === "36059" || g.code === "36103" ? ["Long Island"] : [])]);
    else if (g.kind === "zip") add(`zip-${g.code}`, `${g.code}, ${g.state}`, `ZIP · ${hoodsOf.get(g.code)?.[0] ?? county}`, 3);
    else add(`${g.kind}-${g.code}`, `${bare(g.name)}, ${g.state}`, `${cap(typeOf(g.name)) || "City"} · ${county}`, 2 - Math.min(0.9, (g.cur[0] ?? 0) / 1e6));
  }
  return (index = { byId, entries, nameCount, hoodsOf });
}
const cap = (s: string) => (s === "CDP" ? "Hamlet / CDP" : s.charAt(0).toUpperCase() + s.slice(1));
const countyNames = new Map<string, string>();
function countyName(code: string): string {
  if (!countyNames.size) for (const g of baseline().geos) if (g.kind === "county") countyNames.set(g.code, g.name);
  return countyNames.get(code) ?? code;
}

const clean = (s: string) => s.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
const option = (e: Entry): AreaOption => ({ id: e.id, label: e.label, sub: e.sub });

/** Areas matching a name or ZIP, best first. `exactOnly` drops prefix and mid-name matches. */
function rankAreas(term: string, st?: string, exactOnly = false): Entry[] {
  const scored: [number, Entry][] = [];
  for (const e of idx().entries) {
    if (st && !(e.label.endsWith(`, ${st}`) || e.sub.endsWith(`, ${st}`))) continue;
    let best = 9;
    for (const s0 of e.search) {
      const s = s0.replace(/, (ny|nj|ct)$/, "").replace(/[.,]/g, "");
      const v = s === term || s === `${term} county` ? 0 : s.startsWith(term) ? 1 : s.includes(` ${term}`) ? 2 : 9;
      if (v < best) best = v;
    }
    // a ZIP typed in full should offer the ZIP itself before the neighborhoods containing it
    if (best < (exactOnly ? 1 : 9)) scored.push([best * 10 + (/^\d+$/.test(term) && e.id.startsWith("zip-") ? -1 : e.rank), e]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].label.localeCompare(b[1].label)).map(([, e]) => e);
}

const STREET = /\b(st|street|rd|road|ave|av|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway|ter|terrace|way|cir|circle|tpke|turnpike|sq|square|plz|plaza|route|rte|broadway)( (n|s|e|w|ne|nw|se|sw|north|south|east|west))?$/;
const UNIT = /(?:\b(?:apt|apartment|unit|suite|ste|floor|fl|rm|room)\b|#)\s*[\w-]+/g;
const OTHER_STATE = /(^|\s)(al|ak|az|ar|ca|co|de|dc|fl|ga|hi|ia|id|il|in|ks|ky|la|ma|md|me|mi|mn|mo|ms|mt|nc|nd|ne|nh|nm|nv|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|va|vt|wa|wi|wv|wy)$/;
const OTHER_STATE_NAME = /^(california|delaware|florida|maine|maryland|massachusetts|new hampshire|ohio|pennsylvania|rhode island|texas|vermont|virginia)$/;
const STATE_NAME: Record<string, string> = { "new york": "NY", "new jersey": "NJ", connecticut: "CT", ny: "NY", nj: "NJ", ct: "CT" };

/** Areas for a pasted street address: its ZIP first, then its city / town / county / neighborhood. */
function matchAddress(raw: string): Entry[] {
  let text = raw.toLowerCase().replace(/[\r\n;]+/g, ",").replace(/[,\s]*\b(usa|united states)\b[.\s]*$/, "");
  const out: Entry[] = [];
  // Last ZIP wins. A leading 5-digit number is a house number when a street follows ("10250 Queens Blvd, …").
  const zips = [...text.matchAll(/(?<![\w-])(\d{5})(-\d{4})?(?![\w-])/g)].reverse();
  for (const z of zips) {
    const rest = text.slice(z.index + z[0].length).split(",")[0].trim();
    if (z.index === 0 && STREET.test(clean(rest))) continue;
    const hit = idx().entries.find((e) => e.id === `zip-${z[1]}`);
    if (!out.length && hit) out.push(hit);
    text = `${text.slice(0, z.index)} ${text.slice(z.index + z[0].length)}`;
  }

  const parts = text.replace(UNIT, " ").split(",").map((p) => clean(p).replace(/\bmt\b(?= \w)/g, "mount").replace(/\bft\b(?= \w)/g, "fort")).filter(Boolean);
  if (!parts.length) return out;
  const isStreet = (p: string) => /\d/.test(p) || STREET.test(p);
  let st: string | undefined;
  const last = parts[parts.length - 1];
  const m = last.match(/^(?:(.*) )?(ny|nj|ct|new york|new jersey|connecticut)$/);
  // "350 5th Ave, New York" names the city; "Queens, New York" and "…, New York, NY" name the state
  const cityNewYork = m?.[2] === "new york" && (m[1] ? isStreet(m[1]) : parts.length < 2 || isStreet(parts[parts.length - 2]));
  if (m && !cityNewYork) {
    st = STATE_NAME[m[2]];
    if (m[1]) parts[parts.length - 1] = m[1];
    else parts.pop();
  } else if (OTHER_STATE.test(last) || OTHER_STATE_NAME.test(last)) return out; // Norwalk, CA is not Norwalk, CT

  const places = parts.filter((p) => !isStreet(p) && p.length > 1);
  const find = (): Entry[] => {
    for (const p of places) {
      const hit = rankAreas(p, st, true);
      if (hit.length) return hit;
    }
    for (const p of places) {
      const hit = rankAreas(p, st);
      if (hit.length) return hit;
    }
    // No comma before the city: longest run of closing words that is a place name ("50 Rockland Rd Norwalk")
    for (const p of parts.filter(isStreet)) {
      const w = p.split(" ");
      for (let i = Math.max(1, w.length - 5); i < w.length; i++) {
        const hit = rankAreas(w.slice(i).join(" "), st, true);
        if (hit.length) return hit;
      }
    }
    return [];
  };
  return [...out, ...find().filter((e) => !out.includes(e))];
}

/** Neighborhood / city / ZIP / county / street-address search over NY, NJ and CT. */
export function searchAreas(raw: string, limit = 8): { areas: AreaOption[]; hint?: string } {
  const input = raw.trim().slice(0, 200);
  const q = clean(input);
  if (q.length < 2) return { areas: [] };
  const m = q.match(/^(.*\S)\s+(ny|nj|ct)$/); // "newark nj"
  const direct = rankAreas(m ? m[1] : q, m?.[2].toUpperCase());
  if (direct.length) return { areas: direct.slice(0, limit).map(option) };
  const near = matchAddress(input).slice(0, limit).map(option);
  return near.length ? { areas: near, hint: `Showing submarket for ${near[0].label} (nearest area match)` } : { areas: [] };
}

function resolve(id: string): Area | null {
  const { byId, entries, nameCount } = idx();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return null;
  const all = baseline().geos;
  const o = { id, label: entry.label, sub: entry.sub };
  if (id.startsWith("hood-")) {
    const h = HOODS.find(([n]) => `hood-${slug(n)}` === id)!;
    const zips = h[2].split(" ").map((z) => byId.get(`zip-${z}`)).filter((g): g is Geo => !!g);
    if (!zips.length) return null;
    const counties = [...new Set(zips.map((z) => z.county))];
    return { ...o, definition: `ZIP codes ${zips.map((z) => z.code).join(", ")} (approximate neighborhood boundary)`, geos: zips, baseGeos: zips, zips, counties, zoriCounty: counties[0] };
  }
  if (id.startsWith("ctcounty-")) {
    const code = id.slice(9);
    const towns = all.filter((g) => g.kind === "town" && g.oldCounty === code);
    // county-level feeds report planning regions: use those with most of their residents in this county
    const pop = new Map<string, [number, number]>();
    for (const t of all) if (t.kind === "town" && t.state === "CT") {
      const p = pop.get(t.county) ?? [0, 0];
      p[0] += t.cur[0] ?? 0;
      if (t.oldCounty === code) p[1] += t.cur[0] ?? 0;
      pop.set(t.county, p);
    }
    const counties = [...pop].filter(([, [t, i]]) => i > t / 2).map(([c]) => c);
    return { ...o, definition: `The ${towns.length} towns of ${CT_COUNTY[code]}; county-level series use ${counties.map(countyName).join(" + ")}`, geos: towns, baseGeos: towns, zips: all.filter((g) => g.kind === "zip" && g.oldCounty === code), counties, zoriCounty: code };
  }
  const g = byId.get(id)!;
  if (g.kind === "county") {
    const towns = g.base ? [g] : all.filter((t) => t.kind === "town" && t.county === g.code);
    return { ...o, definition: g.name + (g.state === "CT" ? " (Census county-equivalent)" : ""), geos: [g], baseGeos: towns, zips: all.filter((z) => z.kind === "zip" && z.county === g.code), counties: [g.code], zoriCounty: g.code };
  }
  if (g.kind === "zip") return { ...o, definition: `ZIP Code Tabulation Area ${g.code}, ${countyName(g.county)}`, geos: [g], baseGeos: [g], zips: [g], counties: [g.county], zoriCounty: g.oldCounty ?? g.county };
  const key = `${g.state}|${bare(g.name).toLowerCase()}`;
  // Zillow's city names carry no code, so only an unambiguous name is matched
  return { ...o, definition: `${g.name}, ${countyName(g.county)}`, geos: [g], baseGeos: [g], zips: [], counties: [g.county], zoriCounty: g.oldCounty ?? g.county, zoriCity: nameCount.get(key) === 1 ? key : undefined };
}

// ── Exact address ───────────────────────────────────────────────────────────────

interface Located {
  address: string;
  lat: number;
  lon: number;
  tract: string;
  /** county-subdivision code */
  sub: string;
}

/** Census Bureau geocoder (free, no key). Only called when someone picks the exact-address option. */
async function geocode(address: string): Promise<Located[]> {
  const q = new URLSearchParams({ address, benchmark: "Public_AR_Current", vintage: "Current_Current", format: "json" });
  const res = await fetch(`https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?${q}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Census geocoder ${res.status}`);
  const j = (await res.json()) as { result: { addressMatches: { matchedAddress: string; coordinates: { x: number; y: number }; geographies: Record<string, { GEOID: string }[]> }[] } };
  const seen = new Set<string>();
  return j.result.addressMatches.flatMap((m) => {
    const tract = m.geographies["Census Tracts"]?.[0]?.GEOID ?? "";
    if (!STATE_FIPS[tract.slice(0, 2)] || seen.has(m.matchedAddress)) return [];
    seen.add(m.matchedAddress);
    // "50 ROCKLAND RD, NORWALK, CT, 06854" → "50 Rockland Rd, Norwalk, CT 06854"
    const address = m.matchedAddress.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_, n, s) => n + s.toLowerCase()).replace(/, (Ny|Nj|Ct), (\d{5})$/, (_, s, z) => `, ${s.toUpperCase()} ${z}`);
    return [{ address, lat: m.coordinates.y, lon: m.coordinates.x, tract, sub: m.geographies["County Subdivisions"]?.[0]?.GEOID ?? "" }];
  });
}

let tracts: Promise<Tract[]> | null = null;
const loadTracts = () => (tracts ??= import("./submarket-tracts").then((m) => JSON.parse(m.TRACTS_JSON) as Tract[]));

let history: Promise<History> | null = null;
const loadHistory = () => (history ??= import("./submarket-history").then((m) => JSON.parse(m.HISTORY_JSON) as History));

let crimeData: Promise<CrimeData> | null = null;
const loadCrime = () => (crimeData ??= import("./submarket-crime").then((m) => JSON.parse(m.CRIME_JSON) as CrimeData));
let salesData: Promise<SalesData> | null = null;
const loadSales = () => (salesData ??= import("./submarket-sales").then((m) => JSON.parse(m.SALES_JSON) as SalesData));

function milesBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  return Math.hypot(x, bLat - aLat) * 69.09;
}

/** NYPD incidents within a radius; null when they can't be read. */
async function nypdNear(at: { lat: number; lon: number }, miles: string, year: number, fallbacks: string[] = []): Promise<[number, number] | null> {
  const { data } = await feed<[number, number] | null>(`nypd-${year}-${miles}-${at.lat.toFixed(5)}-${at.lon.toFixed(5)}`, "NYPD incident map", 30 * DAY, () => fetchNypdRadius(at.lat, at.lon, Number(miles), year), () => null, fallbacks);
  return data;
}
/** Crime varies block by block, so New York City addresses open at ½ mile unless too few people or incidents are in it. */
async function defaultRadius(at: Located): Promise<string> {
  if (!BOROUGH[at.tract.slice(0, 5)]) return "1";
  const [crime, all] = await Promise.all([loadCrime(), loadTracts()]);
  const residents = sum([...residentsNear(all, { ...at, homeTract: at.tract }, 0.5, crime).values()]);
  const n = await nypdNear(at, "0.5", crime.year);
  return residents >= 5000 && (!n || radiusReliable(residents, n)) ? "0.5" : "1";
}

async function resolveAddress(id: string, wanted: string, typed: string): Promise<Area | AreaMiss> {
  const address = typed.replace(new RegExp(UNIT.source, "gi"), " ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();
  const nearest = () => matchAddress(typed).slice(0, 4).map(option);
  let found: Located[];
  try {
    found = await unstable_cache(() => geocode(address), ["vp-submarket-geocode-v2", address.toLowerCase()], { revalidate: 7 * 86_400 })();
  } catch (e) {
    console.warn("[vp/submarket] geocoder:", e instanceof Error ? e.message : e);
    return { error: "The Census address service isn't responding, so the exact location can't be found right now. Try again shortly, or use the nearest area.", options: nearest() };
  }
  if (!found.length) return { error: `No exact match for "${typed}" in NY, NJ or CT. Check the street number and spelling, or use the nearest area.`, options: nearest() };
  if (found.length > 1) return { error: `"${typed}" matches more than one address. Which one do you mean?`, options: found.slice(0, 6).map((f) => ({ id: addressId(f.address, wanted), label: f.address, sub: "Exact address" })) };

  const at = found[0];
  const miles = wanted === "auto" ? await defaultRadius(at) : wanted;
  const near = (await loadTracts()).filter(([t, lat, lon]) => t === at.tract || milesBetween(at.lat, at.lon, lat, lon) <= Number(miles));
  if (!near.length) return { error: "Census has no resident data around that address. Use the nearest area instead.", options: nearest() };
  const county = at.tract.slice(0, 5);
  const geos: Geo[] = near.map(([code, , , cur, base]) => ({ kind: "tract", code, name: code, state: STATE_FIPS[code.slice(0, 2)], county, cur, base, fmr: null }));
  const zipCode = at.address.match(/(\d{5})$/)?.[1] ?? "";
  const zip = idx().byId.get(`zip-${zipCode}`);
  const around = `${miles} mi radius, ${near.length} ${near.length === 1 ? "tract" : "tracts"}`;
  return {
    id,
    label: at.address,
    sub: "Exact address",
    definition: `${around}; asking rents from ${zip ? `ZIP ${zipCode}` : "the county"} where Zillow publishes it; jobs, permits and deliveries from ${countyName(county)}`,
    geos,
    baseGeos: geos,
    zips: zip ? [zip] : [],
    counties: [county],
    zoriCounty: zip?.oldCounty ?? county,
    acsGeo: around,
    rentGeo: zip ? `ZIP ${zipCode}` : undefined,
    town: towns.get(at.sub),
    location: { address: at.address, lat: at.lat, lon: at.lon, miles, tracts: near.length, homeTract: at.tract },
  };
}

// ── Aggregation ─────────────────────────────────────────────────────────────────

const WEIGHT: Record<number, number> = { 6: 2, 7: 3, 8: 3, 9: 3, 10: 3, 11: 3 }; // medians → households / renters

/** Sums counts; household- or renter-weights medians. A count missing in any part leaves the total null. */
function combine(rows: (AcsRow | null)[]): AcsRow {
  if (rows.length === 1) return rows[0] ?? ACS_FIELDS.map(() => null);
  return ACS_FIELDS.map((_, i) => {
    const w = WEIGHT[i];
    if (w === undefined) return rows.length && rows.every((r) => r?.[i] != null) ? rows.reduce((t, r) => t + r![i]!, 0) : null;
    return weighted(rows.map((r) => [r?.[i] ?? null, r?.[w] ?? 0]));
  });
}
function weighted(pairs: [number | null, number][]): number | null {
  const ok = pairs.filter((p): p is [number, number] => p[0] != null && p[1] > 0);
  const w = ok.reduce((t, p) => t + p[1], 0);
  return w ? Math.round(ok.reduce((t, p) => t + p[0] * p[1], 0) / w) : null;
}
const change = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && b > 0 ? ((a - b) / b) * 100 : null);
const perYear = (a: number | null, b: number | null, n = 5) => (a != null && b != null && b > 0 ? ((a / b) ** (1 / n) - 1) * 100 : null);
const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
const rentalVacancy = (r: AcsRow) => (r[3] != null && r[4] != null && r[5] != null && r[3] + r[4] + r[5] > 0 ? (r[4] / (r[3] + r[4] + r[5])) * 100 : null);

// ── Live feeds (cached; baseline on failure) ────────────────────────────────────

const DAY = 86_400;
/**
 * Counties behind the core markets plus the rest of NYC and Suffolk: 24 series, exactly one keyless BLS call, so
 * browsing the core markets costs one of the 25 daily requests rather than one each.
 */
const CORE_COUNTIES = ["36005", "36047", "36061", "36081", "36085", "36059", "36103", "36119", "34013", "34017", "09120", "09190"];
const failedAt = new Map<string, number>();
type Feed<T> = { data: T; at: string; mode: "live" | "baseline" };

/** Cached live read. After a failure the feed is left alone for 10 minutes so a down source can't slow every view. */
async function feed<T>(key: string, name: string, seconds: number, live: () => Promise<T>, fallback: () => T, fallbacks: string[]): Promise<Feed<T>> {
  if (Date.now() - (failedAt.get(key) ?? 0) > 600_000) {
    try {
      const hit = await unstable_cache(async () => ({ data: await live(), at: new Date().toISOString() }), ["vp-submarket-v2", key], { revalidate: seconds })();
      return { ...hit, mode: "live" };
    } catch (e) {
      failedAt.set(key, Date.now());
      console.warn(`[vp/submarket] ${name}:`, e instanceof Error ? e.message : e);
    }
  }
  fallbacks.push(name);
  return { data: fallback(), at: baseline().builtOn, mode: "baseline" };
}

/** An ACS release newer than the baseline, when CENSUS_API_KEY is set and one exists; otherwise null. */
async function newerAcs(area: Area, key: string): Promise<{ year: number; cur: AcsRow; base: AcsRow } | null> {
  const read = async (year: number, geos: Geo[]): Promise<AcsRow | null> => {
    const ids = geos.map((g) => {
      if (g.kind === "zip") return `860Z200US${g.code}`;
      if (g.kind === "town") return `0600000US${year < 2022 && g.oldCounty ? g.oldCounty + g.code.slice(5) : g.code}`;
      return `${g.kind === "county" ? "050" : "160"}0000US${g.code}`;
    });
    const url = `https://api.census.gov/data/${year}/acs/acs5?get=${ACS_FIELDS.map((f) => `${f}E`).join(",")}&ucgid=${ids.join(",")}&key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
    if (res.status === 404) return null; // not released yet
    if (!res.ok) throw new Error(`Census API ${res.status}`);
    const [, ...rows] = (await res.json()) as string[][]; // an invalid key answers with HTML, which throws here
    if (rows.length !== geos.length) throw new Error("Census API returned fewer areas than requested");
    return combine(rows.map((r) => ACS_FIELDS.map((_, i) => (r[i] == null || Number(r[i]) < 0 ? null : Number(r[i])))));
  };
  for (let y = new Date().getUTCFullYear() - 1; y > baseline().acsYear; y--) {
    const cur = await read(y, area.geos);
    if (!cur) continue;
    const base = await read(y - 5, area.baseGeos);
    if (base) return { year: y, cur, base };
  }
  return null;
}

// ── Report ──────────────────────────────────────────────────────────────────────

const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const mon = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const signed = (v: number, d = 1) => {
  const x = Number(v.toFixed(d)) || 0; // no "-0.0%"
  return `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%`;
};
const minusYear = (ym: string) => `${Number(ym.slice(0, 4)) - 1}${ym.slice(4)}`;

/** Sums counties month by month, keeping only months every county reports. */
function combineLaus(series: LausPoint[][]): LausPoint[] {
  if (!series.length) return [];
  return series[0].flatMap(([m]) => {
    const pts = series.map((s) => s.find((p) => p[0] === m));
    return pts.every((p): p is LausPoint => !!p) ? [[m, sum(pts.map((p) => p[1])), sum(pts.map((p) => p[2]))] as LausPoint] : [];
  });
}

// ── Charts and comparison ───────────────────────────────────────────────────────

type RentPath = { path: number[]; geo: string; scope: GeoScope };
type SrcOf = (geo: string, period?: string) => Src;
const addMonths = (ym: string, n: number) => {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

/**
 * One unbroken monthly rent path ending at the latest month. Several ZIPs are renter-weighted and linked month to
 * month using only ZIPs present in both months, so a ZIP entering the index never shows up as a rent jump.
 */
function rentPath(z: Zori, parts: [RentSeries, number][]): number[] {
  const months = (Number(z.month.slice(0, 4)) - Number(z.start.slice(0, 4))) * 12 + Number(z.month.slice(5)) - Number(z.start.slice(5)) + 1;
  const cols = parts.map(([s, w]) => ({ w: parts.length === 1 ? 1 : w, at: (m: number) => (m < (s[0] ?? 0) ? null : (s[1 + m - (s[0] ?? 0)] ?? null)) }));
  const avg = (m: number, use: typeof cols) => use.reduce((t, c) => t + c.at(m)! * c.w, 0) / use.reduce((t, c) => t + c.w, 0);
  const now = cols.filter((c) => c.w > 0 && c.at(months - 1) != null);
  if (!now.length) return [];
  const out = [avg(months - 1, now)];
  for (let m = months - 1; m > 0; m--) {
    const both = now.filter((c) => c.at(m) != null && c.at(m - 1) != null);
    if (!both.length) break;
    out.unshift((out[0] * avg(m - 1, both)) / avg(m, both));
  }
  return out;
}

const FORECAST_YEARS = 5;
/** History plus a mechanical projection: growth moves in equal steps from the latest 12 months to the long-run average. */
const trendPath = (paths: RentPath[]) => paths.find((r) => r.path.length > 60); // five full years, or the average means little
function rentTrend(paths: RentPath[], z: Zori, src: SrcOf): RentTrend | null {
  const pick = trendPath(paths);
  if (!pick) return null;
  const { path, geo } = pick;
  const n = path.length;
  const latest = path[n - 1] / path[n - 13] - 1;
  const average = (path[n - 1] / path[0]) ** (12 / (n - 1)) - 1;
  const endYear = Number(z.month.slice(0, 4));
  const annual: RentTrend["annual"] = [];
  for (let i = n - 1, y = endYear; i - 12 >= 0; i -= 12, y--) annual.unshift({ year: y, growth: (path[i] / path[i - 12] - 1) * 100, forecast: false });
  const forecast: RentTrend["forecast"] = [];
  let rent = path[n - 1];
  for (let k = 1; k <= FORECAST_YEARS; k++) {
    const g = latest + ((average - latest) * k) / FORECAST_YEARS;
    annual.push({ year: endYear + k, growth: g * 100, forecast: true });
    for (let m = 1; m <= 12; m++) {
      rent *= (1 + g) ** (1 / 12);
      forecast.push({ month: addMonths(z.month, (k - 1) * 12 + m), rent: Math.round(rent) });
    }
  }
  const first = addMonths(z.month, 1 - n);
  return { src: src(geo, `${mon(first)} – ${mon(z.month)}`), months: path.map((v, i) => ({ month: addMonths(first, i), rent: Math.round(v) })), forecast, annual, endMonth: mon(z.month).split(" ")[0], latestGrowth: latest * 100, averageGrowth: average * 100 };
}

const baseGeosOf = (county: string): Geo[] => {
  const g = idx().byId.get(`county-${county}`);
  return g?.base ? [g] : baseline().geos.filter((t) => t.kind === "town" && t.county === county);
};

/** Always the saved ACS release for every column, so all geographies share one period. */
async function compare(area: Area, hist: History): Promise<Comparison> {
  const b = baseline();
  const cols: { label: string; covers: string; approx?: boolean; cur: AcsRow; base: AcsRow }[] = [];
  if (area.location) {
    const { lat, lon, homeTract } = area.location;
    const all = await loadTracts();
    for (const miles of ["0.5", "1", "3"]) {
      const near = all.filter(([t, a, o]) => milesBetween(lat, lon, a, o) <= Number(miles) || t === homeTract);
      cols.push({ label: `${miles} mi radius`, covers: `${near.length} Census ${near.length === 1 ? "tract" : "tracts"}`, approx: near.length > 1, cur: combine(near.map((t) => t[3])), base: combine(near.map((t) => t[4])) });
    }
  } else cols.push({ label: area.label, covers: area.geos.length > 1 ? `${area.geos.length} ${area.geos[0].kind === "zip" ? "ZIPs" : "towns"} combined` : area.sub.split(" · ")[0], approx: area.geos.length > 1, cur: combine(area.geos.map((g) => g.cur)), base: combine(area.baseGeos.map((g) => g.base)) });

  if (!/^(ct)?county-/.test(area.id)) {
    const geos = area.counties.map((c) => idx().byId.get(`county-${c}`)).filter((g): g is Geo => !!g);
    if (geos.length) cols.push({ label: geos.map((g) => BOROUGH[g.code] ?? g.name).join(" + "), covers: geos[0].state === "CT" ? "Planning region" : "County", approx: geos.length > 1, cur: combine(geos.map((g) => g.cur)), base: combine(area.counties.flatMap(baseGeosOf).map((g) => g.base)) });
  }
  const metro = hist.regions.find((r) => r.counties.includes(area.counties[0]));
  if (metro) cols.push({ label: metro.name, covers: `Metro · ${metro.counties.length} ${metro.code === "14860" ? "planning regions" : metro.counties.length === 1 ? "county" : "counties"}`, cur: metro.cur, base: metro.base });
  const state = hist.regions.find((r) => r.code === area.counties[0].slice(0, 2));
  if (state) cols.push({ label: state.name, covers: "State", cur: state.cur, base: state.base });

  const row = (label: string, fmt: Metric["fmt"], f: (c: AcsRow, p: AcsRow) => number | null) => ({ label, fmt, values: cols.map((c) => f(c.cur, c.base)) });
  return {
    columns: cols.map(({ label, covers, approx = false }) => ({ label, covers, approx })),
    rows: [
      row("Population", "int", (c) => c[0]),
      row("Population growth, 5 years", "signedPct", (c, p) => change(c[0], p[0])),
      row("Households", "int", (c) => c[2]),
      row("Household formation, 5 years", "signedPct", (c, p) => change(c[2], p[2])),
      row("Median household income", "money", (c) => c[6]),
      row("Renter-occupied units", "int", (c) => c[3]),
      row("Share of households renting", "pct", (c) => (c[2] && c[3] != null ? (c[3] / c[2]) * 100 : null)),
    ],
    src: { name: "Census ACS 5-Year", url: `https://data.census.gov/table?q=ACS+5-Year+${b.acsYear}`, period: `${b.acsYear - 4}–${b.acsYear}; growth vs ${b.acsBase - 4}–${b.acsBase}`, updated: `Released ${day(b.acsReleased)}`, geo: "As named in each column", mode: "baseline" },
  };
}

function supplyTrend(area: Area, hist: History, live: Baseline["permits"], jobs: LausPoint[], bps: Src, pep: Src, bls: (period: string) => Src): SupplyTrend {
  const oldCt = area.id.startsWith("ctcounty-") ? area.zoriCounty : null;
  const total = <T,>(m: Record<string, Record<string, T>>, y: number, f: (v: T[]) => number | null): number | null => {
    const v = area.counties.map((c) => m[c]?.[y]);
    if (v.length && v.every((x) => x != null)) return f(v as T[]);
    return oldCt && m[oldCt]?.[y] != null ? f([m[oldCt][y]]) : null; // Connecticut before planning regions
  };
  const ytdYear = Number(live.month.slice(0, 4));
  const monthsOf = new Map<number, LausPoint[]>();
  for (const p of jobs) monthsOf.set(Number(p[0].slice(0, 4)), [...(monthsOf.get(Number(p[0].slice(0, 4))) ?? []), p]);
  const years: SupplyTrend["years"] = [];
  for (let y = ytdYear - 10; y <= ytdYear; y++) {
    const partial = y === ytdYear && !live.month.endsWith("-12");
    const now = y === ytdYear ? live.ytd : String(y) === live.year ? live.annual : null;
    const permits = now && area.counties.every((c) => now[c]) ? sum(area.counties.map((c) => now[c][1])) : total(hist.permits5, y, sum);
    const after = total(hist.units, y, sum);
    const before = total(hist.units, y - 1, sum);
    const pts = monthsOf.get(y) ?? [];
    years.push({
      label: partial ? `${y} YTD` : String(y),
      permits,
      deliveries: after != null && before != null ? after - before : null,
      vacancy: total(hist.vacancy, y, (v) => (sum(v.map((x) => x[0])) / sum(v.map((x) => x[0] + x[1] + x[2]))) * 100),
      unemployment: pts.length >= 10 || (partial && pts.length) ? (sum(pts.map((p) => p[1])) / sum(pts.map((p) => p[1] + p[2]))) * 100 : null,
    });
  }
  const cur = combine(area.counties.map((c) => idx().byId.get(`county-${c}`)?.cur ?? null));
  const base = combine(area.counties.flatMap(baseGeosOf).map((g) => g.base));
  const absorption = cur[2] != null && base[2] != null ? (cur[2] - base[2]) / 5 : null;
  const span = (k: "permits" | "deliveries" | "vacancy" | "unemployment") => {
    const has = years.filter((y) => y[k] != null);
    return has.length ? `${has[0].label} – ${has.at(-1)!.label}` : "Not published for this area";
  };
  const b = baseline();
  const acs1: Src = { name: "Census ACS 1-Year", url: "https://data.census.gov/table/ACSDT1Y2024.B25004", period: span("vacancy"), updated: `Snapshot ${day(b.builtOn)}`, geo: bps.geo, mode: "baseline" };
  return {
    years,
    absorption,
    sources: [
      { what: "Permits, 5+ unit buildings", basis: "Proxy", src: { ...bps, period: span("permits") } },
      { what: "Net deliveries", basis: "Proxy", src: { ...pep, period: `Years to July, ${span("deliveries")}` } },
      { what: "Average absorption", basis: "Proxy", src: { ...acs1, name: "Census ACS 5-Year", period: `${b.acsYear - 4}–${b.acsYear} vs ${b.acsBase - 4}–${b.acsBase}`, updated: `Released ${day(b.acsReleased)}` } },
      { what: "Rental vacancy", basis: "Published", src: acs1 },
      { what: "Unemployment", basis: "Published", src: bls(span("unemployment")) },
    ],
    notes: [
      "County-wide stand-ins: permits proxy for construction starts, the yearly change in housing units for net deliveries, and the five-year average change in occupied units for absorption.",
      ...(years.some((y) => y.vacancy != null) ? ["Census published no standard one-year vacancy figure for 2020."] : ["Census publishes one-year vacancy only for counties of 65,000 or more."]),
      ...(oldCt ? ["Connecticut moved from counties to planning regions: permits from 2023 and vacancy from 2022 cover the planning regions, earlier years the historic county."] : area.counties[0].startsWith("09") ? ["Connecticut planning regions have no permit figures before 2023 or vacancy figures before 2022."] : []),
    ],
  };
}

// ── Crime and sales ─────────────────────────────────────────────────────────────

const townInfo = (id: string) => {
  const g = idx().byId.get(id);
  return g ? { name: bare(g.name), pop: g.cur[0] ?? 0 } : null;
};
const townsOf = (county: string) => (CT_COUNTY[county] ? baseline().geos.filter((g) => g.kind === "town" && g.oldCounty === county).map((g) => `town-${g.code}`) : [...new Set([...towns].filter(([c]) => c.startsWith(county)).map(([, id]) => id))]);
/** The smallest named neighborhood holding a ZIP. */
const hoodAround = (zip: string) => HOODS.filter(([, , z]) => z.split(" ").includes(zip)).sort((a, b) => a[2].length - b[2].length)[0];
const wideWord = (area: Area) => (area.counties.every((c) => BOROUGH[c]) ? "Borough" : "County");
const isWhole = (area: Area) => /^(ct)?county-/.test(area.id);
const proxyText = (area: Area) => `County-wide proxy — ${/^(town|place)-/.test(area.id) ? "city data" : "ZIP data"} unavailable`;

function placeOf(area: Area, crime: CrimeData): Place {
  const nyc = area.counties.every((c) => BOROUGH[c]);
  const zips = area.zips.map((z) => z.code);
  const whole = isWhole(area);
  const list = nyc ? [] : area.id.startsWith("ctcounty-") ? area.geos.map((g) => `town-${g.code}`) : whole ? [] : /^(town|place)-/.test(area.id) ? [area.id] : area.town ? [area.town] : [...new Set(zips.flatMap((z) => crime.zipTown[z] ?? []))];
  const around = nyc && zips.length === 1 ? HOODS.filter(([, , z]) => z.includes(zips[0]) && z.length > 5).sort((a, b) => a[2].length - b[2].length)[0] : undefined; // the smallest that holds it
  return {
    id: area.id,
    label: area.label,
    hood: around && { id: `hood-${slug(around[0])}`, label: around[0], zips: around[2].split(" ") },
    counties: area.counties,
    countyLabel: area.counties.map((c) => BOROUGH[c] ?? countyName(c)).join(" + "),
    zips,
    towns: list,
    state: STATE_FIPS[area.counties[0].slice(0, 2)],
    nyc,
    whole,
    location: area.location,
  };
}

const REGION: Record<string, { county?: string; st: string }> = { Brooklyn: { county: "36047", st: "NY" }, Manhattan: { county: "36061", st: "NY" }, Bronx: { county: "36005", st: "NY" }, Queens: { county: "36081", st: "NY" }, "Staten Island": { county: "36085", st: "NY" }, "New Jersey": { st: "NJ" }, Connecticut: { st: "CT" }, "Westchester / Hudson Valley": { st: "NY" }, "Long Island": { st: "NY" } };
/** Where a VP deal is, from its address, submarket and region. Anything ambiguous stays unplaced rather than guessed. */
export function whereIs(d: DealRow): Pick<PlacedDeal, "county" | "zip" | "town" | "hood"> {
  const region = REGION[d.region];
  const boro = { "1": "36061", "2": "36005", "3": "36047", "4": "36081", "5": "36085" }[d.bbl?.replace(/\D/g, "").match(/^([1-5])\d{9}$/)?.[1] ?? ""];
  const spot = (id: string | undefined) => {
    const g = id ? idx().byId.get(id) : undefined;
    return g ? { county: g.county, zip: g.kind === "zip" ? g.code : undefined, town: g.kind === "town" || g.kind === "place" ? id : undefined } : null;
  };
  const hood = d.submarket ? rankAreas(clean(d.submarket), undefined, true).find((e) => e.id.startsWith("hood-"))?.id : undefined;
  const zip = [...d.property.matchAll(/\b(\d{5})\b/g)].map((m) => m[1]).reverse().find((z) => idx().byId.has(`zip-${z}`) && !d.property.startsWith(z));
  const byZip = spot(zip && `zip-${zip}`);
  if (byZip) return { ...byZip, hood };
  const county = boro ?? region?.county;
  if (county) return { county, hood };
  // outside the city: a town named after a comma in the address, or in the submarket column
  const st = region?.st ?? d.property.match(/\b(NY|NJ|CT)\b/)?.[1];
  if (!st) return { hood };
  const names = [...d.property.split(",").slice(1), d.submarket ?? ""].map((p) => clean(p).replace(/ (ny|nj|ct)$/, "")).filter((p) => p.length > 2);
  for (const n of names) {
    const hits = rankAreas(n, st, true).filter((e) => /^(town|place|county)-/.test(e.id));
    if (hits.length === 1) return { ...spot(hits[0].id), hood };
  }
  return { hood };
}

async function salesFeed(place: Place, fallbacks: string[]): Promise<SalesFeed | null> {
  const src = (name: string, url: string, data: Sale[], updated: string, mode: Src["mode"]): SalesFeed => ({ data, src: { name, url, period: salesPeriod(data), updated, geo: "", mode } });
  if (place.state === "NY" && !place.nyc) return null;
  const saved = await loadSales();
  if (place.state === "NJ") return src("NJ Treasury SR-1A sales", "https://www.nj.gov/treasury/taxation/lpt/statdata.shtml", saved.nj, `Snapshot ${day(saved.builtOn)}`, "baseline");
  const nyc = place.nyc;
  const ctTowns = () => Object.fromEntries(baseline().geos.filter((g) => g.kind === "town" && g.state === "CT").map((g) => [bare(g.name).toLowerCase(), { id: `town-${g.code}`, county: g.county }]));
  const f = nyc ? await feed("sales-nyc", "NYC property sales", DAY, fetchNycSales, () => saved.nyc, fallbacks) : await feed("sales-ct", "Connecticut property sales", 7 * DAY, () => fetchCtSales(ctTowns()), () => saved.ct, fallbacks);
  const updated = `${f.mode === "live" ? "Checked" : "Snapshot"} ${day(f.mode === "live" ? f.at : saved.builtOn)}`;
  return nyc ? src("NYC Finance Rolling Sales", "https://data.cityofnewyork.us/City-Government/NYC-Citywide-Rolling-Calendar-Sales/usep-8jbt", f.data, updated, f.mode) : src("CT OPM Real Estate Sales", "https://data.ct.gov/Housing-and-Development/Real-Estate-Sales-2001-2024-GL/5mzw-sjtu", f.data, updated, f.mode);
}

async function market(area: Area, hist: History, fallbacks: string[]): Promise<Pick<SubmarketReport, "crime" | "sales">> {
  const crime = await loadCrime();
  const place = placeOf(area, crime);
  const today = new Date().toISOString().slice(0, 10);
  const since = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const at = place.nyc ? place.location : undefined;
  const [tractList, radius, sales, deals] = await Promise.all([
    place.nyc ? loadTracts() : [],
    at ? nypdNear(at, at.miles, crime.year, fallbacks) : null,
    salesFeed(place, fallbacks),
    vpDeals(new Date(since)).then((rows) => rows.map((d) => placeDeal(d, whereIs, since))).catch((e) => {
      console.warn("[vp/submarket] VP deals:", e instanceof Error ? e.message : e);
      return null;
    }),
  ]);
  const metro = hist.regions.find((r) => r.counties.includes(area.counties[0]));
  return {
    crime: crimeReport(place, {
      crime,
      tracts: tractList,
      radius,
      town: townInfo,
      townsOf,
      county: (c) => ({ name: CT_COUNTY[c] ?? countyName(c), pop: idx().byId.get(`county-${c}`)?.cur[0] ?? 0 }),
      oldCounty: place.state === "CT" && CT_COUNTY[area.zoriCounty] ? area.zoriCounty : undefined,
      metro,
      proxyText: proxyText(area),
      updated: `Snapshot ${day(crime.builtOn)}`,
    }),
    sales: salesReport(place, sales, deals, (id) => townInfo(id)?.name ?? id, today),
  };
}

export async function submarketReport(id: string): Promise<SubmarketReport | AreaMiss> {
  const exact = parseAddressId(id);
  const area = exact ? await resolveAddress(id, exact.miles, exact.address) : resolve(id);
  if (!area) return { error: "Unknown area. Search for an address, neighborhood, city, ZIP or county in NY, NJ or CT.", options: [] };
  if ("error" in area) return area;
  const b = baseline();
  const hist = await loadHistory();
  const fallbacks: string[] = [];
  const censusKey = process.env.CENSUS_API_KEY?.trim();
  const lausSet = area.counties.every((c) => CORE_COUNTIES.includes(c)) ? CORE_COUNTIES : area.counties;
  const [zori, permits, laus, acsLive, extra, building] = await Promise.all([
    feed("zori", "Zillow ZORI", DAY, fetchZori, () => hist.zori, fallbacks),
    feed("permits", "Census building permits", 3 * DAY, () => fetchPermits(), () => b.permits, fallbacks),
    feed(`laus-${lausSet.join("-")}`, "BLS", 3 * DAY, () => fetchLaus(lausSet), () => b.laus, fallbacks),
    censusKey && !area.location ? feed(`acs-${id}`, "Census API", 7 * DAY, () => newerAcs(area, censusKey), () => null, fallbacks) : null,
    market(area, hist, fallbacks),
    area.location ? buildingReport(area.location) : null,
  ]);

  const cur = acsLive?.data?.cur ?? combine(area.geos.map((g) => g.cur));
  const base = acsLive?.data?.base ?? combine(area.baseGeos.map((g) => g.base));
  const acsYear = acsLive?.data?.year ?? b.acsYear;
  const span = (y: number) => `${y - 4}–${y}`;
  const countyGeo = area.counties.map((c) => (BOROUGH[c] ? `${BOROUGH[c]} (${countyName(c)})` : countyName(c))).join(" + ");

  const acs: Src = { name: "Census ACS 5-Year", url: `https://data.census.gov/table?q=ACS+5-Year+${acsYear}`, period: span(acsYear), updated: acsLive?.data ? `Checked ${day(acsLive.at)}` : `Released ${day(b.acsReleased)}`, geo: area.acsGeo ?? area.label, mode: acsLive?.data ? "live" : "baseline" };
  const acsChange: Src = { ...acs, period: `${span(acsYear)} vs ${span(acsYear - 5)}` };
  const checked = (f: { at: string; mode: string }) => `${f.mode === "live" ? "Checked" : "Snapshot"} ${day(f.at)}`;
  const pepSrc: Src = { name: "Census Population Estimates", url: "https://www.census.gov/programs-surveys/popest.html", period: `Jul ${b.pepYear - 1} – Jul ${b.pepYear}`, updated: `Snapshot ${day(b.builtOn)}`, geo: countyGeo, mode: "baseline" };
  const bps: Src = { name: "Census Building Permits Survey", url: "https://www.census.gov/construction/bps/", period: `Jan – ${mon(permits.data.month)}`, updated: checked(permits), geo: countyGeo, mode: permits.mode };

  // Population, households
  const pep = area.counties.map((c) => b.pep[c]).filter(Boolean);
  const pepPop = pep.length ? change(sum(pep.map((p) => p.pop[1])), sum(pep.map((p) => p.pop[0]))) : null;
  const popGrowth = change(cur[0], base[0]);
  const hhGrowth = change(cur[2], base[2]);

  // Labor
  const lausSeries = area.counties.map((c) => laus.data[c]);
  const jobs = lausSeries.every(Boolean) ? combineLaus(lausSeries) : [];
  const byMonth = new Map(jobs.map((p) => [p[0], p]));
  const latest = jobs.at(-1);
  // the newest month that also has a year-ago figure (October 2025 was never published)
  const yoyPt = [...jobs].reverse().find((p) => byMonth.has(minusYear(p[0])));
  const yoyAgo = yoyPt ? byMonth.get(minusYear(yoyPt[0]))! : null;
  const rate = (p: LausPoint) => (p[1] / (p[1] + p[2])) * 100;
  const bls = (period: string): Src => ({ name: "BLS Local Area Unemployment (LAUS)", url: "https://www.bls.gov/lau/", period, updated: checked(laus), geo: countyGeo, mode: laus.mode });

  // Rent index, finest first: the area itself, its ZIPs, the neighborhood or city around a single ZIP, then the county
  const zipPath = (list: Geo[]) => list.flatMap((g) => (zori.data.zip[g.code] ? [[zori.data.zip[g.code], g.cur[3] ?? 0] as [RentSeries, number]] : []));
  const ofZips = (n: number, m: number) => (m === 1 ? "1 ZIP" : n === m ? `${m} ZIPs` : `${n} of ${m} ZIPs`);
  const wide = BOROUGH[area.zoriCounty] ? `${BOROUGH[area.zoriCounty]} (${countyName(area.zoriCounty)})` : (CT_COUNTY[area.zoriCounty] ?? countyName(area.zoriCounty));
  const zipRents = zipPath(area.zips);
  const oneZip = !isWhole(area) && area.zips.length === 1 && !id.startsWith("hood-") ? area.zips[0].code : null;
  const hood = oneZip ? hoodAround(oneZip) : undefined;
  const hoodZips = hood ? hood[2].split(" ").map((z) => idx().byId.get(`zip-${z}`)).filter((g): g is Geo => !!g) : [];
  const hoodRents = hoodZips.length > 1 ? zipPath(hoodZips) : [];
  const cityId = oneZip ? (area.town ?? (await loadCrime()).zipTown[oneZip]) : undefined;
  const city = cityId && !area.counties.some((c) => BOROUGH[c]) ? idx().byId.get(cityId) : undefined;
  const cityKey = city && `${city.state}|${bare(city.name).toLowerCase()}`;
  const cityRent = cityKey && idx().nameCount.get(cityKey) === 1 ? zori.data.city[cityKey] : undefined;
  const nearby = hood?.[0] ?? (city && bare(city.name));
  const zipScope = oneZip ? `ZIP ${oneZip}${nearby ? ` · ${nearby} area` : ""}` : "";
  const areaScope = isWhole(area) ? `${wideWord(area)}-wide: ${wide}` : /^(town|place)-/.test(id) ? `City or town-wide: ${bare(area.geos[0].name)}` : area.label;
  const own = isWhole(area) ? zori.data.county[area.zoriCounty] : area.zoriCity ? zori.data.city[area.zoriCity] : undefined;
  const county = zori.data.county[area.zoriCounty];
  const path = (parts: [RentSeries, number][]) => (parts.length ? rentPath(zori.data, parts) : []);
  const rents: RentPath[] = [
    { path: path(own ? [[own, 1]] : []), geo: area.label, scope: { text: areaScope, proxy: null } },
    { path: path(zipRents), geo: oneZip ? `ZIP ${oneZip}` : area.zips.length > 1 ? `${area.label} (${zipRents.length} of ${area.zips.length} ZIPs)` : area.label, scope: { text: zipScope || `${area.label} · ${ofZips(zipRents.length, area.zips.length)}`, proxy: null } },
    { path: path(hoodRents), geo: `${hood?.[0]} (${ofZips(hoodRents.length, hoodZips.length)})`, scope: { text: `Neighborhood: ${hood?.[0]} · ZIP ${oneZip} not published`, proxy: null } },
    { path: path(cityRent ? [[cityRent, 1]] : []), geo: `${city && bare(city.name)} (city or town-wide)`, scope: { text: `City or town-wide: ${city && bare(city.name)} · ZIP ${oneZip} not published`, proxy: null } },
    { path: path(county ? [[county, 1]] : []), geo: `${wide} (county proxy)`, scope: { text: `County fallback: ${BOROUGH[area.zoriCounty] ? countyName(area.zoriCounty) : wide}`, proxy: proxyText(area) } },
  ];
  const level = rents.find((r) => r.path.length);
  const rent = { v: level ? Math.round(level.path.at(-1)!) : null, geo: level?.geo ?? area.label };
  const yearly = rents.find((r) => r.path.length > 12);
  const rentYoy = { v: yearly ? change(yearly.path.at(-1), yearly.path.at(-13)) : null, geo: yearly?.geo ?? area.label };
  const none: GeoScope = { text: "Not published for this area or its county", proxy: null };
  const scopes: SubmarketReport["scopes"] = {
    rent: level?.scope ?? none,
    growth: yearly?.scope ?? none,
    trend: trendPath(rents)?.scope ?? null,
    census: { text: area.location ? `${area.location.miles} mi radius · ${area.location.tracts} Census ${area.location.tracts === 1 ? "tract" : "tracts"}` : zipScope || (id.startsWith("hood-") ? `${area.label} · ${area.zips.length === 1 ? `ZIP ${area.zips[0].code}` : `${area.zips.length} ZIPs`}` : areaScope), proxy: null },
    county: { text: countyGeo, proxy: isWhole(area) ? null : proxyText(area) },
  };
  const granularity = [area.location && `Radius: ${area.location.miles} mi`, oneZip && `ZIP ${oneZip}`, nearby].filter((x): x is string => !!x);
  const zoriSrc = (geo: string, period = mon(zori.data.month)): Src => ({ name: "Zillow Observed Rent Index (ZORI)", url: "https://www.zillow.com/research/data/", period, updated: checked(zori), geo, mode: zori.mode });

  const vac = rentalVacancy(cur);
  const vacBase = rentalVacancy(base);
  const kpis: Metric[] = [
    { key: "population", label: "Population Growth", value: popGrowth, fmt: "signedPct", detail: pepPop == null ? "over 5 years" : `over 5 years · county ${signed(pepPop)} in the year to Jul ${b.pepYear}`, src: acsChange },
    { key: "households", label: "Household Formation", value: hhGrowth, fmt: "signedPct", detail: cur[2] != null && base[2] != null ? `${cur[2] >= base[2] ? "+" : "−"}${n0(Math.abs(cur[2] - base[2]))} households over 5 years` : undefined, src: acsChange },
    { key: "employment", label: "Employment Growth", value: yoyPt && yoyAgo ? change(yoyPt[2], yoyAgo[2]) : null, fmt: "signedPct", detail: yoyPt ? `year over year · ${n0(yoyPt[2])} employed residents` : undefined, src: bls(yoyPt ? `${mon(yoyPt[0])} vs ${mon(minusYear(yoyPt[0]))}` : "—") },
    { key: "inventory", label: "Inventory / Units", value: cur[1], fmt: "int", detail: cur[3] != null ? `${n0(cur[3])} renter-occupied` : undefined, src: acs },
    { key: "vacancy", label: "Vacancy Rate", value: vac, fmt: "pct", detail: vacBase != null ? `rental units · was ${vacBase.toFixed(1)}% in ${span(acsYear - 5)}` : "rental units", src: acs },
    { key: "rent-growth", label: "Rent Growth", value: rentYoy.v, fmt: "signedPct", detail: rent.v != null ? `year over year · typical asking rent $${n0(rent.v)}` : undefined, src: zoriSrc(rentYoy.geo, `${mon(zori.data.month)} vs ${mon(minusYear(zori.data.month))}`) },
  ];
  const yearAgoLatest = latest ? byMonth.get(minusYear(latest[0])) : undefined;
  const incomeYr = perYear(cur[6], base[6]);
  const profile: Metric[] = [
    { key: "pop", label: "Population", value: cur[0], fmt: "int", src: acs },
    { key: "income", label: "Median household income", value: cur[6], fmt: "money", detail: incomeYr != null ? `${signed(incomeYr)} per year over 5 years, before inflation` : undefined, src: acs },
    { key: "renters", label: "Renter-occupied units", value: cur[3], fmt: "int", detail: cur[3] != null && cur[2] ? `${((cur[3] / cur[2]) * 100).toFixed(0)}% of households rent` : undefined, src: acs },
    { key: "rent", label: "Typical asking rent, all units", value: rent.v, fmt: "money", src: zoriSrc(rent.geo) },
    { key: "unemployment", label: "Unemployment rate", value: latest ? rate(latest) : null, fmt: "pct", detail: latest && yearAgoLatest ? `${rate(yearAgoLatest).toFixed(1)}% a year earlier` : yoyPt && yoyAgo ? `${mon(yoyPt[0])}: ${rate(yoyPt).toFixed(1)}% vs ${rate(yoyAgo).toFixed(1)}% a year earlier` : undefined, src: bls(latest ? mon(latest[0]) : "—") },
  ];

  // Bedrooms: split the overall rent index by HUD's bedroom ratios, weighted by the area's own renter mix
  const fmrFrom = area.zips.length ? area.zips : area.geos;
  const fmr = [0, 1, 2, 3].map((i) => weighted(fmrFrom.map((g) => [g.fmr?.[i] ?? null, g.cur[3] ?? 0])));
  const mix = [cur[12], cur[13], cur[14], cur[15] == null ? null : cur[15] + (cur[16] ?? 0) + (cur[17] ?? 0)];
  const mixTotal = sum(mix.map((m) => m ?? 0));
  const fmrAvg = fmr.every((f) => f != null) && mixTotal ? sum(fmr.map((f, i) => f! * (mix[i] ?? 0))) / mixTotal : null;
  const MIN_UNITS = 2500; // below this the survey sample is too thin for a growth rate
  const bedrooms: BedroomRow[] = ["Studio", "1BR", "2BR", "3BR"].map((label, i) => {
    const market = rent.v != null && fmrAvg ? Math.round((rent.v * fmr[i]!) / fmrAvg) : null;
    return { label, renterUnits: cur[12 + i], marketRent: market, sf: ASSUMED_SF[i], psf: market ? market / ASSUMED_SF[i] : null, hudFmr: fmr[i], acsRent: cur[8 + i], growth: (cur[12 + i] ?? 0) >= MIN_UNITS ? perYear(cur[8 + i], base[8 + i]) : null, vacancy: null };
  });
  bedrooms.push({ label: "All units", renterUnits: cur[3], marketRent: rent.v, sf: null, psf: null, hudFmr: null, acsRent: cur[7], growth: perYear(cur[7], base[7]), vacancy: vac });
  const hudSrc: Src = { name: "HUD Small Area Fair Market Rents", url: "https://www.huduser.gov/portal/datasets/fmr/smallarea/index.html", period: b.hudYear, updated: `Snapshot ${day(b.builtOn)}`, geo: area.zips.length > 1 ? `${area.label} (renter-weighted ZIPs)` : area.zips.length ? (area.rentGeo ?? area.label) : `Main ZIP of ${area.label}`, mode: "baseline" };

  // Supply
  const pick = (m: Record<string, [number, number]>) => (area.counties.every((c) => m[c]) ? [sum(area.counties.map((c) => m[c][0])), sum(area.counties.map((c) => m[c][1]))] : null);
  const [ytd, ytdPrior, annual] = [pick(permits.data.ytd), pick(permits.data.ytdPrior), pick(permits.data.annual)];
  const starts = change(ytd?.[1], ytdPrior?.[1]);
  const pepUnits = pep.length && pep.every((p) => p.units) ? sum(pep.map((p) => p.units![1] - p.units![0])) : null;
  const annualChange = (i: number) => (cur[i] != null && base[i] != null ? (cur[i]! - base[i]!) / 5 : null);
  const supply: Metric[] = [
    { key: "absorption", label: "Net absorption, per year", value: annualChange(2), fmt: "signedInt", basis: "Proxy", detail: "Average yearly change in occupied units", src: acsChange },
    { key: "new-units", label: "Net new units, per year", value: annualChange(1), fmt: "signedInt", detail: "Average yearly change in all housing units; compare with absorption", src: acsChange },
    { key: "starts", label: "Construction starts, year to date", value: ytd?.[1] ?? null, fmt: "int", basis: "Proxy", detail: `Units permitted in 5+ unit buildings${ytdPrior ? `; ${n0(ytdPrior[1])} in the same months of ${Number(permits.data.month.slice(0, 4)) - 1}${starts != null ? ` (${signed(starts, 0)})` : ""}` : ""}`, src: bps },
    { key: "permits", label: `All units permitted, ${permits.data.year}`, value: annual?.[0] ?? null, fmt: "int", detail: annual ? `${n0(annual[1])} in 5+ unit buildings` : undefined, src: { ...bps, period: permits.data.year } },
    { key: "completions", label: "Completions", value: null, fmt: "int", detail: "No free county-level series; see net deliveries. Confirm with local certificate-of-occupancy records.", src: null },
    { key: "deliveries", label: "Net deliveries, latest year", value: pepUnits, fmt: "signedInt", basis: "Proxy", detail: "Housing units added less units lost", src: pepSrc },
  ];

  const nyc = area.counties.some((c) => BOROUGH[c]);
  const notes = [
    "Typical asking rent is the Zillow Observed Rent Index (ZORI): what market-rate units are listed for, averaged over the middle of the market. Rent by bedroom is modeled: that index for the area named beside each figure, split using HUD's rent ratios between unit sizes and the area's own mix of rental units (3BR includes larger units in that mix). It is not a survey of listings by unit size.",
    `$/SF assumes ${ASSUMED_SF.map((s, i) => `${n0(s)} SF for a ${["studio", "1BR", "2BR", "3BR"][i]}`).join(", ")}. No free public source publishes unit sizes; replace with rent-roll figures when underwriting.`,
    "The gap between typical asking rent and median rent paid is not all achievable upside. Median paid is a five-year survey of every tenant, including rent-regulated and long-term leases, and includes utilities. Check the rent roll and regulatory status before underwriting it.",
    "Concessions and vacancy by bedroom are not published by any free public source at this level. Take them from broker comps or listings.",
    "Growth by bedroom compares Census median rents paid by all tenants, including long-term and regulated leases, so it can differ widely from growth in market asking rents. It is left blank where the area has fewer than 2,500 such units.",
    ...(area.geos.length > 1 ? ["Census publishes no medians for this combined area; rent and income medians are weighted averages of its parts."] : []),
    "Census ACS figures are five-year survey averages. Small areas, especially single ZIPs, carry wide margins of error, and vacancy is the most affected.",
    ...(nyc || area.geos.some((g) => g.state === "NJ") ? ["Part of the five-year population and household growth reflects the 2020 Census correcting earlier undercounts in the New York area, not new residents."] : []),
    ...(oneZip && nearby ? ["Neighborhood names follow ZIP codes and only approximate neighborhood lines."] : []),
    ...(area.location ? ["The radius takes in every Census tract whose center falls inside it, plus the tract the address is in, so its edge is approximate. Earlier figures were redrawn to today's tract lines by land area."] : []),
    ...(area.geos.some((g) => g.kind === "zip") ? ["Census redrew some ZIP areas in 2020, which can distort five-year changes for individual ZIPs."] : []),
  ];

  return {
    id,
    label: area.label,
    sub: area.sub,
    definition: area.definition,
    location: area.location,
    building,
    granularity,
    scopes,
    generatedAt: new Date().toISOString(),
    kpis,
    profile,
    comparison: await compare(area, hist),
    ...extra,
    rentTrend: rentTrend(rents, zori.data, zoriSrc),
    supplyTrend: supplyTrend(area, hist, permits.data, jobs, bps, pepSrc, bls),
    bedrooms,
    bedroomSources: [
      { column: "Asking rent, $/SF", src: { ...zoriSrc(rent.geo), name: "Modeled from Zillow ZORI + HUD ratios" } },
      { column: "HUD FMR", src: hudSrc },
      { column: "Median paid", src: acs },
      { column: "Growth per year", src: acsChange },
      { column: "Vacancy (all units), renter units", src: acs },
    ],
    supply,
    unemployment: jobs.slice(-12).map((p) => ({ month: mon(p[0]), rate: rate(p) })),
    unemploymentSrc: bls(jobs.length ? `${mon(jobs.slice(-12)[0][0])} – ${mon(jobs.at(-1)![0])}` : "—"),
    notes,
    fallbacks,
  };
}
