/**
 * Value Partners · Submarket Analysis engine (server only). Free public data for NY, NJ and CT:
 *   Census ACS 5-year + Population Estimates, BLS LAUS, Zillow ZORI, HUD Small Area FMR, Census building permits.
 *
 * Every feed has a checked-in baseline (submarket-baseline.ts, built from the agencies' bulk files), so the page
 * works with no API keys and when a source is down. ZORI, BLS and permits are re-read live and cached. The Census
 * API stopped serving keyless requests, so CENSUS_API_KEY is only used to pick up an ACS release newer than the
 * baseline. Nothing is invented: figures with no free source come back as null.
 */
import { unstable_cache } from "next/cache";
import { BASELINE_JSON } from "./submarket-baseline";
import { HOODS, slug } from "./submarket-hoods";
import { fetchLaus, fetchPermits, fetchZori, STATE_FIPS, type LausPoint, type RentPair } from "./submarket-sources";
import { ACS_FIELDS, addressId, ASSUMED_SF, parseAddressId, type AcsRow, type AreaMiss, type AreaOption, type Baseline, type BedroomRow, type Geo, type Metric, type Src, type SubmarketReport, type Tract } from "./submarket-types";

let parsed: Baseline | null = null;
function baseline(): Baseline {
  if (parsed) return parsed;
  const b = JSON.parse(BASELINE_JSON) as Baseline;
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
    return [{ address, lat: m.coordinates.y, lon: m.coordinates.x, tract }];
  });
}

let tracts: Promise<Tract[]> | null = null;
const loadTracts = () => (tracts ??= import("./submarket-tracts").then((m) => JSON.parse(m.TRACTS_JSON) as Tract[]));

function milesBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  return Math.hypot(x, bLat - aLat) * 69.09;
}

