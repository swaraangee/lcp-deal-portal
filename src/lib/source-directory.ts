/** Source Directory row shape (server → client). */
import type { Source } from "@prisma/client";
import { failureReason } from "./source-failure";
import { isRootSourceUrl } from "./deal-url";

export const SOURCE_STATUSES = ["Working", "Needs Unblocker / Email", "No Public Listings", "Failing", "Not checked"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
const UNBLOCK_OR_EMAIL = ["Needs Unblocker Key or Email Alerts", "Email Alerts Only", "Bot/Cloudflare Block", "JS-Rendered SPA", "Login Required"];

export function sourceStatus(ok: boolean | null, reason: string | null): SourceStatus {
  if (ok === true) return "Working";
  if (reason === "No Public Listings (IB)") return "No Public Listings";
  if (reason && UNBLOCK_OR_EMAIL.includes(reason)) return "Needs Unblocker / Email";
  if (reason) return "Failing";
  return "Not checked";
}

export interface DirectoryRow {
  id: string;
  name: string;
  url: string | null;
  type: string;
  tier: string;
  active: boolean;
  notes: string | null;
  lastCheckedAt: string | null;
  lastScrapeOk: boolean | null;
  lastScrapeNote: string | null;
  /** Exact reason a failed / 0-deal scrape returned nothing (see source-failure.ts) */
  failureReason: string | null;
  tuned: boolean; // has a site-specific scraper config
  isGated: boolean;
  userAdded: boolean;
  dealCount: number;
  status: SourceStatus;
  /** Listings found on the last successful scan ("12 listings · 3 new …"), null if unknown */
  lastListings: number | null;
  /** The URL is only the domain (or a login page): offer "Fix / Auto-Find Listings Path" */
  rootOnly: boolean;
}

export function toDirectoryRow(s: Source & { _count: { deals: number } }): DirectoryRow {
  const reason = failureReason(s.lastScrapeOk, s.lastScrapeNote, s.isGated, s.url);
  const listings = s.lastScrapeOk ? s.lastScrapeNote?.match(/(\d+) listings/)?.[1] : undefined;
  return {
    status: sourceStatus(s.lastScrapeOk, reason),
    lastListings: listings != null ? Number(listings) : null,
    rootOnly: isRootSourceUrl(s.url),
    id: s.id, name: s.name, url: s.url, type: s.type, tier: s.tier, active: s.active, notes: s.notes,
    lastCheckedAt: (s.lastCheckedAt ?? s.lastScrapedAt)?.toISOString() ?? null,
    lastScrapeOk: s.lastScrapeOk, lastScrapeNote: s.lastScrapeNote, failureReason: reason,
    tuned: Boolean(s.scraperKey), isGated: s.isGated,
    userAdded: !s.scraperKey && !s.inCsv && !s.inPdf,
    dealCount: s._count.deals,
  };
}
