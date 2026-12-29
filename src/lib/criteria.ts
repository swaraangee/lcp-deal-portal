import { EXCLUDED_SECTOR_CATEGORIES } from "./constants/sectors";
import { SEED_TAXONOMY, SEED_TAXONOMY_V2, type FitWeight } from "./mandate-seed";

/**
 * LCP 2026 Investment Criteria (source: LCP_Investment_Criteria_2026.pdf)
 * Target EBITDA $700K–$20M (no revenue cap) · EBITDA-tiered geography · broad B2B taxonomy · 8 hard sector exclusions.
 * Pure functions — safe to import from client and server.
 */

export const HQ = {
  address: "16 Old Mill Road, Great Neck, NY 11023",
  lat: 40.7970832,
  lng: -73.7372432,
};

export const EBITDA_MIN = 700_000;
export const EBITDA_MAX = 20_000_000;
export const MARGIN_TARGET = 0.1;
/** Revenue stands in for undisclosed EBITDA — there is no upper revenue limit. */
export const REVENUE_PROXY_MIN = 5_000_000;

/** Tier 1 ($700K–$1.5M EBITDA) is local; Tier 2 (>$1.5M–$20M) widens the Strong Fit footprint. */
export const TIER1_MAX_EBITDA = 1_500_000;
export const TIER1_STATES = ["NY", "NJ", "CT"] as const;
export const TIER2_STATES = ["NY", "NJ", "CT", "MA", "RI", "PA"] as const;
export const TIER1_MILES = 70;
export const TIER2_MILES = 200;
/** Every state either tier treats as in-footprint. */
export const CORE_STATES = TIER2_STATES;
export const MAX_DRIVE_MILES = TIER1_MILES;
/** Within the Tier 1 radius (≤70 road miles of Great Neck); null when no distance is known. */
export function withinRadius(driveMinutes?: number | null, driveMiles?: number | null): boolean | null {
  if (driveMiles != null) return driveMiles <= TIER1_MILES;
  if (driveMinutes != null) return driveMinutes <= 90;
  return null;
}
export type CoreState = (typeof CORE_STATES)[number];

/**
 * Pipeline statuses. "Added to CIM Tracker" is never stored: choosing it tombstones the listing and deletes the
 * deal (see discardToCimTracker) — the CIM Tracker sheet is the system of record from then on.
 */
export const CIM_STATUS = "Added to CIM Tracker";
export const STATUSES = ["New", "Reviewed", CIM_STATUS] as const;
export type DealStatus = (typeof STATUSES)[number];
/** Rows saved under the old workflow (Reviewing, NDA Sent, CIM Received, Passed) read as "Reviewed". */
export const normalizeStatus = (s: string): DealStatus => (s === "New" ? "New" : "Reviewed");

export const PASS_REASONS = [
  "Below $1M EBITDA",
  "Sub-10% Margin",
  "Out of 5-State Footprint",
  "Owner-Dependent",
  "Customer Concentration",
  "Valuation",
] as const;

export const LISTING_STATUSES = ["Available", "Accepted Offer", "Under Contract", "Sold"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];
/** Statuses hidden by default — the seller is already committed to another buyer. */
export const SPOKEN_FOR: readonly string[] = ["Accepted Offer", "Under Contract", "Sold"];

/**
 * Reads the broker's status badge from the title + listing card text. Pass only the card (not the
 * detail page) — detail-page sidebars mention other listings that are "Under Contract".
 */
export function detectListingStatus(title?: string | null, cardText?: string | null): ListingStatus {
  const t = `${title ?? ""}\n${cardText ?? ""}`;
  if (/(^|\n|[-–|(]\s*)sold\s*($|\n|[)!])|\bsold\s*[-–!]|\bthis (business|listing) (has been|is) sold\b/i.test(t)) return "Sold";
  if (/\bunder (contract|loi)\b|\bloi (signed|accepted|executed)\b|\(\s*loi\s*\)|[-–|]\s*loi\b|\bin escrow\b|\b(sale|deal|closing) pending\b|\bpending (sale|closing)\b|(^|\n)\s*pending\s*($|\n)/i.test(t)) return "Under Contract";
  if (/\b(has |have )?accepted (an |a )?offer\b|\bunder offer\b|\boffer accepted\b|\bunder negotiation\b/i.test(t)) return "Accepted Offer";
  return "Available";
}