async function resolveAddress(id: string, miles: string, typed: string): Promise<Area | AreaMiss> {
  const address = typed.replace(new RegExp(UNIT.source, "gi"), " ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();
  const nearest = () => matchAddress(typed).slice(0, 4).map(option);
  let found: Located[];
  try {
    found = await unstable_cache(() => geocode(address), ["vp-submarket-geocode-v1", address.toLowerCase()], { revalidate: 7 * 86_400 })();
  } catch (e) {
    console.warn("[vp/submarket] geocoder:", e instanceof Error ? e.message : e);
    return { error: "The Census address service isn't responding, so the exact location can't be found right now. Try again shortly, or use the nearest area.", options: nearest() };
  }
  if (!found.length) return { error: `No exact match for "${typed}" in NY, NJ or CT. Check the street number and spelling, or use the nearest area.`, options: nearest() };
  if (found.length > 1) return { error: `"${typed}" matches more than one address. Which one do you mean?`, options: found.slice(0, 6).map((f) => ({ id: addressId(f.address, miles), label: f.address, sub: "Exact address" })) };

  const at = found[0];
  const near = (await loadTracts()).filter(([t, lat, lon]) => t === at.tract || milesBetween(at.lat, at.lon, lat, lon) <= Number(miles));
  if (!near.length) return { error: "Census has no resident data around that address. Use the nearest area instead.", options: nearest() };
  const county = at.tract.slice(0, 5);
  const geos: Geo[] = near.map(([code, , , cur, base]) => ({ kind: "tract", code, name: code, state: STATE_FIPS[code.slice(0, 2)], county, cur, base, fmr: null }));
  const zipCode = at.address.match(/(\d{5})$/)?.[1] ?? "";
  const zip = idx().byId.get(`zip-${zipCode}`);
  const around = `Within ${miles === "0.5" ? "½ mile" : miles === "1" ? "1 mile" : `${miles} miles`} (${near.length} Census ${near.length === 1 ? "tract" : "tracts"})`;
  return {
    id,
    label: at.address,
    sub: "Exact address",
    definition: `${around}; rents from ${zip ? `ZIP ${zipCode}` : "the county"}; jobs, permits and deliveries from ${countyName(county)}`,
    geos,
    baseGeos: geos,
    zips: zip ? [zip] : [],
    counties: [county],
    zoriCounty: zip?.oldCounty ?? county,
    acsGeo: around,
    rentGeo: zip ? `ZIP ${zipCode}` : undefined,
    location: { address: at.address, lat: at.lat, lon: at.lon, miles, tracts: near.length },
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
      const hit = await unstable_cache(async () => ({ data: await live(), at: new Date().toISOString() }), ["vp-submarket-v1", key], { revalidate: seconds })();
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

export async function submarketReport(id: string): Promise<SubmarketReport | AreaMiss> {
  const exact = parseAddressId(id);
  const area = exact ? await resolveAddress(id, exact.miles, exact.address) : resolve(id);
  if (!area) return { error: "Unknown area. Search for an address, neighborhood, city, ZIP or county in NY, NJ or CT.", options: [] };
  if ("error" in area) return area;
  const b = baseline();
  const fallbacks: string[] = [];
  const censusKey = process.env.CENSUS_API_KEY?.trim();
  const lausSet = area.counties.every((c) => CORE_COUNTIES.includes(c)) ? CORE_COUNTIES : area.counties;
  const [zori, permits, laus, acsLive] = await Promise.all([
    feed("zori", "Zillow ZORI", DAY, fetchZori, () => b.zori, fallbacks),
    feed("permits", "Census building permits", 3 * DAY, () => fetchPermits(), () => b.permits, fallbacks),
    feed(`laus-${lausSet.join("-")}`, "BLS", 3 * DAY, () => fetchLaus(lausSet), () => b.laus, fallbacks),
    censusKey && !area.location ? feed(`acs-${id}`, "Census API", 7 * DAY, () => newerAcs(area, censusKey), () => null, fallbacks) : null,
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

  // Rent index: the area itself, else its ZIPs (renter-weighted), else the surrounding county
  const zipPairs = area.zips.map((z) => [zori.data.zip[z.code], z.cur[3] ?? 0] as const).filter((x): x is readonly [RentPair, number] => !!x[0]);
  const withAgo = zipPairs.filter(([p]) => p[1] != null);
  const own = id.startsWith("county-") || id.startsWith("ctcounty-") ? zori.data.county[area.zoriCounty] : area.zoriCity ? zori.data.city[area.zoriCity] : undefined;
  const county = zori.data.county[area.zoriCounty];
  const countyLabel = `${BOROUGH[area.zoriCounty] ?? CT_COUNTY[area.zoriCounty] ?? countyName(area.zoriCounty)} (county proxy)`;
  const zipGeo = area.zips.length > 1 ? `${area.label} (${zipPairs.length} of ${area.zips.length} ZIPs)` : (area.rentGeo ?? area.label);
  type Pick = { v: number | null; geo: string };
  const firstOf = (...c: Pick[]): Pick => c.find((x) => x.v != null) ?? { v: null, geo: area.label };
  const rent = firstOf({ v: own?.[0] ?? null, geo: area.label }, { v: weighted(zipPairs.map(([p, w]) => [p[0], w])), geo: zipGeo }, { v: county?.[0] ?? null, geo: countyLabel });
  const rentYoy = firstOf(
    { v: change(own?.[0], own?.[1]), geo: area.label },
    { v: change(weighted(withAgo.map(([p, w]) => [p[0], w])), weighted(withAgo.map(([p, w]) => [p[1], w]))), geo: area.zips.length > 1 ? `${area.label} (${withAgo.length} of ${area.zips.length} ZIPs)` : (area.rentGeo ?? area.label) },
    { v: change(county?.[0], county?.[1]), geo: countyLabel },
  );
  const zoriSrc = (geo: string, period = mon(zori.data.month)): Src => ({ name: "Zillow Observed Rent Index (ZORI)", url: "https://www.zillow.com/research/data/", period, updated: checked(zori), geo, mode: zori.mode });

  const vac = rentalVacancy(cur);
  const vacBase = rentalVacancy(base);
  const kpis: Metric[] = [
    { key: "population", label: "Population Growth", value: popGrowth, fmt: "signedPct", detail: pepPop == null ? "over 5 years" : `over 5 years · county ${signed(pepPop)} in the year to Jul ${b.pepYear}`, src: acsChange },
    { key: "households", label: "Household Formation", value: hhGrowth, fmt: "signedPct", detail: cur[2] != null && base[2] != null ? `${cur[2] >= base[2] ? "+" : "−"}${n0(Math.abs(cur[2] - base[2]))} households over 5 years` : undefined, src: acsChange },
    { key: "employment", label: "Employment Growth", value: yoyPt && yoyAgo ? change(yoyPt[2], yoyAgo[2]) : null, fmt: "signedPct", detail: yoyPt ? `year over year · ${n0(yoyPt[2])} employed residents` : undefined, src: bls(yoyPt ? `${mon(yoyPt[0])} vs ${mon(minusYear(yoyPt[0]))}` : "—") },
    { key: "inventory", label: "Inventory / Units", value: cur[1], fmt: "int", detail: cur[3] != null ? `${n0(cur[3])} renter-occupied` : undefined, src: acs },
    { key: "vacancy", label: "Vacancy Rate", value: vac, fmt: "pct", detail: vacBase != null ? `rental units · was ${vacBase.toFixed(1)}% in ${span(acsYear - 5)}` : "rental units", src: acs },
    { key: "rent-growth", label: "Rent Growth", value: rentYoy.v, fmt: "signedPct", detail: rent.v != null ? `year over year · avg rent $${n0(rent.v)}` : undefined, src: zoriSrc(rentYoy.geo, `${mon(zori.data.month)} vs ${mon(minusYear(zori.data.month))}`) },
  ];
  const yearAgoLatest = latest ? byMonth.get(minusYear(latest[0])) : undefined;
  const incomeYr = perYear(cur[6], base[6]);
  const profile: Metric[] = [
    { key: "pop", label: "Population", value: cur[0], fmt: "int", src: acs },
    { key: "income", label: "Median household income", value: cur[6], fmt: "money", detail: incomeYr != null ? `${signed(incomeYr)} per year over 5 years, before inflation` : undefined, src: acs },
    { key: "renters", label: "Renter-occupied units", value: cur[3], fmt: "int", detail: cur[3] != null && cur[2] ? `${((cur[3] / cur[2]) * 100).toFixed(0)}% of households rent` : undefined, src: acs },
    { key: "rent", label: "Average rent, all units", value: rent.v, fmt: "money", src: zoriSrc(rent.geo) },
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
    return { label, renterUnits: cur[12 + i], marketRent: market, sf: ASSUMED_SF[i], psf: market ? market / ASSUMED_SF[i] : null, hudFmr: fmr[i], acsRent: cur[8 + i], growth: (cur[12 + i] ?? 0) >= MIN_UNITS ? perYear(cur[8 + i], base[8 + i]) : null };
  });
  bedrooms.push({ label: "All units", renterUnits: cur[3], marketRent: rent.v, sf: null, psf: null, hudFmr: null, acsRent: cur[7], growth: perYear(cur[7], base[7]) });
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
    "Average rent by bedroom is modeled: the Zillow rent index for the area, split using HUD's rent ratios between unit sizes and the area's own mix of rental units (3BR includes larger units in that mix). It is not a survey of asking rents.",
    `$/SF assumes ${ASSUMED_SF.map((s, i) => `${n0(s)} SF for a ${["studio", "1BR", "2BR", "3BR"][i]}`).join(", ")}. No free public source publishes unit sizes; replace with rent-roll figures when underwriting.`,
    "Concessions are not published by any free public source at this level. Take them from broker comps or listings.",
    "Growth by bedroom compares Census median rents paid by all tenants, including long-term and regulated leases, so it can differ widely from growth in market asking rents. It is left blank where the area has fewer than 2,500 such units.",
    ...(area.geos.length > 1 ? ["Census publishes no medians for this combined area; rent and income medians are weighted averages of its parts."] : []),
    "Census ACS figures are five-year survey averages. Small areas, especially single ZIPs, carry wide margins of error, and vacancy is the most affected.",
    ...(nyc || area.geos.some((g) => g.state === "NJ") ? ["Part of the five-year population and household growth reflects the 2020 Census correcting earlier undercounts in the New York area, not new residents."] : []),
    ...(area.location ? ["The radius takes in every Census tract whose center falls inside it, plus the tract the address is in, so its edge is approximate. Earlier figures were redrawn to today's tract lines by land area."] : []),
    ...(area.geos.some((g) => g.kind === "zip") ? ["Census redrew some ZIP areas in 2020, which can distort five-year changes for individual ZIPs."] : []),
  ];

  return {
    id,
    label: area.label,
    sub: area.sub,
    definition: area.definition,
    location: area.location,
    generatedAt: new Date().toISOString(),
    kpis,
    profile,
    bedrooms,
    bedroomSources: [
      { column: "Avg rent, $/SF", src: { ...zoriSrc(rent.geo), name: "Modeled from Zillow ZORI + HUD ratios" } },
      { column: "HUD FMR", src: hudSrc },
      { column: "Median paid, renter units", src: acs },
      { column: "Growth per year", src: acsChange },
    ],
    supply,
    unemployment: jobs.slice(-12).map((p) => ({ month: mon(p[0]), rate: rate(p) })),
    notes,
    fallbacks,
  };
}
