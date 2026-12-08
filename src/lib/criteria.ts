/**
 * LCP 2026 Investment Criteria (source: LCP_Investment_Criteria_2026.pdf)
 * Target EBITDA $1M–$15M · 10%+ EBITDA margin · NY / NJ / CT / PA / MA · 4 core sectors.
 * Pure functions — safe to import from client and server.
 */

export const HQ = {
  address: "16 Old Mill Road, Great Neck, NY 11023",
  lat: 40.7970832,
  lng: -73.7372432,
};

export const EBITDA_MIN = 1_000_000;
export const EBITDA_MAX = 15_000_000;
export const MARGIN_TARGET = 0.1;
export const REVENUE_PROXY_MIN = 5_000_000;
export const REVENUE_PROXY_MAX = 100_000_000;

export const CORE_STATES = ["NY", "NJ", "CT", "PA", "MA"] as const;
/** Proximity mandate: within 120 minutes' drive OR 60 road miles of 16 Old Mill Road, Great Neck. */
export const MAX_DRIVE_MINUTES = 120;
export const MAX_DRIVE_MILES = 60;
export function withinRadius(driveMinutes?: number | null, driveMiles?: number | null): boolean | null {
  if (driveMinutes == null && driveMiles == null) return null;
  return (driveMinutes != null && driveMinutes <= MAX_DRIVE_MINUTES) || (driveMiles != null && driveMiles <= MAX_DRIVE_MILES);
}
export type CoreState = (typeof CORE_STATES)[number];

export const STATUSES = ["New", "Reviewing", "NDA Sent", "CIM Received", "Passed"] as const;
export type DealStatus = (typeof STATUSES)[number];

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

export const FIT_BADGES = ["Strong Fit", "Partial Fit", "Out of Box"] as const;
export type FitBadge = (typeof FIT_BADGES)[number];

export const FEED_TIERS = ["Daily Core Feed", "Weekly Broad Sweep", "Directory Only", "Out of Mandate"] as const;

type SubDef = { name: string; patterns: RegExp[] };
type SectorDef = { name: string; subs: SubDef[] };

const re = (s: string) => new RegExp(s, "i");