/** "Needs Review": nothing rules the deal out, but its description hasn't confirmed a mandate sector (see fit-check.ts). */
export const FIT_BADGES = ["Strong Fit", "Partial Fit", "Needs Review", "Out of Box"] as const;
export type FitBadge = (typeof FIT_BADGES)[number];

export const FEED_TIERS = ["Daily Core Feed", "Weekly Broad Sweep", "Directory Only", "Out of Mandate"] as const;

const re = (s: string) => new RegExp(s, "i");

// ── Mandate (sectors · industry segments · keywords) ─────────────────────────
// Stored in the MandateRule table and edited on the "Mandate & Keywords" page. The server compiles the active
// rules with setActiveMandate() before classifying or scoring; until then the built-in 2026 taxonomy is used.

export const FIT_WEIGHTS = ["Strong Fit", "Partial Fit"] as const;
export type { FitWeight };
export const MANDATE_CATEGORIES = ["Sector", "Industry Segment", "Keyword"] as const;
export type MandateCategory = (typeof MANDATE_CATEGORIES)[number];

export interface MandateRuleLite {
  category: string;
  value: string;
  parent: string | null;
  fitWeight: string;
  active: boolean;
}

/** Active sectors and their active segments — for filters, pickers and the Quick Import form. */
export interface Taxonomy {
  sectors: { name: string; weight: FitWeight; segments: { name: string; weight: FitWeight }[] }[];
}

interface CompiledSegment {
  sector: string;
  sub: string | null; // null = keywords attached straight to the sector
  weight: FitWeight; // min(sector weight, segment weight)
  keywords: { re: RegExp; weight: FitWeight }[];
}
interface CompiledMandate {
  taxonomy: Taxonomy;
  segments: CompiledSegment[];
}

const weakest = (...ws: (FitWeight | undefined | null)[]): FitWeight => (ws.includes("Partial Fit") ? "Partial Fit" : "Strong Fit");
const asWeight = (w: string): FitWeight => (w === "Partial Fit" ? "Partial Fit" : "Strong Fit");

/**
 * Keyword phrase → RegExp. Case-insensitive whole words; space or hyphen also matches nothing ("day care" ≈
 * "daycare"); trailing * = any ending ("landscap*"); (a|b) and ? as in regex; /…/ = raw regular expression.
 * Throws on an invalid or empty-matching pattern.
 */
export function keywordPattern(raw: string): RegExp {
  const v = raw.trim();
  let rx: RegExp;
  if (v.length > 2 && v.startsWith("/") && v.endsWith("/")) {
    rx = new RegExp(v.slice(1, -1), "i");
  } else {
    let body = v.toLowerCase();
    const open = body.endsWith("*");
    if (open) body = body.slice(0, -1).trimEnd();
    let out = "";
    for (const ch of body) {
      if (ch === " " || ch === "-") out += out.endsWith("[ -]?") ? "" : "[ -]?"; // one optional space or hyphen, never a line break
      else if ("()|?".includes(ch)) out += ch;
      else out += ch.replace(/[.*+^${}[\]\\/]/g, "\\$&");
    }
    const start = /^[\w(]/.test(body) ? "\\b" : "";
    const end = open ? "" : /[\w)?]$/.test(body) ? "\\b" : "";
    rx = new RegExp(`${start}${out}${end}`, "i");
  }
  if (rx.test("") || rx.test(" ")) throw new Error("Keyword would match everything");
  return rx;
}

