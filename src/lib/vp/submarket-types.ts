/** Value Partners · Submarket Analysis — shared types and constants. Client-safe (no server imports, no data). */
import type { LausPoint, Permits, Zori } from "./submarket-sources";

/** ACS 5-year estimates kept per geography, in this order. */
export const ACS_FIELDS = [
  "B01003_001", // 0 population
  "B25001_001", // 1 housing units
  "B25003_001", // 2 occupied units = households
  "B25003_003", // 3 renter-occupied units
  "B25004_002", // 4 vacant, for rent
  "B25004_003", // 5 rented, not yet occupied
  "B19013_001", // 6 median household income
  "B25031_001", // 7 median gross rent, all
  "B25031_002", // 8 … studio
  "B25031_003", // 9 … 1 bedroom
  "B25031_004", // 10 … 2 bedrooms
  "B25031_005", // 11 … 3 bedrooms
  "B25042_010", // 12 renter units: studio
  "B25042_011", // 13 … 1 bedroom
  "B25042_012", // 14 … 2 bedrooms
  "B25042_013", // 15 … 3 bedrooms
  "B25042_014", // 16 … 4 bedrooms
  "B25042_015", // 17 … 5+ bedrooms
] as const;
export type AcsRow = (number | null)[];

export type GeoKind = "county" | "town" | "place" | "zip" | "tract";
export interface Geo {
  kind: GeoKind;
  code: string;
  name: string;
  state: string;
  /** county FIPS (Connecticut: planning region) that BLS / permit / PEP figures are read from */
  county: string;
  /** Connecticut only: the historic county (09001 = Fairfield) */
  oldCounty?: string;
  cur: AcsRow;
  base: AcsRow | null;
  /** HUD Small Area FMR, studio … 3BR */
  fmr: number[] | null;
}
export interface Baseline {
  builtOn: string;
  acsYear: number;
  acsBase: number;
  acsReleased: string;
  pepYear: number;
  hudYear: string;
  geos: Geo[];
  /** county → [prior year, latest year] */
  pep: Record<string, { pop: [number, number]; units: [number, number] | null }>;
  permits: Permits;
  laus: Record<string, LausPoint[]>;
}

export interface AreaOption {
  id: string;
  label: string;
  sub: string;
}

/** Provenance shown next to every figure. */
export interface Src {
  name: string;
  url: string;
  /** what the figure covers, e.g. "Nov 2026" */
  period: string;
  /** when the source was last updated / when we last read it */
  updated: string;
  /** the geography actually measured (may be the county around a ZIP) */
  geo: string;
  /** live = read from the source at request time (cached); baseline = checked-in snapshot */
  mode: "live" | "baseline";
}
export type Fmt = "pct" | "signedPct" | "int" | "signedInt" | "money";
export interface Metric {
  key: string;
  label: string;
  value: number | null;
  fmt: Fmt;
  /** second line: context for the headline value */
  detail?: string;
  /** set when the value is a stand-in, not a direct reading */
  basis?: "Proxy";
  src: Src | null;
}
export interface BedroomRow {
  label: string;
  renterUnits: number | null;
  /** ZORI split by bedroom using HUD ratios (all units: ZORI itself) */
  marketRent: number | null;
  sf: number | null;
  psf: number | null;
  hudFmr: number | null;
  acsRent: number | null;
  /** per year over the five years between ACS periods, % */
  growth: number | null;
  /** rental vacancy; published for all units together only */
  vacancy: number | null;
}
/** Side-by-side geographies (radius rings / area, county, metro, state). */
export interface Comparison {
  /** approx: medians averaged from smaller areas, because Census publishes none for this shape */
  columns: { label: string; covers: string; approx: boolean }[];
  rows: { label: string; fmt: Fmt; values: (number | null)[] }[];
  src: Src;
}
/** Monthly rent history and the simple trend projection built on it. */
export interface RentTrend {
  src: Src;
  months: { month: string; rent: number }[];
  /** 60 months after the last reading */
  forecast: { month: string; rent: number }[];
  /** growth over the 12 months ending in the latest reading's calendar month, by year, % */
  annual: { year: number; growth: number; forecast: boolean }[];
  endMonth: string;
  latestGrowth: number;
  averageGrowth: number;
}
export interface SupplyYear {
  label: string;
  permits: number | null;
  deliveries: number | null;
  vacancy: number | null;
  unemployment: number | null;
}
export interface SupplyTrend {
  years: SupplyYear[];
  /** average yearly change in occupied units, county-wide */
  absorption: number | null;
  sources: { what: string; basis: "Proxy" | "Published"; src: Src }[];
  notes: string[];
}
export interface SubmarketReport {
  id: string;
  label: string;
  sub: string;
  definition: string;
  /** exact-address reports only */
  location?: { address: string; lat: number; lon: number; miles: string; tracts: number; homeTract: string };
  generatedAt: string;
  kpis: Metric[];
  profile: Metric[];
  comparison: Comparison;
  rentTrend: RentTrend | null;
  supplyTrend: SupplyTrend;
  bedrooms: BedroomRow[];
  bedroomSources: { column: string; src: Src }[];
  supply: Metric[];
  /** monthly unemployment rate, oldest first */
  unemployment: { month: string; rate: number }[];
  unemploymentSrc: Src;
  notes: string[];
  /** feeds that could not be reached, so the baseline was used */
  fallbacks: string[];
}