export const SECTORS: SectorDef[] = [
  {
    name: "Healthcare",
    subs: [
      { name: "Home Care", patterns: [re("\\bhome ?(health )?care\\b"), re("\\bhome health\\b"), re("\\blhcsa\\b"), re("\\bchha\\b"), re("\\bcdpap\\b"), re("\\bprivate duty\\b"), re("\\bpersonal care (services|aide)"), re("\\bcompanion care\\b"), re("\\bhospice\\b"), re("\\bmasshealth\\b")] },
      { name: "Senior & Assisted Living", patterns: [re("\\bassisted living\\b"), re("\\bsenior (living|care|housing)\\b"), re("\\bmemory care\\b"), re("\\bindependent living\\b"), re("\\belder ?care\\b")] },
      { name: "Adult & Child Day Care", patterns: [re("\\badult day\\b"), re("\\bchild ?care\\b"), re("\\bday ?care\\b"), re("\\bpre-?school\\b"), re("\\bearly (learning|childhood)\\b")] },
      { name: "Physical Therapy", patterns: [re("\\bphysical therap"), re("\\boccupational therap"), re("\\bphysiotherap"), re("(?<!drug |alcohol |addiction )\\brehab(ilitation)? (clinic|center|services)\\b"), re("\\bpt clinic")] },
      { name: "Nursing Homes", patterns: [re("\\bnursing (home|facility)"), re("\\bskilled nursing\\b"), re("\\bsnf\\b"), re("\\blong[- ]term care\\b")] },
      { name: "Medical Labs", patterns: [re("\\b(medical|clinical|diagnostic|testing|independent) lab"), re("\\blaboratory\\b"), re("\\btoxicology\\b")] },
      { name: "Urgent Care", patterns: [re("\\burgent care\\b"), re("\\bwalk-in (clinic|medical)")] },
      { name: "Medical Spas", patterns: [re("\\bmed(ical)? ?spa\\b"), re("\\baesthetic (clinic|practice|medicine)")] },
      { name: "Medical Billing", patterns: [re("\\bmedical (billing|coding)\\b"), re("\\brevenue cycle\\b"), re("\\brcm\\b")] },
      { name: "Medical Practices", patterns: [re("\\b(medical|physician|healthcare|primary care|pediatric|dermatology|cardiology|psychology|psychiatry|behavioral health|orthopedic|podiatry|chiropractic) (practice|group|clinic)"), re("\\bprimary care\\b"), re("\\bmedical practice\\b"), re("\\bbehavioral health\\b"), re("\\bmedical (supplier|equipment|supply)")] },
    ],
  },
  {
    name: "Professional Services",
    subs: [
      { name: "Recruitment / Executive Search", patterns: [re("\\brecruit(ing|ment|er)\\b"), re("\\bexecutive search\\b"), re("\\bheadhunt"), re("\\btalent acquisition\\b"), re("\\bplacement (firm|agency)")] },
      { name: "Staffing", patterns: [re("\\bstaffing\\b"), re("\\btemp(orary)? (labor|staff|agency|help)"), re("\\bemployment agency\\b"), re("\\bper[- ]diem\\b"), re("\\bworkforce solutions\\b")] },
      { name: "B2B Outsourced Services", patterns: [re("\\boutsourc"), re("\\bbpo\\b"), re("\\bpayroll (services|processing)"), re("\\bbookkeeping\\b"), re("\\bmanaged (it|services) provider\\b"), re("\\bmsp\\b"), re("\\bcall cent(er|re)\\b"), re("\\bfacility (services|management)\\b"), re("\\bdocument (management|shredding)\\b"), re("\\bb2b services?\\b"), re("\\baccounting (firm|practice)\\b")] },
    ],
  },
  {
    name: "Home Services",
    subs: [
      { name: "Commercial Cleaning / Janitorial", patterns: [re("\\bjanitorial\\b"), re("\\bcommercial cleaning\\b"), re("\\bcleaning (company|services|business|contractor)"), re("\\bcustodial\\b")] },
      { name: "HVAC", patterns: [re("\\bhvac\\b"), re("\\bheating,? (ventilation|and air|& air|& cooling|and cooling)"), re("\\bair condition"), re("\\bplumbing,? (&|and) heating\\b"), re("\\bmechanical contractor\\b"), re("\\brefrigeration\\b")] },
      { name: "Roofing", patterns: [re("\\broof(ing|er|ers)\\b")] },
      { name: "Landscaping", patterns: [re("\\blandscap"), re("\\blawn (care|maintenance)\\b"), re("\\bsnow (removal|plowing)\\b"), re("\\btree (service|care)\\b"), re("\\bgrounds maintenance\\b"), re("\\birrigation\\b")] },
      { name: "Electrical", patterns: [re("\\belectrical (contractor|services|contracting|company)"), re("\\belectrician"), re("\\belectrical\\b")] },
    ],
  },
  {
    name: "Transportation & Logistics",
    subs: [
      { name: "Trucking", patterns: [re("\\btrucking\\b"), re("\\bfreight\\b"), re("\\btruckload\\b"), re("\\bltl\\b"), re("\\bfedex\\b"), re("\\bl/?haul"), re("\\bline ?haul\\b"), re("\\bdrayage\\b"), re("\\bcourier\\b"), re("\\b(transportation|logistics|delivery|hauling) (company|business|provider|services)"), re("\\b(motor|freight|ltl|truckload|common) carrier\\b"), re("\\bnon-emergency medical transport"), re("\\bambulette\\b")] },
      { name: "Distribution / Wholesale Trade", patterns: [re("\\bdistribut(or|ion|ing)\\b"), re("\\bwholesale\\b"), re("\\bwarehous"), re("\\b3pl\\b"), re("\\b(snapple|beverage|bread|snack|vending) route\\b"), re("\\broute (business|for sale)\\b")] },
    ],
  },
];

export const SECTOR_NAMES = SECTORS.map((s) => s.name);
export const SUB_VERTICALS: Record<string, string[]> = Object.fromEntries(SECTORS.map((s) => [s.name, s.subs.map((x) => x.name)]));