/** Built-in 2026 taxonomy (base + B2B v2 pillars, merged by sector → segment → keyword) as rules — the MandateRule seed. */
export function seedRules(): (MandateRuleLite & { position: number })[] {
  const merged = new Map<string, Map<string, string[]>>();
  const sectorKw = new Map<string, string[]>();
  for (const s of [...SEED_TAXONOMY, ...SEED_TAXONOMY_V2]) {
    if (s.keywords?.length) sectorKw.set(s.name, [...new Set([...(sectorKw.get(s.name) ?? []), ...s.keywords])]);
    const segs = merged.get(s.name) ?? new Map<string, string[]>();
    for (const seg of s.segments) segs.set(seg.name, [...new Set([...(segs.get(seg.name) ?? []), ...seg.keywords])]);
    merged.set(s.name, segs);
  }
  const out: (MandateRuleLite & { position: number })[] = [];
  let pos = 0;
  for (const [sector, segs] of merged) {
    out.push({ category: "Sector", value: sector, parent: null, fitWeight: "Strong Fit", active: true, position: pos++ });
    for (const k of sectorKw.get(sector) ?? []) out.push({ category: "Keyword", value: k, parent: sector, fitWeight: "Strong Fit", active: true, position: pos++ });
    for (const [seg, kws] of segs) {
      out.push({ category: "Industry Segment", value: seg, parent: sector, fitWeight: "Strong Fit", active: true, position: pos++ });
      for (const k of kws) out.push({ category: "Keyword", value: k, parent: seg, fitWeight: "Strong Fit", active: true, position: pos++ });
    }
  }
  return out;
}

/** Rules (in position order) → matcher. Inactive rules, and anything under an inactive parent, are ignored. */
export function compileMandate(rules: MandateRuleLite[]): CompiledMandate {
  const key = (s: string) => s.trim().toLowerCase();
  const on = rules.filter((r) => r.active);
  const sectors = on.filter((r) => r.category === "Sector" && key(r.value) !== "other");
  const sectorByKey = new Map(sectors.map((s) => [key(s.value), s]));
  const segRules = on.filter((r) => r.category === "Industry Segment" && r.parent && sectorByKey.has(key(r.parent)));
  const segByKey = new Map(segRules.map((s) => [key(s.value), s]));

  const segments: CompiledSegment[] = [];
  const bySector = new Map<string, CompiledSegment[]>();
  for (const sec of sectors) {
    const list: CompiledSegment[] = segRules
      .filter((g) => key(g.parent!) === key(sec.value))
      .map((g) => ({ sector: sec.value, sub: g.value, weight: weakest(asWeight(sec.fitWeight), asWeight(g.fitWeight)), keywords: [] }));
    list.push({ sector: sec.value, sub: null, weight: asWeight(sec.fitWeight), keywords: [] }); // sector-level keywords
    bySector.set(key(sec.value), list);
  }
  for (const k of on.filter((r) => r.category === "Keyword" && r.parent)) {
    let re: RegExp;
    try {
      re = keywordPattern(k.value);
    } catch {
      continue;
    }
    const seg = segByKey.get(key(k.parent!));
    const target = seg
      ? bySector.get(key(seg.parent!))?.find((c) => c.sub && key(c.sub) === key(seg.value))
      : bySector.get(key(k.parent!))?.find((c) => c.sub === null);
    target?.keywords.push({ re, weight: asWeight(k.fitWeight) });
  }
  for (const sec of sectors) segments.push(...(bySector.get(key(sec.value)) ?? []).filter((c) => c.keywords.length));

  return {
    segments,
    taxonomy: {
      sectors: sectors.map((s) => ({
        name: s.value,
        weight: asWeight(s.fitWeight),
        segments: segRules.filter((g) => key(g.parent!) === key(s.value)).map((g) => ({ name: g.value, weight: asWeight(g.fitWeight) })),
      })),
    },
  };
}

let ACTIVE: CompiledMandate = compileMandate(seedRules());

/** Server: install the active MandateRule rows before classifying / scoring (see lib/mandate.ts). */
export function setActiveMandate(rules: MandateRuleLite[]) {
  ACTIVE = compileMandate(rules);
}
export function activeTaxonomy(): Taxonomy {
  return ACTIVE.taxonomy;
}
export const DEFAULT_TAXONOMY: Taxonomy = compileMandate(seedRules()).taxonomy;

