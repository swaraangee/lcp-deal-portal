import type { HealthStatus } from "./source-health";

export interface DealDTO {
  id: string;
  title: string;
  summary: string | null;
  sector: string | null;
  subVertical: string | null;
  sourceId: string | null;
  sourcePlatform: string | null;
  sourceFeedTier: string | null;
  listingUrl: string | null;
  revenue: number | null;
  ebitda: number | null;
  cashFlow: number | null;
  askingPrice: number | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  locationText: string | null;
  lat: number | null;
  lng: number | null;
  driveMinutes: number | null;
  driveMiles: number | null;
  driveMethod: string | null;
  driveError: string | null;
  brokerFirm: string | null;
  contactName: string | null;
  workPhone: string | null;
  directPhone: string | null;
  email: string | null;
  contactId: string | null;
  contactExisting: boolean;
  listingStatus: string;
  movedToCimTracker: boolean;
  status: string;
  passReason: string | null;
  notes: string | null;
  fitBadge: string;
  sizeFit: string | null;
  geoFit: string | null;
  sectorFit: string | null;
  fitReasons: string[];
  /** One line: why the deal matched or was excluded (null until re-scored) */
  fitReason: string | null;
  origin: string;
  dateAdded: string;
  updatedAt: string;
}

export interface SourceDTO {
  id: string;
  name: string;
  category: string;
  url: string | null;
  loginEmail: string | null;
  password: string | null;
  credentialNote: string | null;
  regionFocus: string | null;
  originalFit: string | null;
  fitTier: string;
  feedTier: string;
  fitRationale: string | null;
  isGated: boolean;
  notes: string | null;
  existingContact: string | null;
  inPdf: boolean;
  inCsv: boolean;
  scraperKey: string | null;
  lastScrapedAt: string | null;
  lastScrapeOk: boolean | null;
  lastScrapeNote: string | null;
  dealCount: number;
}

export interface ContactDTO {
  id: string;
  name: string;
  firm: string;
  title: string | null;
  workPhone: string | null;
  directPhone: string | null;
  email: string | null;
  notes: string | null;
  existingRelationship: boolean;
  dealCount: number;
  activeDeals: number;
}

export interface SourceRunResult {
  source: string;
  url: string;
  ok: boolean;
  method: "http" | "playwright" | "skipped";
  listingsFound: number;
  newDeals: number;
  duplicates: number;
  error?: string;
  newTitles?: string[];
  /** The page loaded but was a CAPTCHA / bot wall */
  botWall?: boolean;
  // Source Health telemetry (absent in logs written before it existed)
  durationMs?: number;
  status?: HealthStatus;
  reason?: string | null;
  lastSuccessAt?: string | null;
}