/** Explicitly out-of-mandate business models (hard disqualifiers when no core sector matches). */
const EXCLUDED: { label: string; pattern: RegExp }[] = [
  { label: "E-commerce / online", pattern: re("\\be-?commerce\\b|\\bamazon fba\\b|\\bonline (store|business|retail)\\b|\\bshopify\\b|\\bdropship") },
  { label: "SaaS / software", pattern: re("\\bsaas\\b|\\bsoftware\\b|\\bmobile app\\b|\\bweb ?site\\b|\\bcontent site\\b|\\bmicro-?saas\\b") },
  { label: "Restaurant / food service", pattern: re("\\brestaurant|\\bcafe\\b|\\bpizzeria|\\bpizza\\b|\\bdeli\\b|\\bbakery\\b|\\bfood truck\\b|\\bqsr\\b|\\bbar & grill\\b|\\bculinary\\b|\\bghost kitchen\\b|\\bcatering\\b") },
  { label: "Retail", pattern: re("\\bretail(er)?\\b|\\bconvenience store\\b|\\bliquor store\\b|\\bboutique\\b|\\bgas station\\b|\\bjewelry\\b") },
  { label: "Personal services / hospitality", pattern: re("\\bsalon\\b|\\bbarber|\\bdry ?clean|\\blaundromat\\b|\\bmotel\\b|\\bhotel\\b|\\bgym\\b|\\bfitness (studio|center)\\b|\\bcar wash\\b|\\bdistillery\\b|\\bbrewery\\b|\\bwinery\\b") },
  { label: "Dental", pattern: re("\\bdental\\b|\\bdentist") },
  { label: "Construction / non-core contracting", pattern: re("\\bgeneral contract(or|ing)|\\bconstruction\\b|\\brenovation|\\bsolar\\b|\\bengineering, procurement|\\bquarry|\\bexcavat|\\bpaving\\b") },
  { label: "Manufacturing", pattern: re("\\bmanufactur") },
  { label: "Real estate (not an operating business)", pattern: re("\\bfor lease\\b|\\bshopping (center|plaza)|\\bmulti[- ]tenant|\\bdevelopment opportunity|\\bacre (parcel|lot|development)|\\bland for sale|\\bcommercial (property|building) for sale|\\binvestment property") },
  { label: "Consumer entertainment / leisure", pattern: re("\\bfamily entertainment|\\bamusement|\\barcade|\\btrampoline|\\bbowling|\\bgolf (club|course)|\\bescape room|\\bevent venue|\\bwedding venue") },
  { label: "Addiction treatment / non-core healthcare", pattern: re("\\bdrug rehab|\\baddiction|\\bsubstance (abuse|use)") },
];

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
  /\b(south ?east(ern)?( u\.?s\.?)?|south ?west(ern)?|mid-?west(ern)?|north ?west(ern)?|western u\.?s\.?|west coast|pacific|gulf coast|southern u\.?s\.?|sun ?belt|rocky mountain|great lakes|canada|europe|ireland|united kingdom|mexico|caribbean|puerto rico)\b/i;

/** Title matches count double so "Healthcare Staffing Agency" beats an incidental "recruiting" in the body. */
export function classifySector(text: string, title?: string | null): { sector: string | null; subVertical: string | null; excluded: string | null } {
  let best: { sector: string; sub: string; titleHits: number; bodyHits: number } | null = null;
  for (const s of SECTORS) {
    for (const sub of s.subs) {
      const titleHits = title ? sub.patterns.filter((p) => p.test(title)).length : 0;
      const bodyHits = sub.patterns.filter((p) => p.test(text)).length;
      const score = titleHits * 3 + bodyHits;
      if (score > 0 && (!best || score > best.titleHits * 3 + best.bodyHits)) best = { sector: s.name, sub: sub.name, titleHits, bodyHits };
    }
  }
  const exTitle = title ? (EXCLUDED.find((e) => e.pattern.test(title))?.label ?? null) : null;
  const exBody = EXCLUDED.find((e) => e.pattern.test(text))?.label ?? null;
  const core = best ? { sector: best.sector, subVertical: best.sub, excluded: null } : null;
  const out = (label: string) => ({ sector: "Other", subVertical: label, excluded: label });

  // 0. Property listings ("Warehouse Space for Lease") aren't operating businesses, whatever else they mention.
  if (exTitle?.startsWith("Real estate")) return out(exTitle);
  // 1. A core sub-vertical named in the title wins ("Commercial HVAC Contractor").
  if (core && best!.titleHits > 0) return core;
  // 2. An out-of-mandate business model in the title wins over incidental body words.
  if (exTitle) return out(exTitle);
  // 3. Body-only evidence: a strong core signal beats an exclusion; a single stray keyword does not.
  if (core && best!.bodyHits >= 2) return core;
  if (exBody) return out(exBody);
  if (core) return core;
  return { sector: null, subVertical: null, excluded: null };
}

export type Pillar = "pass" | "fail" | "unknown";

export interface ScoreInput {
  revenue?: number | null;
  ebitda?: number | null;
  cashFlow?: number | null;
  state?: string | null;
  locationText?: string | null;
  sector?: string | null;
  subVertical?: string | null;
  driveMinutes?: number | null;
  driveMiles?: number | null;
}

export interface ScoreResult {
  fitBadge: FitBadge;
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

