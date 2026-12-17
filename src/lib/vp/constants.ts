/** Value Partners Pipeline Manual — allowed values. Client-safe (no server imports). */
export const VP_ASSETS = ["Multifamily", "Mixed-Use", "Retail", "Industrial", "Other"] as const;
export const VP_REGIONS = ["Brooklyn", "Manhattan", "Bronx", "Queens", "Staten Island", "New Jersey", "Connecticut", "Westchester / Hudson Valley", "Long Island", "Unknown"] as const;
/** Pipeline statuses. New / Reviewed mirror LCP triage; Confirm / Duplicate are kept because the master workbook uses them. */
export const VP_STATUSES = ["New", "HOT", "Active", "Screening", "Confirm", "Watch", "Reviewed", "Killed / Passed", "Lost / Off Market", "Archived", "Duplicate"] as const;
/** Unreviewed — what Fresh Dealflow shows. */
export const VP_UNREVIEWED: readonly string[] = ["New", "Screening"];
export const VP_LIVE = ["Live", "Archive"] as const;
export const VP_PRICE_BASIS = ["Post-ladder - internal, DIRECTIONAL", "PRE-LADDER", "INVALID", "Historical - deal is archived"] as const;
export const VP_FITS = ["Strong Fit", "Partial Fit", "Needs Info", "Out of Box"] as const;
export const VP_SOURCE_TIERS = ["A", "B", "Marketplace"] as const;
export const VP_SOURCE_STATUSES = ["Active", "Paused", "Manual / Email Only"] as const;
export const VP_SECTIONS = ["Broker Replies", "Held Pass Emails", "Moses Decisions", "Record Pulls", "Cleanup"] as const;
export const VP_OWNERS = ["Moses", "Niko", "Swarangee", "Acquisitions"] as const;

export type VpStatus = (typeof VP_STATUSES)[number];

/** Statuses that take a deal off the live board. */
export const VP_ARCHIVE_STATUSES: readonly string[] = ["Killed / Passed", "Lost / Off Market", "Archived", "Duplicate"];

export const INTERNAL_WARNING = "INTERNAL — NEVER SEND TO BROKER";

export function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** SF-based assets are priced per square foot; units-based per unit. */
export const isSfAsset = (asset: string) => asset === "Retail" || asset === "Industrial";

export interface VpDealDTO {
  id: string;
  dealCode: string;
  property: string;
  asset: string;
  region: string;
  submarket: string | null;
  unitsOrSf: number | null;
  status: string;
  liveOrArchive: string;
  dateIn: string | null;
  lastContact: string | null;
  brokerFirm: string | null;
  brokerContact: string | null;
  brokerEmail: string | null;
  askPrice: number | null;
  targetPrice: number | null;
  walkAwayPrice: number | null;
  priceBasis: string | null;
  noi: number | null;
  capAtAsk: number | null;
  freeMarketPct: number | null;
  j51Or421a: string | null;
  driveTimeMin: number | null;
  occupancyPct: number | null;
  whyKilledOrIssue: string | null;
  latestNote: string | null;
  nextStep: string | null;
  soldPrice: number | null;
  soldDate: string | null;
  buyer: string | null;
  saleSource: string | null;
  sellerBasis: string | null;
  bbl: string | null;
  listingUrl: string | null;
  sourceName: string | null;
  mandateFit: string;
  gateReason: string | null;
  isHot: boolean;
  yearBuilt: number | null;
  createdAt: string;
  refreshLogId: string | null;
  updatedAt: string;
}

const DAY = 86_400_000;

/** Days since the last broker contact (falls back to Date In); null when the sheet had neither. */
export function daysQuiet(d: Pick<VpDealDTO, "lastContact" | "dateIn">, now = Date.now()): number | null {
  const at = d.lastContact ?? d.dateIn;
  return at ? Math.max(0, Math.floor((now - new Date(at).getTime()) / DAY)) : null;
}

/** "Date In" for display / grouping: the sheet value, else when the row was created in the portal. */
export const dealDate = (d: Pick<VpDealDTO, "dateIn" | "createdAt">) => d.dateIn ?? d.createdAt;

/** Target as a fraction of ask: 0.85 = target sits 15% under ask. */
export function targetVsAsk(d: Pick<VpDealDTO, "targetPrice" | "askPrice">): number | null {
  return d.targetPrice != null && d.askPrice ? d.targetPrice / d.askPrice : null;
}

/** Ask $/unit (residential, mixed-use, other) or $/SF (retail, industrial). */
export function askPerUnit(d: Pick<VpDealDTO, "askPrice" | "unitsOrSf" | "asset">): { value: number; unit: "unit" | "SF" } | null {
  if (d.askPrice == null || !d.unitsOrSf) return null;
  return { value: d.askPrice / d.unitsOrSf, unit: isSfAsset(d.asset) ? "SF" : "unit" };
}

export const FIT_RANK: Record<string, number> = { "Strong Fit": 0, "Partial Fit": 1, "Needs Info": 2, "Out of Box": 3 };