/** Fit weight of a classified deal under the active mandate, or null when its sector isn't an active LCP sector. */
export function sectorWeightFor(sector?: string | null, subVertical?: string | null, keywordWeight?: FitWeight | null): FitWeight | null {
  const sec = ACTIVE.taxonomy.sectors.find((s) => s.name.toLowerCase() === (sector ?? "").toLowerCase());
  if (!sec) return null;
  const seg = subVertical ? sec.segments.find((g) => g.name.toLowerCase() === subVertical.toLowerCase()) : undefined;
  return weakest(sec.weight, seg?.weight, keywordWeight);
}

/** The 8 hard sector exclusions ("Out of Box") — the only business models excluded outright. */
const EXCLUSION_KEYWORDS: [string, string[]][] = EXCLUDED_SECTOR_CATEGORIES.map((c) => [c.name, c.keywords]);
const kwRegex = (k: string) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ -]/g, "[ -]?")}(s|es)?\\b`, "ig");
export const EXCLUSION_CATEGORIES = EXCLUSION_KEYWORDS.map(([label]) => label);
const EXCLUDED: { label: string; patterns: RegExp[]; extra?: RegExp }[] = EXCLUSION_KEYWORDS.map(([label, ks]) => ({
  label,
  // a "boutique law firm" is a small firm, not a shop
  patterns: ks.map((k) => (k === "boutique" ? /\bboutiques?\b(?!\s+(?:[\w-]+\s+){0,2}(?:firm|agency|practice|consult\w*|advisory|bank|manufacturer|provider|contractor)\b)/gi : kwRegex(k))),
  extra:
    label === "Retail & Consumer Storefronts" ? re("\\bjewelry (store|shop)\\b|\\bcar wash\\b")
    : label === "Food, Beverage & Hospitality" ? re("\\bpizzeria|\\bpizza (shop|restaurant)|\\bdeli\\b|\\bqsr\\b|\\bghost kitchen\\b|\\bbrewery\\b|\\bdistillery\\b|\\bwinery\\b|\\bwedding venue\\b")
    : label === "Pure E-Commerce & Digital Consumer" ? re("\\be-?commerce (store|brand|business)\\b|\\bshopify (store|brand)\\b|\\bonline (store|retail)\\b")
    : label === "Real Estate & Property-Only" ? re("\\bfor lease\\b|\\bshopping (center|plaza)|\\bmulti[- ]tenant|\\bdevelopment opportunity|\\bacre (parcel|lot|development)|\\bland for sale|\\bcommercial (property|building) for sale|\\binvestment property")
    : undefined,
}));
/** Hits of one exclusion category in `text` (keyword occurrences, summed). */
const PROPERTY = "Real Estate & Property-Only";
/** The premises that come with an operating business: "with Real Estate Available", "| Real Estate for Sale Separately", "includes real estate" */
const PREMISES =
  /(?:(?:\bwith|\band|\bplus|\binclud(?:es|ing|ed)|\bincl\.?|\bw\/|\bavailable|\boptional|[&+|,:;–—-])\s*)(?:(?:the|its|all|valuable|owned|prime|optional|available|commercial)\s+)*real estate\b(?:\s+(?:is|are|also|can be|may be|not))*(?:\s*[:(-]?\s*(?:available|included|for sale|separate(?:ly)?|optional|owned|leased|negotiable|yes|no)\b)*/gi;
/** Signs that the thing for sale is a property */
const PROPERTY_SIGNS = /\bcap rate\b|\bnoi\b|\btenants?\b|\bzon(?:ed|ing)\b|\bacres?\b|\bland development\b|\bproperty-only\b|\breal estate (?:investment|portfolio|opportunity)\b|\b(?:investment|retail|office|commercial|mixed[- ]use) (?:property|building)\b|\bshopping (?:center|plaza)\b/i;
/** Text to look for `label` in. A business that owns or rents its building is not a property listing. */
function exclusionText(label: string, text: string): string {
  if (label !== PROPERTY) return text;
  const rest = text.replace(PREMISES, " ");
  return text.length > 200 && !PROPERTY_SIGNS.test(rest) ? "" : rest;
}
const exclusionHits = (e: (typeof EXCLUDED)[number], full: string, text = exclusionText(e.label, full)) => e.patterns.reduce((n, p) => n + (text.match(p)?.length ?? 0), 0) + (e.extra && e.extra.test(text) ? 1 : 0);
/** True when `text` hits the keywords of the named exclusion category. */
export const textInExclusion = (label: string, text: string) => { const e = EXCLUDED.find((x) => x.label === label); return Boolean(e) && exclusionHits(e!, text) >= 1; };
/** First excluded category whose keywords appear at least `min` times. */
const excludedLabel = (text: string, min: number) => EXCLUDED.find((e) => exclusionHits(e, text) >= min)?.label ?? null;

/** Every match, lower-cased and completed to the end of its word ("landscap*" → "landscaping"). */
const distinct = (rx: RegExp, text: string) =>
  [...text.matchAll(rx.global ? rx : new RegExp(rx.source, `${rx.flags}g`))].map((m) => `${m[0]}${text.slice(m.index + m[0].length).match(/^\w*/)![0]}`.toLowerCase().replace(/\s+/g, " ").trim());

export interface SectorEvidence {
  sector: string;
  /** Best-matching segment of the sector */
  subVertical: string | null;
  weight: FitWeight;
  /** Distinct words that matched, and how often they appear in total */
  terms: string[];
  hits: number;
}
/** Every mandate sector `text` has keywords for, best supported first. */
export function sectorEvidence(text: string): SectorEvidence[] {
  const bySector = new Map<string, SectorEvidence & { segTerms: number }>();
  for (const seg of ACTIVE.segments) {
    const matched = seg.keywords.map((k) => ({ weight: k.weight, found: distinct(k.re, text) })).filter((k) => k.found.length);
    if (!matched.length) continue;
    const terms = [...new Set(matched.flatMap((k) => k.found))];
    const cur = bySector.get(seg.sector);
    const weight = weakest(seg.weight, matched.some((k) => k.weight === "Strong Fit") ? "Strong Fit" : "Partial Fit");
    const lead = !cur || terms.length > cur.segTerms;
    bySector.set(seg.sector, {
      sector: seg.sector,
      subVertical: lead ? seg.sub : cur.subVertical,
      weight: lead ? weight : cur.weight,
      segTerms: Math.max(terms.length, cur?.segTerms ?? 0),
      terms: [...new Set([...(cur?.terms ?? []), ...terms])],
      // overlapping keywords ("managed services", "managed services provider") count one mention once
      hits: Math.max(cur?.hits ?? 0, ...matched.map((k) => k.found.length)),
    });
  }
  return [...bySector.values()].map(({ segTerms: _s, ...e }) => (void _s, e)).sort((a, b) => b.terms.length - a.terms.length || b.hits - a.hits);
}
/** Every excluded category `text` has keywords for, most mentions first. */
export function exclusionEvidence(full: string): { label: string; terms: string[]; hits: number }[] {
  return EXCLUDED.map((e) => {
    const text = exclusionText(e.label, full);
    const terms = [...e.patterns.flatMap((p) => distinct(p, text)), ...(e.extra ? distinct(e.extra, text) : [])];
    return { label: e.label, terms: [...new Set(terms)], hits: terms.length };
  })
    .filter((e) => e.hits)
    .sort((a, b) => b.hits - a.hits);
}

const STATE_NAMES: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
  Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY",
  Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS",
  Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM",
  "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA",
  "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT",
  Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC",
};
export const STATE_CODES = new Set(Object.values(STATE_NAMES));
export const STATE_NAME_LIST = Object.keys(STATE_NAMES).sort((a, b) => b.length - a.length);

export function normalizeState(input?: string | null): string | null {
  if (!input) return null;
  const s = input.trim().replace(/\.$/, "");
  if (!s) return null;
  const up = s.toUpperCase();
  if (up.length === 2 && STATE_CODES.has(up)) return up;
  const hit = Object.entries(STATE_NAMES).find(([n]) => n.toLowerCase() === s.toLowerCase());
  return hit ? hit[1] : null;
}
export function stateFromName(name: string): string | undefined {
  return STATE_NAMES[name];
}

/** Region phrases that place a listing clearly outside the Northeast footprint. */
export const NON_CORE_REGION =
  /\b(south ?east(ern)?( u\.?s\.?)?|south ?west(ern)?|mid-?west(ern)?|north ?west(ern)?|western u\.?s\.?|west coast|pacific|gulf coast|southern u\.?s\.?|sun ?belt|rocky mountain|great lakes|canada|europe|ireland|united kingdom|u\.?k\.?|england|scotland|wales|mexico|caribbean|puerto rico|greece|cyprus|turkey|israel|india|china|japan|australia|new zealand|germany|france|spain|italy|portugal|netherlands|switzerland|sweden|norway|poland|brazil|argentina|dubai|uae|south africa|nigeria|philippines|singapore|hong kong|international)\b/i;
/** Country / continent named in free text (title, summary) — a non-US listing is always Out of Box. */
export const NON_US_TEXT = NON_CORE_REGION;

/** Title matches count double so "Healthcare Staffing Agency" beats an incidental "recruiting" in the body. */
export function classifySector(text: string, title?: string | null): { sector: string | null; subVertical: string | null; excluded: string | null; weight: FitWeight | null } {
  let best: { seg: CompiledSegment; titleHits: number; bodyHits: number; weight: FitWeight } | null = null;
  for (const seg of ACTIVE.segments) {
    let titleHits = 0;
    let bodyHits = 0;
    let strongHit = false;
    for (const k of seg.keywords) {
      const t = title ? k.re.test(title) : false;
      const b = k.re.test(text);
      if (t) titleHits++;
      if (b) bodyHits++;
      if ((t || b) && k.weight === "Strong Fit") strongHit = true;
    }
    const score = titleHits * 3 + bodyHits;
    if (score > 0 && (!best || score > best.titleHits * 3 + best.bodyHits)) best = { seg, titleHits, bodyHits, weight: weakest(seg.weight, strongHit ? "Strong Fit" : "Partial Fit") };
  }
  const exTitle = title ? excludedLabel(title, 1) : null;
  // body-only evidence needs two keyword hits — a stray "retail clients" or "bar" must not exclude a B2B operator
  const exBody = excludedLabel(text, 2);
  const core = best ? { sector: best.seg.sector, subVertical: best.seg.sub, excluded: null, weight: best.weight } : null;
  const out = (label: string) => ({ sector: "Other", subVertical: label, excluded: label, weight: null });

  // 0. Property listings ("Warehouse Space for Lease") aren't operating businesses, whatever else they mention.
  if (exTitle?.startsWith("Real Estate")) return out(exTitle);
  // 1. A core sub-vertical named in the title wins ("Commercial HVAC Contractor").
  if (core && best!.titleHits > 0) return core;
  // 2. An out-of-mandate business model in the title wins over incidental body words.
  if (exTitle) return out(exTitle);
  // 3. Body-only evidence: a strong core signal beats an exclusion; a single stray keyword does not.
  if (core && best!.bodyHits >= (title?.trim() ? 3 : 2)) return core; // titled listing: boilerplate needs 3 distinct keywords to override the title
  if (exBody) return out(exBody);
  // A lone body-text keyword ("medical practice" in boilerplate) must not classify a titled listing ("Mfg. Of Tiny Houses")
  if (core && !title?.trim()) return core;
  return { sector: null, subVertical: null, excluded: null, weight: null };
}

export type Pillar = "pass" | "partial" | "fail" | "unknown";

export interface ScoreInput {
  revenue?: number | null;
  ebitda?: number | null;
  cashFlow?: number | null;
  state?: string | null;
  locationText?: string | null;
  sector?: string | null;
  subVertical?: string | null;
  /** Weight of the keyword that classified the deal (from classifySector), when known. */
  sectorWeight?: FitWeight | null;
  driveMinutes?: number | null;
  driveMiles?: number | null;
}

export interface ScoreResult {
  fitBadge: Exclude<FitBadge, "Needs Review">;
  sizeFit: Pillar;
  geoFit: Pillar;
  sectorFit: Pillar;
  reasons: string[];
  margin: number | null;
  /** Separate proximity flag — does not by itself disqualify a financially strong deal. */
  radius: "inside" | "outside" | "unknown";
}

const m = (v: number) => `$${(v / 1_000_000).toFixed(2)}M`;

export function ebitdaMargin(revenue?: number | null, ebitda?: number | null): number | null {
  if (!revenue || ebitda == null || revenue <= 0) return null;
  return ebitda / revenue;
}

export function scoreDeal(d: ScoreInput): ScoreResult {
  const reasons: string[] = [];
  let hard = false;

  // ── Size pillar: EBITDA $700K–$20M, no revenue cap ───────────────
  let sizeFit: Pillar = "unknown";
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  if (d.ebitda != null) {
    if (d.ebitda >= EBITDA_MIN && d.ebitda <= EBITDA_MAX) {
      sizeFit = "pass";
      reasons.push(`EBITDA ${m(d.ebitda)} within $700K–$20M target (${d.ebitda <= TIER1_MAX_EBITDA ? "Tier 1" : "Tier 2"})`);
    } else if (d.ebitda < EBITDA_MIN) {
      sizeFit = "fail";
      hard = true;
      reasons.push(`EBITDA ${m(d.ebitda)} below $700K floor`);
    } else {
      sizeFit = "fail";
      reasons.push(`EBITDA ${m(d.ebitda)} above $20M ceiling`);
    }
  } else if (d.cashFlow != null && d.cashFlow < EBITDA_MIN) {
    sizeFit = "fail";
    hard = true;
    reasons.push(`Cash flow / SDE ${m(d.cashFlow)} implies EBITDA below $700K`);
  } else if (d.revenue != null) {
    const impliedOk = d.cashFlow == null || d.cashFlow / d.revenue >= MARGIN_TARGET;
    if (d.revenue >= REVENUE_PROXY_MIN && impliedOk) {
      sizeFit = "pass";
      reasons.push(`EBITDA undisclosed — revenue ${m(d.revenue)} implies a viable EBITDA${d.cashFlow != null ? `, ${Math.round((d.cashFlow / d.revenue) * 100)}% implied margin` : ""} (verify with broker)`);
    } else if (d.revenue < 3_000_000) {
      sizeFit = "fail";
      hard = true;
      reasons.push(`Revenue ${m(d.revenue)} too small to support $700K EBITDA`);
    } else {
      reasons.push(`EBITDA undisclosed — revenue ${m(d.revenue)} needs broker verification`);
    }
  } else {
    reasons.push("Financials undisclosed — request from broker");
  }
  if (margin != null) {
    reasons.push(margin >= MARGIN_TARGET ? `${(margin * 100).toFixed(1)}% EBITDA margin meets 10%+ mandate` : `${(margin * 100).toFixed(1)}% EBITDA margin below 10% mandate`);
  }

  // ── Geography pillar, tiered by EBITDA ───────────────────────────────────
  //   Tier 1 ($700K–$1.5M): Strong Fit = NY/NJ/CT or ≤70 mi of Great Neck.
  //   Tier 2 (>$1.5M–$20M): Strong Fit = NY/NJ/CT/MA/RI/PA (≤200 mi).
  //   Undisclosed location = Partial Fit. Outside both footprints = Out of Box.
  let geoFit: Pillar = "unknown";
  const st = normalizeState(d.state);
  const tier2 = (d.ebitda ?? d.cashFlow ?? 0) > TIER1_MAX_EBITDA || (d.ebitda == null && d.cashFlow == null);
  const strongStates = (tier2 ? TIER2_STATES : TIER1_STATES) as readonly string[];
  const strongMiles = tier2 ? TIER2_MILES : TIER1_MILES;
  const tierTxt = tier2 ? "NY/NJ/CT/MA/RI/PA (≤200 mi)" : "NY/NJ/CT (≤70 mi)";
  const near = withinRadius(d.driveMinutes, d.driveMiles);
  const driveTxt =
    d.driveMinutes != null || d.driveMiles != null
      ? `${d.driveMinutes != null ? `${Math.round(d.driveMinutes)} min` : ""}${d.driveMinutes != null && d.driveMiles != null ? " / " : ""}${d.driveMiles != null ? `${Math.round(d.driveMiles)} mi` : ""}`
      : "";
  const inStrong = st ? strongStates.includes(st) : null;
  const inWide = st ? (TIER2_STATES as readonly string[]).includes(st) : null;
  const milesOk = d.driveMiles != null ? d.driveMiles <= strongMiles : null;
  if (st && inStrong) {
    geoFit = "pass";
    reasons.push(`Located in ${st} — Strong Fit footprint for ${tierTxt}${driveTxt ? ` · ${driveTxt} from Great Neck` : ""}`);
  } else if (st && milesOk === true) {
    geoFit = "pass";
    reasons.push(`${st}, ${driveTxt} from Great Neck — within the ${strongMiles}-mile Strong Fit radius`);
  } else if (st && inWide) {
    geoFit = "partial";
    reasons.push(`Located in ${st} — in the wider Northeast footprint but outside the Tier 1 area (NY/NJ/CT, ≤70 mi) · Partial Fit`);
  } else if (st) {
    geoFit = "fail";
    hard = true;
    reasons.push(`Located in ${st} — outside the NY/NJ/CT/MA/RI/PA footprint`);
  } else if (d.locationText && NON_CORE_REGION.test(d.locationText)) {
    geoFit = "fail";
    hard = true;
    reasons.push(`Region "${d.locationText}" — outside the Northeast footprint`);
  } else if (milesOk === true) {
    geoFit = "pass";
    reasons.push(`${driveTxt} from Great Neck — within the ${strongMiles}-mile Strong Fit radius`);
  } else if (d.driveMiles != null) {
    geoFit = "fail";
    hard = true;
    reasons.push(`${driveTxt} from Great Neck — beyond the ${strongMiles}-mile radius`);
  } else {
    reasons.push("Location undisclosed — Partial Fit until confirmed");
  }

  // ── Sector pillar (active mandate: sector + segment + keyword weights) ───────
  let sectorFit: Pillar = "unknown";
  const weight = d.sector && d.sector !== "Other" ? sectorWeightFor(d.sector, d.subVertical, d.sectorWeight) : null;
  if (weight === "Strong Fit") {
    sectorFit = "pass";
    reasons.push(`Core sector: ${d.sector}${d.subVertical ? ` · ${d.subVertical}` : ""}`);
  } else if (weight === "Partial Fit") {
    sectorFit = "partial";
    reasons.push(`Partial-fit sector: ${d.sector}${d.subVertical ? ` · ${d.subVertical}` : ""} (weighted Partial Fit in the mandate)`);
  } else if (d.sector === "Other") {
    sectorFit = "fail";
    hard = true;
    reasons.push(`Excluded category${d.subVertical ? `: ${d.subVertical}` : ""}`);
  } else {
    // Not one of the 8 exclusions → a niche operating business: Partial Fit when size + geography work
    sectorFit = "partial";
    reasons.push(d.sector ? `${d.sector} — niche B2B / operating business (Partial Fit)` : "Niche operating business — not in a named B2B pillar (Partial Fit)");
  }

  const strong = sizeFit === "pass" && geoFit === "pass" && sectorFit === "pass";
  const fitBadge: ScoreResult["fitBadge"] = strong ? "Strong Fit" : hard || sizeFit === "fail" ? "Out of Box" : "Partial Fit";

  return { fitBadge, sizeFit, geoFit, sectorFit, reasons, margin, radius: near === true ? "inside" : near === false ? "outside" : "unknown" };
}
