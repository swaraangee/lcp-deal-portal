/**
 * Value Partners mandate & kill-rule engine — VP Acquisitions Playbook v2.
 * Pure and client-safe (no server imports): the refresh, the importer, the API and the All Deals table all score
 * with this one function.
 *
 *  1. Hard Kills      → mandateFit "Out of Box", suggested status "Killed / Passed"
 *  2. Information Hold → mandateFit "Needs Info" (never kill on missing data)
 *  3. Quick Yield Check (Standard Base Debt Test) → "Strong Fit" when the going-in cap clears ≈7.1%,
 *     otherwise "Partial Fit" labelled "Price Gap / Reprice".
 */

// ── Standard Base Debt Test ───────────────────────────────────────────────────
export const DEBT = { ltv: 0.65, rate: 0.06, years: 30, dscr: 1.25, cocFloor: 0.07 } as const;
/** Annual mortgage constant for 6.0% / 30-yr amortizing ≈ 7.19% of the loan. */
export const MORTGAGE_CONSTANT = (() => {
  const r = DEBT.rate / 12;
  const n = DEBT.years * 12;
  return (12 * r) / (1 - (1 + r) ** -n);
})();
/** Annual debt service as a share of price at 65% LTV ≈ 4.68%. */
export const DEBT_SERVICE_PCT = DEBT.ltv * MORTGAGE_CONSTANT * 100;
/** Going-in cap that delivers the 7.0% cash-on-cash floor on 35% equity ≈ 7.13%. */
export const YIELD_HURDLE_CAP = DEBT_SERVICE_PCT + (1 - DEBT.ltv) * DEBT.cocFloor * 100;

export interface YieldCheck {
  capPct: number; // going-in cap at ask, percent
  debtServicePct: number;
  dscr: number;
  cashOnCashPct: number;
  hurdleCapPct: number;
  clears: boolean;
  /** Price at which the deal would clear the hurdle (NOI ÷ hurdle cap), when NOI is known. */
  repricePrice: number | null;
  label: "Clears Yield" | "Price Gap / Reprice";
}

/** Normalizes a cap that may be stored as a fraction (0.0631) or a percent (6.31). */
export const capToPct = (v: number) => (v > 0 && v < 1 ? v * 100 : v);

export function quickYield(d: { askPrice?: number | null; noi?: number | null; capAtAsk?: number | null }): YieldCheck | null {
  const cap = d.noi != null && d.askPrice ? (d.noi / d.askPrice) * 100 : d.capAtAsk != null ? capToPct(d.capAtAsk) : null;
  if (cap == null || !Number.isFinite(cap) || cap <= 0) return null;
  const clears = cap >= YIELD_HURDLE_CAP - 1e-9;
  return {
    capPct: cap,
    debtServicePct: DEBT_SERVICE_PCT,
    dscr: cap / DEBT_SERVICE_PCT,
    cashOnCashPct: ((cap - DEBT_SERVICE_PCT) / ((1 - DEBT.ltv) * 100)) * 100,
    hurdleCapPct: YIELD_HURDLE_CAP,
    clears,
    repricePrice: d.noi != null && d.noi > 0 ? Math.round(d.noi / (YIELD_HURDLE_CAP / 100)) : null,
    label: clears ? "Clears Yield" : "Price Gap / Reprice",
  };
}

// ── Location ──────────────────────────────────────────────────────────────────
/** Great Neck, NY (VP office). */
export const VP_HQ = { lat: 40.8007, lng: -73.7285 };
export const MAX_MILES = 90;
/** Buy box: asking price range. */
export const BUY_BOX = { min: 500_000, max: 25_000_000 } as const;
export const MAX_DRIVE_MIN = 120;

export function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8;
  const toR = (x: number) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const NYC_REGIONS = ["Brooklyn", "Manhattan", "Bronx", "Queens", "Staten Island"];
const REGION_STATE: Record<string, "NY" | "NJ" | "CT"> = {
  Brooklyn: "NY", Manhattan: "NY", Bronx: "NY", Queens: "NY", "Staten Island": "NY", "Long Island": "NY", "Westchester / Hudson Valley": "NY", "New Jersey": "NJ", Connecticut: "CT",
};
const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/**
 * Two-letter state from an address-like string ("…, Clifton NJ", "Bronx, NY 10460", "Philadelphia, Pennsylvania").
 * Only the first ~400 characters are read and a state must sit where an address puts it (after a comma, before a
 * ZIP, or at a line end) — "Washington Heights" or "12 Oak Ct" never count.
 */