/** Core VP markets (quick-select pills). */
export const CORE_MARKETS: { id: string; label: string }[] = [
  { id: "county-36047", label: "Brooklyn" },
  { id: "county-36081", label: "Queens" },
  { id: "hood-upper-manhattan", label: "Upper Manhattan" },
  { id: "hood-riverdale", label: "Riverdale" },
  { id: "county-36059", label: "Long Island / Nassau" },
  { id: "county-34017", label: "Jersey City / Hudson County" },
  { id: "place-3451000", label: "Newark" },
  { id: "ctcounty-09001", label: "Norwalk / Fairfield CT" },
  { id: "county-36119", label: "Westchester" },
];

/** Assumed average unit sizes (SF) behind the $/SF column: no free public source publishes unit sizes. */
export const ASSUMED_SF = [500, 700, 950, 1250] as const;

/** Yearly and monthly history plus metro / state totals for the charts and comparison table (submarket-history.ts). */
export interface History {
  zori: Zori;
  /** county → units permitted in 5+ unit buildings, by year. Connecticut: historic counties through 2022, planning regions after */
  permits5: Record<string, Record<string, number>>;
  /** county → housing units on July 1, by year (Census Population Estimates) */
  units: Record<string, Record<string, number>>;
  /** county → ACS 1-year [vacant for rent, renter-occupied, rented not yet occupied], by year (counties of 65,000+) */
  vacancy: Record<string, Record<string, [number, number, number]>>;
  regions: Region[];
}
/** A metro area or state. `base` is summed over today's member counties, so growth compares like with like. */
export interface Region {
  code: string;
  name: string;
  counties: string[];
  zori?: string;
  cur: AcsRow;
  base: AcsRow;
}

/** Census tract: id, latitude, longitude, current ACS row, earlier ACS row redrawn to today's tract lines. */
export type Tract = [id: string, lat: number, lon: number, cur: AcsRow, base: AcsRow | null];

/** Exact-address reports: "addr:<miles>:<address>" */
export const RADII = ["0.5", "1", "3"] as const;
export const addressId = (address: string, miles: string = "1") => `addr:${miles}:${address.replace(/\s+/g, " ").trim()}`;
export function parseAddressId(id: string): { miles: string; address: string } | null {
  const m = id.match(/^addr:(0\.5|1|3):(.{5,200})$/);
  return m ? { miles: m[1], address: m[2] } : null;
}
/** Why an address could not be pinpointed, with areas or addresses to choose instead. */
export interface AreaMiss {
  error: string;
  options: AreaOption[];
}
