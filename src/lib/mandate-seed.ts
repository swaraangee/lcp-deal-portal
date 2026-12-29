/**
 * Built-in LCP 2026 taxonomy (source: LCP_Investment_Criteria_2026.pdf) — the seed for the MandateRule table
 * and the fallback when the database hasn't been read yet. Pure data, safe for client and server.
 *
 * Keyword syntax (see keywordPattern in criteria.ts): case-insensitive whole words; a space or hyphen also
 * matches no space ("day care" ≈ "daycare"); a trailing * matches any ending ("landscap*"); (a|b) and ? work as
 * in regex. Wrap in /…/ for a raw regular expression.
 */
import { INCLUDED_SECTOR_PILLARS } from "./constants/sectors";

export type FitWeight = "Strong Fit" | "Partial Fit";

export interface SeedSegment {
  name: string;
  keywords: string[];
}
export interface SeedSector {
  name: string;
  /** keywords attached straight to the sector (no segment) */
  keywords?: string[];
  segments: SeedSegment[];
}

export const SEED_TAXONOMY: SeedSector[] = [
  {
    name: "Healthcare",
    segments: [
      { name: "Home Care", keywords: ["home (health )?care", "home health", "lhcsa", "chha", "cdpap", "private duty", "personal care (services|aide)*", "companion care", "hospice", "masshealth"] },
      { name: "Senior & Assisted Living", keywords: ["assisted living", "senior (living|care|housing)", "memory care", "independent living", "elder care"] },
      { name: "Adult & Child Day Care", keywords: ["adult day", "child care", "day care", "pre-school", "early (learning|childhood)"] },
      { name: "Physical Therapy", keywords: ["physical therap*", "occupational therap*", "physiotherap*", "/(?<!drug |alcohol |addiction )\\brehab(ilitation)? (clinic|center|services)\\b/", "pt clinic*"] },
      { name: "Nursing Homes", keywords: ["nursing (home|facility)*", "skilled nursing", "snf", "long-term care"] },
      { name: "Medical Labs", keywords: ["(medical|clinical|diagnostic|testing|independent) lab*", "laboratory", "toxicology"] },
      { name: "Urgent Care", keywords: ["urgent care", "walk-in (clinic|medical)*"] },
      { name: "Medical Spas", keywords: ["med(ical)? spa", "aesthetic (clinic|practice|medicine)*"] },
      { name: "Medical Billing", keywords: ["medical (billing|coding)", "revenue cycle", "rcm"] },
      {
        name: "Medical Practices",
        keywords: [
          "(medical|physician|healthcare|primary care|pediatric|dermatology|cardiology|psychology|psychiatry|behavioral health|orthopedic|podiatry|chiropractic) (practice|group|clinic)*",
          "primary care",
          "medical practice",
          "behavioral health",
          "pain management",
          "medical (supplier|equipment|supply)*",
        ],
      },
    ],
  },
  {
    name: "Professional Services",
    segments: [
      { name: "Recruitment / Executive Search", keywords: ["recruit(ing|ment|er)", "executive search", "headhunt*", "talent acquisition", "placement (firm|agency)*"] },
      { name: "Staffing", keywords: ["staffing", "temp(orary)? (labor|staff|agency|help)*", "employment agency", "per-diem", "workforce solutions"] },
      {
        name: "B2B Outsourced Services",
        keywords: ["outsourc*", "bpo", "payroll (services|processing)*", "bookkeeping", "managed (it|services) provider", "msp", "call cent(er|re)", "facility (services|management)", "document (management|shredding)", "b2b services?", "accounting (firm|practice)"],
      },
    ],
  },
  {
    name: "Home Services",
    segments: [
      { name: "Commercial Cleaning / Janitorial", keywords: ["janitorial", "commercial cleaning", "cleaning (company|services|business|contractor)*", "custodial"] },
      { name: "HVAC", keywords: ["hvac", "heating,? (ventilation|and air|& air|& cooling|and cooling)*", "air condition*", "plumbing,? (&|and) heating", "mechanical contractor", "refrigeration"] },
      { name: "Roofing", keywords: ["roof(ing|er|ers)"] },
      { name: "Landscaping", keywords: ["landscap*", "lawn (care|maintenance)", "snow (removal|plowing)", "tree (service|care)", "grounds maintenance", "irrigation"] },
      { name: "Electrical", keywords: ["electrical (contractor|services|contracting|company)*", "electrician*", "electrical"] },
    ],
  },
  {
    name: "Transportation & Logistics",
    segments: [
      {
        name: "Trucking",
        keywords: [
          "trucking", "freight", "truckload", "ltl", "fedex", "l/?haul*", "line haul", "drayage", "courier",
          "(transportation|logistics|delivery|hauling) (company|business|provider|services)*",
          "(motor|freight|ltl|truckload|common) carrier", "non-emergency medical transport*", "ambulette",
        ],
      },
      { name: "Distribution / Wholesale Trade", keywords: ["distribut(or|ion|ing)", "wholesale", "warehous*", "3pl", "(snapple|beverage|bread|snack|vending) route", "route (business|for sale)"] },
    ],
  },
];

/** The 5 B2B pillars (src/lib/constants/sectors.ts) as sectors whose keywords attach directly to the sector. */
export const SEED_TAXONOMY_V2: SeedSector[] = INCLUDED_SECTOR_PILLARS.map((p) => ({ name: p.name, segments: [], keywords: p.keywords.map((k) => (/^[A-Z0-9]+$/.test(k) ? k.toLowerCase() : k)) }));