export function detectState(text: string): string | null {
  const t = text.slice(0, 400);
  if (/\b(washington,?\s*)?d\.c\.?(?=$|[\s,;)])|\bdistrict of columbia\b/i.test(t)) return "DC";
  const m = t.match(/\b([A-Z]{2})\.?\s+\d{5}(?:-\d{4})?\b/) ?? t.match(/,\s*(?:[A-Za-z.' -]{2,30}\s)?([A-Z]{2})\.?\s*(?=$|[,;)|\n])/m);
  if (m && STATES[m[1]]) return m[1];
  for (const [abbr, name] of Object.entries(STATES)) if (new RegExp(`,\\s*${name}\\b(?!\\s+(heights|ave|avenue|st|street|blvd|place|pl|square|sq))`).test(t)) return abbr;
  return null;
}

const REGION_HINTS: [string, RegExp][] = [
  ["Staten Island", /\bstaten island\b|\bSI,? NY\b/i],
  ["Bronx", /\bbronx\b|\b(riverdale|fieldston|spuyten duyvil|city island|throgs neck|pelham bay|morris park|pelham gardens|mott haven|kingsbridge|parkchester|hunts point|co-op city)\b/i],
  ["Brooklyn", /\bbrooklyn\b|\b(williamsburg|bushwick|bed-?stuy|bedford-stuyvesant|crown heights|flatbush|park slope|bay ridge|sunset park|borough park|bensonhurst|greenpoint|east new york|canarsie|sheepshead bay|dyker heights|prospect heights|clinton hill|fort greene|cobble hill|carroll gardens|red hook|gravesend|midwood|brownsville|flatlands|marine park)\b/i],
  ["Queens", /\bqueens\b|\b(astoria|long island city|flushing|jamaica|forest hills|rego park|elmhurst|jackson heights|woodside|sunnyside|ridgewood|corona|bayside|fresh meadows|kew gardens|richmond hill|ozone park|howard beach|far rockaway|rockaway|maspeth|middle village|glendale|whitestone|college point|douglaston|little neck)\b/i],
  ["Manhattan", /\bmanhattan\b|\bnew york,? ny 100\d\d\b|\b(harlem|upper (east|west) side|chelsea|soho|tribeca|east village|west village|greenwich village|lower east side|midtown|murray hill|gramercy|inwood|washington heights|hamilton heights|financial district|kips bay|hell'?s kitchen|nolita|chinatown|yorkville)\b|\b\d+(st|nd|rd|th) (st|street)\b.*\bny\b/i],
  ["Long Island", /\blong island\b|\b(nassau|suffolk)\b|\b(great neck|hempstead|long beach|freeport|valley stream|mineola|garden city|hicksville|levittown|huntington|babylon|islip|smithtown|brookhaven|riverhead|patchogue|port washington|manhasset|glen cove|oyster bay|westbury|massapequa|bay shore|lynbrook|rockville centre|elmont|baldwin|oceanside)\b/i],
  ["Westchester / Hudson Valley", /\bwestchester\b|\bhudson valley\b|\b(yonkers|new rochelle|mount vernon|white plains|port chester|peekskill|ossining|tarrytown|mamaroneck|scarsdale|sleepy hollow|poughkeepsie|newburgh|nyack|spring valley|haverstraw|suffern|rockland|orange county|dutchess|putnam)\b/i],
  ["New Jersey", /\bnew jersey\b|(?:,\s*|\s)NJ\b|\b(jersey city|hoboken|newark|paterson|clifton|passaic|bayonne|union city|west new york|north bergen|hackensack|fort lee|east rutherford|secaucus|kearny|edison|new brunswick|trenton|camden|montclair|morristown)\b/i],
  ["Connecticut", /\bconnecticut\b|(?:,\s*)CT\b|\bCT\s+0\d{4}\b|\b(stamford|greenwich|norwalk|bridgeport|new haven|hartford|danbury|fairfield|westport|waterbury|milford)\b/i],
];

/** Best-guess VP region from free text (address, listing card, email). */
export function inferRegion(text: string): string {
  for (const [region, rx] of REGION_HINTS) if (rx.test(text)) return region;
  return "Unknown";
}

// ── Bronx neighbourhood screen ────────────────────────────────────────────────
export const BRONX_APPROVED = ["Riverdale", "Fieldston", "Spuyten Duyvil", "City Island", "Country Club", "Throgs Neck", "Pelham Bay", "Morris Park", "Pelham Gardens"];
const BRONX_OTHER = /\b(belmont|fordham|mott haven|melrose|morrisania|hunts point|longwood|soundview|castle hill|parkchester|west farms|tremont|east tremont|crotona|highbridge|concourse|mount hope|morris heights|university heights|kingsbridge|bedford park|norwood|williamsbridge|wakefield|eastchester|baychester|co-?op city|van nest|allerton|edenwald|olinville|port morris|claremont|bronxdale|unionport|westchester square|schuylerville|marble hill|woodlawn|clason point)\b/i;

// ── Text screens ──────────────────────────────────────────────────────────────
const RX = {
  medicalOffice: /\bmedical office\b|\bMOB\b/,
  office: /\boffice (building|condo|property|space|portfolio)\b|\bclass [abc] office\b/i,
  land: /\b(vacant land|land for sale|raw land|vacant lot|development site|development opportunity|air rights|buildable (sf|square feet|area)|shovel[- ]ready|zoned for (development|residential))\b/i,
  affordable: /\b(affordable housing|100% affordable|lihtc|low[- ]income housing tax credit|hdfc|mitchell[- ]lama|section 8 (project|contract|hap))\b/i,
  lease: /\b(for lease|for rent|available for lease|lease rate|asking rent|\/\s*sf\s*\/\s*(yr|year|mo)|per sf per (year|month)|sublease|space available)\b/i,
  legalRents: /upside to (the )?legal(ly)?[- ](regulated )?rents?|legal rents? upside|raise (rents )?to legal/i,
  j51Active: /\bj-?51\b/i,
  j51Inactive: /\b(expired|expires? (in )?(19|20)\d\d? ?(—|-)? ?past|ended|burn(ed|s)? off|lapsed|none|no j-?51|n\/a|not (in|receiving))\b/i,
  sold: /\b(sold|closed|in contract|under contract)\b/i,
  address: /\b\d{1,6}(-\d{1,5})?[A-Z]?\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?[\w.'-]+/i,
};

export type VpFit = "Strong Fit" | "Partial Fit" | "Needs Info" | "Out of Box";

export interface VpScoreInput {
  property?: string | null;
  asset?: string | null;
  region?: string | null;
  submarket?: string | null;
  unitsOrSf?: number | null;
  askPrice?: number | null;
  noi?: number | null;
  capAtAsk?: number | null;
  freeMarketPct?: number | null;
  j51Or421a?: string | null;
  occupancyPct?: number | null;
  yearBuilt?: number | null;
  driveTimeMin?: number | null;
  /** Straight-line miles from Great Neck, when geocoded. */
  distanceMiles?: number | null;
  /** Free text: listing card / OM pitch / email body. */
  text?: string | null;
}

export interface VpScore {
  fit: VpFit;
  verdict: "Hard Kill" | "Information Hold" | "Clears Yield" | "Price Gap / Reprice";
  kills: string[];
  holds: string[];
  /** Soft notes (e.g. occupancy not listed) — shown in the gate reason, never affect the fit. */
  flags: string[];
  yield: YieldCheck | null;
  /** One-line reason for the gateReason column. */
  gateReason: string;
  /** What a brand-new listing should start as. Never applied to imported / existing deals. */
  suggestedStatus: "Killed / Passed" | "Screening";
}

const money = (v: number) => (v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(2)}M` : `$${Math.round(v / 1000)}K`);

export function scoreVpDeal(d: VpScoreInput): VpScore {
  const kills: string[] = [];
  const holds: string[] = [];
  const text = [d.property, d.submarket, d.text].filter(Boolean).join(" \n ");
  const asset = d.asset ?? "Other";
  const region = d.region && d.region !== "Unknown" ? d.region : inferRegion(text);
  const isMF = asset === "Multifamily";
  const isResi = isMF || asset === "Mixed-Use";
  const units = d.unitsOrSf ?? null;

  // 1 · Location first
  const state = REGION_STATE[region] ?? detectState(text);
  if (state && !["NY", "NJ", "CT"].includes(state)) kills.push(`Outside NY / NJ / CT (${state})`);
  if (d.distanceMiles != null && d.distanceMiles > MAX_MILES) kills.push(`${Math.round(d.distanceMiles)} mi from Great Neck (> ${MAX_MILES} mi)`);
  if (d.driveTimeMin != null && d.driveTimeMin > MAX_DRIVE_MIN) kills.push(`${Math.round(d.driveTimeMin)} min drive (> ${MAX_DRIVE_MIN} min)`);
  if (!state && d.distanceMiles == null && d.driveTimeMin == null) holds.push("Location unconfirmed");

  // Buy box: $500K – $25M ask (only when an ask is known)
  if (d.askPrice != null && d.askPrice > 0 && d.askPrice < BUY_BOX.min) kills.push(`Below buy box (${money(d.askPrice)} < $500K)`);
  if (d.askPrice != null && d.askPrice > BUY_BOX.max) kills.push(`Above buy box (${money(d.askPrice)} > $25M)`);

  // 2 · Out-of-scope asset
  if (RX.medicalOffice.test(text)) kills.push("Out of scope: medical office");
  else if ((asset === "Other" || !d.asset) && (/\boffice\b/i.test(d.property ?? "") || RX.office.test(text))) kills.push("Out of scope: office");
  if (RX.land.test(text) && d.noi == null && !(units && isResi)) kills.push("Out of scope: land / development without income");
  if (RX.affordable.test(text)) kills.push("Out of scope: affordable housing");
  if (RX.lease.test(text) && !d.askPrice) kills.push("Lease listing, not a sale");

  // 3 · Multifamily screens
  if (isMF) {
    const fm = d.freeMarketPct == null ? null : d.freeMarketPct <= 1 ? d.freeMarketPct * 100 : d.freeMarketPct;
    if (fm != null && fm < 70) kills.push(`Free-market ${Math.round(fm)}% (< 70%)`);
    if ((d.j51Or421a && RX.j51Active.test(d.j51Or421a) && !RX.j51Inactive.test(d.j51Or421a)) || /\bj-?51\b[^.]{0,40}\b(in place|active|benefits? through|abatement through|until (19|20)\d\d)/i.test(d.text ?? ""))
      kills.push("J-51 in benefit");
    // Units / SF above 500 on a multifamily row is square footage, not a unit count — no $/unit test then
    if (NYC_REGIONS.includes(region) && units && units > 0 && units <= 500 && d.askPrice) {
      const ppu = d.askPrice / units;
      if (ppu < 150_000) kills.push(`NYC multifamily under $150K/unit (${money(ppu)}/unit)`);
    }
  }
  if (isResi && RX.legalRents.test(text)) kills.push('Pitch sells "upside to legal rents"');

  // 4 · Bronx neighbourhoods (multifamily / mixed-use)
  if (region === "Bronx" && isResi) {
    const where = `${d.submarket ?? ""} ${d.property ?? ""} ${d.text ?? ""}`;
    const approved = BRONX_APPROVED.find((n) => new RegExp(`\\b${n.replace(/ /g, "\\s+")}\\b`, "i").test(where));
    if (/\bbelmont\b/i.test(where)) kills.push("Bronx — Belmont (hard kill)");
    else if (!approved) {
      const other = where.match(BRONX_OTHER)?.[1];
      const sub = d.submarket?.trim();
      if (other) kills.push(`Bronx outside approved neighborhoods (${other})`);
      else if (sub && !/^(the )?bronx(,?\s*(ny|new york))?(\s+\d{5})?$/i.test(sub)) kills.push(`Bronx outside approved neighborhoods (${sub})`);
      else holds.push("Bronx — confirm neighborhood (approved list only)");
    }
  }

  // 5 · Industrial
  if (asset === "Industrial" && units != null && units > 0) {
    if (units < 5_000) kills.push(`Industrial under 5,000 SF (${Math.round(units).toLocaleString()} SF)`);
    if (d.askPrice && d.askPrice / units > 500) kills.push(`Industrial over $500/SF ($${Math.round(d.askPrice / units)}/SF)`);
  }

  // Information Hold — never kill on missing data
  if (isResi && d.yearBuilt != null && d.yearBuilt < 1974 && units != null && units >= 6 && d.freeMarketPct == null) holds.push("Presumed stabilized — verify DHCR");
  else if (isMF && d.freeMarketPct == null) holds.push("Missing free-market %");
  if (d.noi == null && d.capAtAsk == null) holds.push("Missing NOI");
  if (!d.property || !RX.address.test(d.property)) holds.push("Missing address");
  if (d.askPrice == null) holds.push("Missing ask");
  // Soft flags: noted in the gate reason, never change the fit (the master workbook has no occupancy column)
  const flags: string[] = [];
  if (d.occupancyPct == null) flags.push("Occupancy not listed — confirm with rent roll");

  const y = quickYield(d);
  let fit: VpFit;
  let verdict: VpScore["verdict"];
  if (kills.length) [fit, verdict] = ["Out of Box", "Hard Kill"];
  else if (holds.length) [fit, verdict] = ["Needs Info", "Information Hold"];
  else if (y?.clears) [fit, verdict] = ["Strong Fit", "Clears Yield"];
  else [fit, verdict] = ["Partial Fit", "Price Gap / Reprice"];

  const yieldNote = y ? `${y.capPct.toFixed(2)}% cap → ${y.label}${!y.clears && y.repricePrice ? ` (clears at ${money(y.repricePrice)})` : ""}` : null;
  const base = kills.length ? `HARD KILL: ${kills.join("; ")}` : holds.length ? `${holds.join("; ")}${yieldNote ? ` · ${yieldNote}` : ""}` : yieldNote ?? "Price Gap / Reprice";
  const gateReason = (kills.length || !flags.length ? base : `${base} · Note: ${flags.join("; ")}`).slice(0, 400);
  return { fit, verdict, kills, holds, flags, yield: y, gateReason, suggestedStatus: kills.length ? "Killed / Passed" : "Screening" };
}