  // ── Size pillar ──────────────────────────────────────────────
  let sizeFit: Pillar = "unknown";
  const margin = ebitdaMargin(d.revenue, d.ebitda);
  if (d.ebitda != null) {
    if (d.ebitda >= EBITDA_MIN && d.ebitda <= EBITDA_MAX) {
      sizeFit = "pass";
      reasons.push(`EBITDA ${m(d.ebitda)} within $1M–$15M target`);
    } else if (d.ebitda < EBITDA_MIN) {
      sizeFit = "fail";
      hard = true;
      reasons.push(`EBITDA ${m(d.ebitda)} below $1M floor`);
    } else {
      sizeFit = "fail";
      reasons.push(`EBITDA ${m(d.ebitda)} above $15M ceiling`);
    }
  } else if (d.cashFlow != null && d.cashFlow < EBITDA_MIN) {
    sizeFit = "fail";
    hard = true;
    reasons.push(`Cash flow / SDE ${m(d.cashFlow)} implies EBITDA below $1M`);
  } else if (d.revenue != null) {
    const impliedOk = d.cashFlow == null || d.cashFlow / d.revenue >= MARGIN_TARGET;
    if (d.revenue >= REVENUE_PROXY_MIN && d.revenue <= REVENUE_PROXY_MAX * 2 && impliedOk) {
      sizeFit = "pass";
      reasons.push(`EBITDA undisclosed — revenue ${m(d.revenue)} in $5M–$100M+ proxy band${d.cashFlow != null ? `, ${Math.round((d.cashFlow / d.revenue) * 100)}% implied margin` : ""} (verify with broker)`);
    } else if (d.revenue < 3_000_000) {
      sizeFit = "fail";
      hard = true;
      reasons.push(`Revenue ${m(d.revenue)} too small to support $1M EBITDA`);
    } else {
      reasons.push(`EBITDA undisclosed — revenue ${m(d.revenue)} needs broker verification`);
    }
  } else {
    reasons.push("Financials undisclosed — request from broker");
  }
  if (margin != null) {
    reasons.push(margin >= MARGIN_TARGET ? `${(margin * 100).toFixed(1)}% EBITDA margin meets 10%+ mandate` : `${(margin * 100).toFixed(1)}% EBITDA margin below 10% mandate`);
  }

  // ── Geography pillar: 5 core states AND within 120 min / 60 mi of Great Neck ──
  let geoFit: Pillar = "unknown";
  const st = normalizeState(d.state);
  const near = withinRadius(d.driveMinutes, d.driveMiles);
  const driveTxt =
    d.driveMinutes != null || d.driveMiles != null
      ? `${d.driveMinutes != null ? `${Math.round(d.driveMinutes)} min` : ""}${d.driveMinutes != null && d.driveMiles != null ? " / " : ""}${d.driveMiles != null ? `${Math.round(d.driveMiles)} mi` : ""}`
      : "";
  const inCore = st ? (CORE_STATES as readonly string[]).includes(st) : null;
  if (inCore === false) {
    geoFit = "fail";
    hard = true;
    reasons.push(`Located in ${st} — outside NY/NJ/CT/PA/MA`);
  } else if (!st && d.locationText && NON_CORE_REGION.test(d.locationText)) {
    geoFit = "fail";
    hard = true;
    reasons.push(`Region "${d.locationText}" — outside NY/NJ/CT/PA/MA`);
  } else if (near === false) {
    if (sizeFit === "pass") {
      // Financially strong: keep it in play, but flag the distance separately
      geoFit = inCore ? "pass" : "unknown";
      reasons.push(`⚑ Outside radius: ${driveTxt} from Great Neck (limit 120 min / 60 mi) — kept because size meets the $1M–$15M EBITDA mandate`);
    } else {
      geoFit = "fail";
      hard = true;
      reasons.push(`${driveTxt} from Great Neck — beyond the 120-min / 60-mi radius and financials don't meet the size mandate`);
    }
  } else if (near === true) {
    geoFit = "pass";
    reasons.push(`${st ? `Located in ${st}; ` : ""}${driveTxt} from Great Neck — within the 120-min / 60-mi radius`);
  } else if (inCore) {
    reasons.push(`Located in ${st} — drive time not yet computed; verify it is within 120 min / 60 mi of Great Neck`);
  } else {
    reasons.push("Location undisclosed — verify it is within 120 min / 60 mi of Great Neck");
  }

  // ── Sector pillar ────────────────────────────────────────────
  let sectorFit: Pillar = "unknown";
  if (d.sector && SECTOR_NAMES.includes(d.sector)) {
    sectorFit = "pass";
    reasons.push(`Core sector: ${d.sector}${d.subVertical ? ` · ${d.subVertical}` : ""}`);
  } else if (d.sector === "Other") {
    sectorFit = "fail";
    hard = true;
    reasons.push(`Out of mandate sector${d.subVertical ? `: ${d.subVertical}` : ""}`);
  } else {
    sectorFit = "fail";
    reasons.push("Not matched to an LCP core sector");
  }

  const pillars = [sizeFit, geoFit, sectorFit];
  const passes = pillars.filter((p) => p === "pass").length;
  const unknowns = pillars.filter((p) => p === "unknown").length;

  let fitBadge: FitBadge;
  if (passes === 3) fitBadge = "Strong Fit";
  else if (hard) fitBadge = "Out of Box";
  else if (passes >= 2 || unknowns > 0) fitBadge = "Partial Fit";
  else fitBadge = "Out of Box";

  return { fitBadge, sizeFit, geoFit, sectorFit, reasons, margin, radius: near === true ? "inside" : near === false ? "outside" : "unknown" };
}
